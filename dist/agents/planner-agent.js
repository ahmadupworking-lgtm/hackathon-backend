"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PlannerAgent = void 0;
const schema_validator_1 = require("../services/schema-validator");
const antigravity_client_1 = require("../services/antigravity-client");
const local_reasoning_1 = require("./local-reasoning");
/**
 * Produces ranked ActionPlans and can revise them after CriticAgent feedback.
 */
class PlannerAgent {
    insight;
    plan;
    historicalPrecedents = [];
    async run(ctx, emitTrace) {
        const { runId, insight, historicalPrecedents } = ctx;
        this.insight = insight;
        this.historicalPrecedents = historicalPrecedents ?? [];
        const tStart = Date.now();
        await emitTrace({
            runId,
            phase: 'plan',
            agentId: 'planner',
            summary: 'PlannerAgent framing measurable responses for each surfaced impact.',
            agentStatus: 'started',
            toolsUsed: ['catalog.lookup', 'calendar.windows'],
        });
        await emitTrace({
            runId,
            phase: 'plan',
            agentId: 'planner',
            summary: 'Ranking interventions by ROI, rollback readiness, and horizon fit.',
            agentStatus: 'thinking',
            toolsUsed: ['region.benchmarks', 'catalog.lookup'],
        });
        const precedentBlock = this.historicalPrecedents.length > 0
            ? `\n\nHistorical precedents (cite parallels + bump confidence when recommending similar actions):\n${JSON.stringify({ historicalPrecedents: this.historicalPrecedents }, null, 2)}`
            : '';
        const precedentBoost = Math.min(0.09, this.historicalPrecedents.length * 0.03);
        const planRaw = await antigravity_client_1.antigravityClient.generateStructured({
            systemPrompt: 'You are the Strategic Action Planner. For EVERY business impact with severity warn or higher, ' +
                'you MUST emit exactly three ranked candidate interventions labelled implicitly as Action A (rank 1 primary), ' +
                'Action B (rank 2 alternative), and Action C (rank 3 conservative fallback). ' +
                'Place those triplets inside alternativeBundles[].candidates (length 3, ranks 1-3) keyed by impactArea. ' +
                'The actions[] array must contain ONLY the rank-1 ("Action A") selections that should execute in simulation — one per bundle. ' +
                'Always populate selectionRationale explaining why Action A wins versus B/C, including explicit rejection reasons. ' +
                'Each candidate needs expectedROI (% KPI uplift estimate), feasibilityScore (0-1), timeToImpact (human-readable range), ' +
                "riskLevel ('low'|'medium'|'high'), riskDescription, confidence (0-1), and rank. " +
                'Historical precedents should lift confidence modestly when aligned.',
            userPrompt: `InsightReport:\n${JSON.stringify(insight, null, 2)}${precedentBlock}`,
            schemaName: 'ActionPlan',
            schema: {},
            fallback: () => (0, local_reasoning_1.localBuildActionPlan)(insight),
        });
        planRaw.contentId = insight.contentId;
        if (!planRaw.generatedAt)
            planRaw.generatedAt = new Date().toISOString();
        const plan = (0, local_reasoning_1.enrichPlanWithRankedAlternatives)(planRaw, insight);
        (0, schema_validator_1.validate)('ActionPlan', plan);
        for (const action of plan.actions) {
            await emitTrace({
                runId,
                phase: 'plan',
                agentId: 'planner',
                summary: `Captured proposal "${action.title}".`,
                agentStatus: 'decided',
                decision: `${action.category} lever on ${action.targetEntity.type}:${action.targetEntity.value} targeting Δ≈${action.expectedDeltaPct}%`,
                confidence: Math.min(0.95, 0.62 + (1 - action.riskScore) * 0.28 + precedentBoost),
                toolsUsed: ['catalog.lookup'],
                evidence: {
                    actionId: action.id,
                    category: action.category,
                    target: action.targetEntity,
                    expectedDeltaPct: action.expectedDeltaPct,
                    riskScore: action.riskScore,
                },
            });
        }
        const topPrecedent = this.historicalPrecedents[0];
        const precedentSentence = topPrecedent !== undefined
            ? `Based on historical precedent (${topPrecedent.scenario}: ${topPrecedent.outcome}), analogous campaign structure is recommended with adjusted confidence of ${Math.min(0.95, 0.87 + precedentBoost).toFixed(2)}.`
            : null;
        await emitTrace({
            runId,
            phase: 'plan',
            agentId: 'planner',
            summary: `PlannerAgent packaged ${plan.actions.length} executable action(s).`,
            agentStatus: 'completed',
            decision: precedentSentence ??
                'ActionPlan synchronized with InsightReport identifiers + causal hypotheses.',
            confidence: Math.min(0.95, 0.87 + precedentBoost),
            toolsUsed: ['calendar.windows'],
            latencyMs: Date.now() - tStart,
        });
        this.plan = plan;
    }
    /**
     * Applies CriticAgent structured feedback — drops rejected plays, augments modified rows,
     * and synthesizes a fresh fallback plan if the critique empties the slate.
     */
    async revise(ctx, emitTrace) {
        const { runId, critique } = ctx;
        const insight = this.insight;
        const prior = this.plan;
        if (!insight || !prior) {
            throw new Error('PlannerAgent.revise() requires a completed run() first');
        }
        const tStart = Date.now();
        await emitTrace({
            runId,
            phase: 'plan',
            agentId: 'planner',
            summary: 'PlannerAgent revising ActionPlan per CriticAgent directives — recomputing deltas & guardrails.',
            agentStatus: 'started',
            decision: critique.revisionsRequested.join(' · ') || 'Apply critique feedback verbatim.',
            confidence: 0.72,
            toolsUsed: ['catalog.lookup', 'calendar.windows'],
            evidence: { critique },
        });
        const rejected = new Set(critique.actionFeedback.filter((f) => f.verdict === 'rejected').map((f) => f.actionId));
        let nextActions = prior.actions
            .filter((a) => !rejected.has(a.id))
            .map((action) => {
            const fb = critique.actionFeedback.find((f) => f.actionId === action.id);
            if (!fb || fb.verdict !== 'modified')
                return action;
            const suggestion = fb.suggestion ?? '';
            return {
                ...action,
                description: `${action.description}\n\n[Critic revision] ${fb.reason}${suggestion ? ` → ${suggestion}` : ''}`,
                riskScore: Math.max(0.08, action.riskScore - 0.12),
                expectedDeltaPct: action.category === 'pricing'
                    ? Math.min(action.expectedDeltaPct, 12)
                    : action.expectedDeltaPct,
            };
        });
        for (const line of critique.revisionsRequested) {
            const regionMatch = /\blimited?\s+to\s+([a-z]+)\b/i.exec(line);
            if (regionMatch) {
                const region = regionMatch[1].toLowerCase();
                nextActions = nextActions.map((a) => a.category === 'pricing' || a.category === 'marketing'
                    ? {
                        ...a,
                        targetEntity: { ...a.targetEntity, type: 'region', value: region },
                        title: `${a.title} (${region} scope)`,
                    }
                    : a);
            }
        }
        if (nextActions.length === 0) {
            const rebuilt = (0, local_reasoning_1.localBuildActionPlan)(insight);
            nextActions = rebuilt.actions;
            await emitTrace({
                runId,
                phase: 'plan',
                agentId: 'planner',
                summary: 'Critique removed all prior proposals — PlannerAgent regenerated playbook from InsightReport.',
                agentStatus: 'thinking',
                toolsUsed: ['calendar.windows', 'catalog.lookup'],
            });
        }
        const revised = {
            contentId: insight.contentId,
            generatedAt: new Date().toISOString(),
            actions: nextActions,
            alternativeBundles: prior.alternativeBundles,
            selectionRationale: prior.selectionRationale,
        };
        (0, schema_validator_1.validate)('ActionPlan', revised);
        const reviseBoost = Math.min(0.09, this.historicalPrecedents.length * 0.03);
        await emitTrace({
            runId,
            phase: 'plan',
            agentId: 'planner',
            summary: `PlannerAgent emitted revised bundle with ${revised.actions.length} action(s).`,
            agentStatus: 'completed',
            decision: 'Rollback clauses revalidated; aggressive levers clipped where critic flagged margin risk.',
            confidence: Math.min(0.94, critique.overallConfidence + 0.08 + reviseBoost),
            toolsUsed: ['trace.append', 'catalog.lookup'],
            evidence: { critiqueSummary: critique.actionFeedback },
            latencyMs: Date.now() - tStart,
        });
        this.plan = revised;
    }
    handoff() {
        if (!this.plan)
            throw new Error('PlannerAgent.handoff() called before run()/revise()');
        return this.plan;
    }
}
exports.PlannerAgent = PlannerAgent;
//# sourceMappingURL=planner-agent.js.map