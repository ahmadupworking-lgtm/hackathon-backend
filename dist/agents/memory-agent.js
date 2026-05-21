"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MemoryAgent = void 0;
const memory_store_1 = require("./memory-store");
const local_reasoning_1 = require("./local-reasoning");
function numericConfidenceToLabel(score) {
    if (score >= 0.85)
        return 'High';
    if (score >= 0.6)
        return 'Medium';
    return 'Low';
}
function precedentFromRecord(r) {
    return {
        scenario: r.insightSummary,
        actionTaken: r.actionsTaken.join('; '),
        outcome: r.simulatedOutcome,
        confidence: numericConfidenceToLabel(r.confidenceScore),
    };
}
function overlapScore(tagsA, tagsB) {
    const setB = new Set(tagsB.map((t) => t.toLowerCase()));
    let n = 0;
    for (const t of tagsA) {
        if (setB.has(t.toLowerCase()))
            n += 1;
    }
    return n;
}
/** Surfaces top historical precedents + persistence hooks used by PipelineOrchestrator. */
class MemoryAgent {
    emitTrace;
    constructor(emitTrace) {
        this.emitTrace = emitTrace;
    }
    /**
     * Loads persistent memory (auto-seeding fictional demos when empty), scores rows by domain + insight tags,
     * emits the judge-facing trace line, and returns planner/insight precedent envelopes.
     */
    async prime(runId, rawText) {
        const storePath = (0, memory_store_1.resolveMemoryStorePath)();
        const rows = (0, memory_store_1.ensureDemoMemoryHydrated)(storePath);
        const queryDomain = (0, local_reasoning_1.localClassifyBusinessDomain)(rawText);
        const queryTags = (0, local_reasoning_1.inferInsightTypeTags)(rawText);
        const scored = rows
            .map((row) => {
            let score = 0;
            if (row.domain === queryDomain)
                score += 12;
            score += overlapScore(queryTags, row.insightTypeTags) * 5;
            const stamp = Date.parse(row.timestamp);
            if (!Number.isNaN(stamp)) {
                const ageDays = (Date.now() - stamp) / (86_400_000);
                score += Math.max(0, 6 - ageDays / 120);
            }
            return { row, score };
        })
            .sort((a, b) => b.score - a.score);
        const top = scored.slice(0, 3).filter((s) => s.score > 0);
        const historicalPrecedents = top.map((t) => precedentFromRecord(t.row));
        await this.emitTrace({
            runId,
            phase: 'ingest',
            agentId: 'memory',
            summary: historicalPrecedents.length === 0
                ? 'MemoryAgent primed — no strong precedent overlap for this ingest fingerprint.'
                : `MemoryAgent retrieved ${historicalPrecedents.length} relevant precedents — adjusting action confidence`,
            agentStatus: 'completed',
            decision: historicalPrecedents[0] !== undefined
                ? `Closest precedent: ${historicalPrecedents[0].scenario}`
                : 'No precedent lock — greenfield reasoning.',
            confidence: historicalPrecedents.length > 0 ? 0.82 : 0.55,
            toolsUsed: ['memory.store.query'],
            evidence: {
                storePath,
                queryDomain,
                queryTags,
                matchedRunIds: top.map((t) => t.row.runId),
            },
            level: 'info',
        });
        return { historicalPrecedents, queryDomain, queryTags };
    }
    /** Persists the tail of a pipeline execution so subsequent runs can reuse it as precedent intelligence. */
    async persistCompletedRun(args) {
        const insightSummary = args.insight.causalInsights[0]?.fact ??
            args.insight.businessImpacts[0]?.rationale ??
            args.insight.qualitativeFacts[0]?.statement ??
            'Insight summary unavailable';
        const row = {
            runId: args.runId,
            domain: args.insight.businessDomain ?? (0, local_reasoning_1.localClassifyBusinessDomain)(args.rawText),
            insightSummary: insightSummary.slice(0, 280),
            insightTypeTags: (0, local_reasoning_1.inferInsightTypeTags)(args.rawText),
            actionsTaken: args.plan.actions.map((a) => a.title),
            simulatedOutcome: summarizeSimulation(args.simulation),
            confidenceScore: avgSimulationConfidence(args.simulation),
            timestamp: new Date().toISOString(),
        };
        (0, memory_store_1.appendMemoryRecord)(row);
    }
}
exports.MemoryAgent = MemoryAgent;
function summarizeSimulation(sim) {
    if (!sim.actions.length)
        return `Simulation ${sim.status} — no actions executed.`;
    const head = sim.actions[0];
    const d = head.outcome.projectedDeltaPct;
    const h = head.outcome.horizonDays;
    return `Primary lever projected Δ${d}% over ${h}d horizon (${sim.status}).`;
}
function avgSimulationConfidence(sim) {
    if (!sim.actions.length)
        return 0.55;
    const sum = sim.actions.reduce((acc, a) => acc + (a.outcome.confidence ?? 0), 0);
    return Math.round((sum / sim.actions.length) * 100) / 100;
}
//# sourceMappingURL=memory-agent.js.map