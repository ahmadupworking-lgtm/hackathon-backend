"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.mcpBridge = exports.AntigravityMcpBridge = exports.MAX_CRITIC_REVISION_CYCLES = void 0;
const uuid_1 = require("uuid");
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const pipeline_orchestrator_1 = require("../agents/pipeline-orchestrator");
const memory_agent_1 = require("../agents/memory-agent");
const simulation_agent_1 = require("../agents/simulation-agent");
const local_reasoning_1 = require("../agents/local-reasoning");
const state_store_1 = require("../services/state-store");
const run_confidence_1 = require("../services/run-confidence");
const trace_stream_1 = require("../services/trace-stream");
const notifier_1 = require("../services/notifier");
const logger_1 = require("../utils/logger");
const errors_1 = require("../utils/errors");
var pipeline_types_1 = require("../agents/pipeline-types");
Object.defineProperty(exports, "MAX_CRITIC_REVISION_CYCLES", { enumerable: true, get: function () { return pipeline_types_1.MAX_CRITIC_REVISION_CYCLES; } });
class AntigravityMcpBridge {
    toolCatalog;
    constructor() {
        const catalogPath = path_1.default.resolve(__dirname, '../../../.agents/tools/mcp-tools.json');
        const raw = fs_1.default.readFileSync(catalogPath, 'utf-8');
        const parsed = JSON.parse(raw);
        this.toolCatalog = parsed.tools;
        logger_1.logger.info({ count: this.toolCatalog.length }, 'mcp bridge: tool catalog loaded');
    }
    listTools() {
        return this.toolCatalog;
    }
    async runPipeline(input) {
        if (!input?.rawText || input.rawText.trim().length === 0) {
            throw new errors_1.ValidationError('rawText must be a non-empty string');
        }
        const runId = `run_${(0, uuid_1.v4)()}`;
        const startedAt = new Date().toISOString();
        const store = (0, state_store_1.getStateStore)();
        await store.setDoc(`runs/${runId}`, {
            runId,
            contentId: '',
            status: 'queued',
            startedAt,
            rawText: input.rawText,
            durationsMs: {},
        });
        await this.executePipelineCore(runId, input, { throwOnError: true });
        const result = await store.getDoc(`runs/${runId}`);
        if (!result) {
            throw new errors_1.PipelineError('finalize', 'Run record missing after pipeline execution');
        }
        return { runId, result };
    }
    async enqueuePipeline(runId, input) {
        if (!input?.rawText || input.rawText.trim().length === 0) {
            throw new errors_1.ValidationError('rawText must be a non-empty string');
        }
        await (0, state_store_1.getStateStore)().mergeDoc(`runs/${runId}`, {
            rawText: input.rawText,
            requiresApproval: input.requiresApproval ?? false,
            ...(input.demoScenario ? { demoScenario: input.demoScenario } : {}),
            ...(input.ingestionWarnings?.length
                ? { ingestionWarnings: input.ingestionWarnings }
                : {}),
        });
        await this.executePipelineCore(runId, input, { throwOnError: false });
    }
    /**
     * Resumes simulation after POST /runs/:runId/approve (human gate).
     */
    async continuePipelineAfterApproval(runId, plan) {
        const store = (0, state_store_1.getStateStore)();
        const run = await store.getDoc(`runs/${runId}`);
        if (!run) {
            throw new errors_1.ValidationError(`run ${runId} not found`);
        }
        if (run.status !== 'awaiting_approval') {
            throw new errors_1.ValidationError(`run ${runId} is not awaiting approval (status=${run.status})`);
        }
        const workingPlan = plan ?? run.plan;
        if (!workingPlan) {
            throw new errors_1.ValidationError(`run ${runId} has no ActionPlan`);
        }
        const durationsMs = {
            ...run.durationsMs,
        };
        const orchestrator = new pipeline_orchestrator_1.PipelineOrchestrator((evt) => this.traceEvt(evt));
        const { simulation } = await orchestrator.executeSimulationTail(runId, workingPlan, durationsMs);
        if (run.ingestion && run.insight) {
            try {
                const memoryAgent = new memory_agent_1.MemoryAgent((evt) => this.traceEvt(evt));
                await memoryAgent.persistCompletedRun({
                    runId,
                    rawText: run.rawText,
                    insight: run.insight,
                    plan: workingPlan,
                    simulation,
                });
            }
            catch (err) {
                logger_1.logger.warn({ err, runId }, 'continuePipelineAfterApproval: memory persist failed');
            }
        }
        const finalStatus = simulation.status === 'success'
            ? 'success'
            : simulation.status === 'partial'
                ? 'partial'
                : simulation.status === 'degraded'
                    ? 'degraded'
                    : 'failed';
        const completedAt = new Date().toISOString();
        await store.mergeDoc(`runs/${runId}`, {
            status: finalStatus,
            completedAt,
            durationsMs: durationsMs,
            plan: workingPlan,
        });
        await (0, run_confidence_1.persistRunConfidenceFields)(runId);
        await this.traceEvt({
            runId,
            phase: 'finalize',
            agentId: 'trace',
            summary: `OutcomeAgent sealed pipeline with status=${finalStatus}.`,
            agentStatus: 'completed',
            decision: `Terminal status ${finalStatus}; resumed after human approval.`,
            confidence: finalStatus === 'success' ? 0.93 : 0.71,
            toolsUsed: ['trace.append'],
            evidence: { durationsMs },
            level: finalStatus === 'success' ? 'info' : 'warn',
        });
    }
    async executePipelineCore(runId, input, opts) {
        const store = (0, state_store_1.getStateStore)();
        const durationsMs = {};
        try {
            await store.mergeDoc(`runs/${runId}`, { status: 'running' });
            const orchestrator = new pipeline_orchestrator_1.PipelineOrchestrator((evt) => this.traceEvt(evt));
            const { simulation } = await orchestrator.execute(runId, input, durationsMs);
            const finalStatus = simulation.status === 'success'
                ? 'success'
                : simulation.status === 'partial'
                    ? 'partial'
                    : simulation.status === 'degraded'
                        ? 'degraded'
                        : 'failed';
            const completedAt = new Date().toISOString();
            await store.mergeDoc(`runs/${runId}`, {
                status: finalStatus,
                completedAt,
                durationsMs: durationsMs,
            });
            await (0, run_confidence_1.persistRunConfidenceFields)(runId);
            await this.traceEvt({
                runId,
                phase: 'finalize',
                agentId: 'trace',
                summary: `OutcomeAgent sealed pipeline with status=${finalStatus}.`,
                agentStatus: 'completed',
                decision: `Terminal status ${finalStatus}; durations captured per phase.`,
                confidence: finalStatus === 'success' ? 0.93 : 0.71,
                toolsUsed: ['trace.append'],
                evidence: { durationsMs },
                level: finalStatus === 'success' ? 'info' : 'warn',
            });
        }
        catch (err) {
            if (err instanceof errors_1.PipelinePausedForApproval) {
                logger_1.logger.info({ runId: err.runId }, 'pipeline paused for human approval');
                await store.mergeDoc(`runs/${runId}`, {
                    durationsMs: durationsMs,
                });
                return;
            }
            const message = err instanceof Error ? err.message : String(err);
            logger_1.logger.error({ err, runId }, 'pipeline failed');
            const completedAt = new Date().toISOString();
            await store.mergeDoc(`runs/${runId}`, {
                status: 'failed',
                completedAt,
                durationsMs: durationsMs,
                pipelineError: message,
            });
            await (0, run_confidence_1.persistRunConfidenceFields)(runId);
            await this.traceEvt({
                runId,
                phase: 'finalize',
                agentId: 'trace',
                summary: `OutcomeAgent recorded fatal pipeline abort: ${message}`,
                agentStatus: 'failed',
                decision: message,
                confidence: 0.22,
                toolsUsed: ['trace.append'],
                evidence: { error: message },
                level: 'critical',
            });
            if (opts.throwOnError) {
                throw err instanceof errors_1.PipelineError ? err : new errors_1.PipelineError('finalize', message);
            }
        }
    }
    traceEvt(input) {
        return trace_stream_1.traceStream.append(input);
    }
    async invokeTool(toolName, args) {
        switch (toolName) {
            case 'lang.detect':
                return (0, local_reasoning_1.localDetectLanguage)(String(args.text ?? ''));
            case 'trace.append': {
                const AGENT_STATUSES = [
                    'started',
                    'thinking',
                    'decided',
                    'completed',
                    'failed',
                    'handoff',
                    'awaiting_approval',
                ];
                const agentStatus = typeof args.agentStatus === 'string' && AGENT_STATUSES.includes(args.agentStatus)
                    ? args.agentStatus
                    : undefined;
                let handoff;
                const ho = args.handoff;
                if (ho &&
                    typeof ho === 'object' &&
                    typeof ho.from === 'string' &&
                    typeof ho.to === 'string' &&
                    typeof ho.context === 'string') {
                    handoff = {
                        from: ho.from,
                        to: ho.to,
                        context: ho.context,
                    };
                }
                let toolsUsed;
                if (Array.isArray(args.toolsUsed)) {
                    toolsUsed = args.toolsUsed.filter((t) => typeof t === 'string');
                    if (toolsUsed.length === 0)
                        toolsUsed = undefined;
                }
                const appendPayload = {
                    runId: String(args.runId),
                    phase: args.phase,
                    agentId: String(args.agentId),
                    summary: String(args.summary),
                    evidence: args.evidence,
                    level: args.level,
                    latencyMs: typeof args.latencyMs === 'number' ? args.latencyMs : undefined,
                };
                if (typeof args.agent === 'string' && args.agent.trim())
                    appendPayload.agent = args.agent.trim();
                if (typeof args.goal === 'string' && args.goal.trim())
                    appendPayload.goal = args.goal.trim();
                if (agentStatus !== undefined)
                    appendPayload.agentStatus = agentStatus;
                if (handoff !== undefined)
                    appendPayload.handoff = handoff;
                if (typeof args.decision === 'string' && args.decision.trim())
                    appendPayload.decision = args.decision.trim();
                if (typeof args.confidence === 'number' && Number.isFinite(args.confidence))
                    appendPayload.confidence = args.confidence;
                if (toolsUsed !== undefined)
                    appendPayload.toolsUsed = toolsUsed;
                return trace_stream_1.traceStream.append(appendPayload);
            }
            case 'firestore.commit': {
                const docPath = String(args.docPath);
                const patch = (args.patch ?? []);
                const result = await (0, state_store_1.getStateStore)().applyPatch(docPath, patch);
                return { ok: true, version: result.version, before: result.before, after: result.after };
            }
            case 'mockApi.invoke': {
                const action = {
                    id: `inline_${(0, uuid_1.v4)()}`,
                    title: String(args.operation),
                    description: '',
                    category: args.service ??
                        'comms',
                    targetEntity: { type: 'channel', value: String(args.service ?? 'inline') },
                    expectedDeltaPct: 0,
                    evaluationWindowDays: 1,
                    playbook: ['inline'],
                    rollbackPlan: ['pause-spend', 'revert-discount'],
                    riskScore: 0.1,
                };
                return (0, simulation_agent_1.invokeMockApiPayload)(action, typeof args.runId === 'string' && args.runId.trim()
                    ? args.runId.trim()
                    : `mcp_${(0, uuid_1.v4)()}`);
            }
            case 'notifier.push':
                return notifier_1.notifier.pushRaw({
                    runId: args.runId ? String(args.runId) : undefined,
                    audience: String(args.audience),
                    title: String(args.title),
                    body: String(args.body),
                    deepLink: args.deepLink ? String(args.deepLink) : undefined,
                    data: args.data ?? undefined,
                });
            case 'notifier.email':
                return notifier_1.notifier.emailRaw({
                    runId: args.runId ? String(args.runId) : undefined,
                    to: String(args.to),
                    subject: String(args.subject),
                    html: String(args.html),
                    previewText: args.previewText ? String(args.previewText) : undefined,
                });
            case 'crm.update': {
                const fields = args.fields ?? {};
                return (0, simulation_agent_1.persistCrmLedgerRecord)({
                    runId: String(args.runId ?? 'inline'),
                    entityType: String(args.entityType),
                    entityValue: String(args.entityValue),
                    sheetName: String(args.sheetName),
                    fields,
                });
            }
            case 'catalog.lookup': {
                const entityType = String(args.entityType ?? 'region');
                const query = String(args.query ?? '').trim() || 'unknown';
                const slug = query.replace(/\s+/g, '_').slice(0, 48);
                return {
                    matches: [
                        {
                            id: `${entityType}:${slug}`,
                            name: query,
                            metadata: { stub: true, entityType },
                        },
                    ],
                };
            }
            case 'region.benchmarks': {
                const regionSlug = String(args.regionSlug ?? 'unknown').trim() || 'unknown';
                return {
                    regionSlug,
                    metrics: {
                        orders_avg_30d: 420,
                        aov_usd: 58,
                        churn_pct: 3.2,
                    },
                };
            }
            case 'calendar.windows': {
                const regionSlug = String(args.regionSlug ?? 'global');
                const durationDays = typeof args.durationDays === 'number' ? Math.min(90, Math.max(1, args.durationDays)) : 7;
                const now = Date.now();
                const spanMs = durationDays * 86_400_000;
                return {
                    regionSlug,
                    windows: [
                        {
                            startsAt: new Date(now + 86_400_000).toISOString(),
                            endsAt: new Date(now + 86_400_000 + spanMs).toISOString(),
                            score: 0.92,
                        },
                        {
                            startsAt: new Date(now + 7 * 86_400_000).toISOString(),
                            endsAt: new Date(now + 7 * 86_400_000 + spanMs).toISOString(),
                            score: 0.78,
                        },
                    ],
                };
            }
            default:
                throw new errors_1.ToolExecutionError(toolName, 'unknown tool');
        }
    }
}
exports.AntigravityMcpBridge = AntigravityMcpBridge;
exports.mcpBridge = new AntigravityMcpBridge();
//# sourceMappingURL=antigravity-mcp-bridge.js.map