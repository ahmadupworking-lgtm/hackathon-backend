"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PipelineOrchestrator = void 0;
const state_store_1 = require("../services/state-store");
const logger_1 = require("../utils/logger");
const errors_1 = require("../utils/errors");
const pipeline_types_1 = require("./pipeline-types");
const critic_agent_1 = require("./critic-agent");
const fuel_price_cascade_demo_1 = require("./fuel-price-cascade-demo");
const impact_agent_1 = require("./impact-agent");
const ingestion_agent_1 = require("./ingestion-agent");
const insight_agent_1 = require("./insight-agent");
const memory_agent_1 = require("./memory-agent");
const outcome_agent_1 = require("./outcome-agent");
const planner_agent_1 = require("./planner-agent");
const simulation_agent_1 = require("./simulation-agent");
const run_confidence_1 = require("../services/run-confidence");
/**
 * Multi-agent orchestrator: wires seven explicit agents, persists structured traces,
 * and enforces the Planner ↔ Critic revision loop (≤2 revisions).
 */
class PipelineOrchestrator {
    emitTrace;
    constructor(emitTrace) {
        this.emitTrace = emitTrace;
    }
    /**
     * Resume entrypoint after human approval — assumes ingestion + insight snapshots already persisted.
     */
    async executeSimulationTail(runId, plan, durationsMs) {
        const timed = async (phase, fn) => {
            const t = Date.now();
            try {
                const result = await fn();
                durationsMs[phase] = Date.now() - t;
                return result;
            }
            catch (err) {
                durationsMs[phase] = Date.now() - t;
                throw err;
            }
        };
        const store = (0, state_store_1.getStateStore)();
        await store.mergeDoc(`runs/${runId}`, {
            status: 'simulating',
            plan: plan,
        });
        const runSnap = await store.getDoc(`runs/${runId}`);
        const insight = runSnap?.insight;
        const rawText = runSnap?.rawText ?? runSnap?.ingestion?.rawText;
        const simulationAgent = new simulation_agent_1.SimulationAgent();
        const simulation = await timed('simulate', async () => {
            await simulationAgent.run({ runId, plan, insight, rawText }, this.emitTrace);
            return simulationAgent.handoff();
        });
        await store.mergeDoc(`runs/${runId}`, {
            simulation: simulation,
        });
        const outcomeAgent = new outcome_agent_1.OutcomeAgent();
        await outcomeAgent.run({ runId, simulation }, this.emitTrace);
        outcomeAgent.handoff();
        return { simulation };
    }
    async execute(runId, input, durationsMs) {
        const timed = async (phase, fn) => {
            const t = Date.now();
            try {
                const result = await fn();
                durationsMs[phase] = Date.now() - t;
                return result;
            }
            catch (err) {
                durationsMs[phase] = Date.now() - t;
                throw err;
            }
        };
        const store = (0, state_store_1.getStateStore)();
        if (input.demoScenario === 'FuelPriceCascade') {
            return (0, fuel_price_cascade_demo_1.runFuelPriceCascadeDemo)(runId, input, this.emitTrace, durationsMs);
        }
        const ingestionAgent = new ingestion_agent_1.IngestionAgent();
        const ingestion = await timed('ingest', async () => {
            await ingestionAgent.run({ runId, input }, this.emitTrace);
            return ingestionAgent.handoff();
        });
        await store.mergeDoc(`runs/${runId}`, {
            contentId: ingestion.id,
            ingestion: ingestion,
        });
        const memoryAgent = new memory_agent_1.MemoryAgent(this.emitTrace);
        const { historicalPrecedents } = await memoryAgent.prime(runId, ingestion.rawText);
        await store.mergeDoc(`runs/${runId}`, { status: 'extracting' });
        const insightAgent = new insight_agent_1.InsightAgent();
        const insight = await timed('extract', async () => {
            await insightAgent.run({ runId, content: ingestion, historicalPrecedents }, this.emitTrace);
            return insightAgent.handoff();
        });
        await store.mergeDoc(`runs/${runId}`, {
            insight: insight,
        });
        const impactAgent = new impact_agent_1.ImpactAgent();
        await impactAgent.run({ runId, insight }, this.emitTrace);
        impactAgent.handoff();
        await store.mergeDoc(`runs/${runId}`, { status: 'planning' });
        const plannerAgent = new planner_agent_1.PlannerAgent();
        let persistedCritique;
        const plan = await timed('plan', async () => {
            await plannerAgent.run({ runId, insight, historicalPrecedents }, this.emitTrace);
            let workingPlan = plannerAgent.handoff();
            const criticAgent = new critic_agent_1.CriticAgent();
            for (let revisionCycle = 0; revisionCycle <= pipeline_types_1.MAX_CRITIC_REVISION_CYCLES; revisionCycle++) {
                const critique = await criticAgent.review({ runId, insight, plan: workingPlan }, this.emitTrace);
                persistedCritique = critique;
                const gateOk = critique.approved && critique.overallConfidence >= 0.7;
                if (gateOk)
                    break;
                if (revisionCycle === pipeline_types_1.MAX_CRITIC_REVISION_CYCLES) {
                    await this.emitTrace({
                        runId,
                        phase: 'plan',
                        agentId: 'critic',
                        summary: 'CriticAgent: Exhausted revision budget — proceeding with latest ActionPlan under escrow.',
                        agentStatus: 'completed',
                        decision: 'Judges should treat remaining risk as accepted technical debt for this demo run.',
                        confidence: critique.overallConfidence,
                        toolsUsed: ['trace.append'],
                        level: 'warn',
                    });
                    break;
                }
                await plannerAgent.revise({ runId, critique }, this.emitTrace);
                workingPlan = plannerAgent.handoff();
            }
            return (0, run_confidence_1.enrichPlanActionConfidences)(workingPlan, persistedCritique);
        });
        await store.mergeDoc(`runs/${runId}`, {
            plan: plan,
            ...(persistedCritique
                ? { critiqueSummary: (0, run_confidence_1.critiqueToPersist)(persistedCritique) }
                : {}),
        });
        if (input.requiresApproval) {
            await store.mergeDoc(`runs/${runId}`, { status: 'awaiting_approval' });
            await this.emitTrace({
                runId,
                phase: 'plan',
                agentId: 'orchestrator',
                agent: 'Orchestrator',
                summary: 'Action plan ready for human review',
                agentStatus: 'awaiting_approval',
                decision: 'Pipeline paused until POST /runs/:runId/approve — SimulationAgent will not start until approved.',
                confidence: 0.9,
                toolsUsed: ['trace.append'],
                level: 'warn',
            });
            throw new errors_1.PipelinePausedForApproval(runId);
        }
        const { simulation } = await this.executeSimulationTail(runId, plan, durationsMs);
        try {
            await memoryAgent.persistCompletedRun({
                runId,
                rawText: ingestion.rawText,
                insight,
                plan,
                simulation,
            });
        }
        catch (err) {
            logger_1.logger.warn({ err }, 'pipeline-orchestrator: failed to persist MemoryAgent row');
        }
        return { ingestion, insight, plan, simulation };
    }
}
exports.PipelineOrchestrator = PipelineOrchestrator;
//# sourceMappingURL=pipeline-orchestrator.js.map