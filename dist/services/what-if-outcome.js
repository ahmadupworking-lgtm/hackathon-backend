"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildWhatIfOutcomeReport = exports.applyWhatIfOverrides = void 0;
const projection_1 = require("./projection");
const roundTo = (n, d) => {
    const m = 10 ** d;
    return Math.round(n * m) / m;
};
/**
 * Applies judge slider overrides to a shallow clone of the action for projection only.
 */
const applyWhatIfOverrides = (action, overrides) => {
    let deltaMult = 1;
    let riskBias = 0;
    const t = `${action.title} ${action.description}`.toLowerCase();
    const logisticsCue = action.category === 'inventory' ||
        t.includes('route') ||
        t.includes('logistics') ||
        t.includes('fulfillment') ||
        t.includes('lead time');
    const commerceCue = action.category === 'pricing' ||
        action.category === 'marketing' ||
        t.includes('discount') ||
        t.includes('campaign');
    if (commerceCue) {
        if (typeof overrides.discountPct === 'number') {
            const baseline = Math.max(3, Math.abs(action.expectedDeltaPct) || 12);
            deltaMult *= Math.min(2.8, Math.max(0.25, overrides.discountPct / baseline));
        }
        if (typeof overrides.campaignReachUsers === 'number') {
            const baseReach = 10_000;
            const reachRatio = Math.sqrt(Math.max(500, overrides.campaignReachUsers) / baseReach);
            riskBias -= Math.min(0.08, (reachRatio - 1) * 0.05);
        }
    }
    if (logisticsCue) {
        if (typeof overrides.routeEfficiencyGainPct === 'number') {
            deltaMult *= Math.min(2.2, Math.max(0.35, overrides.routeEfficiencyGainPct / 18));
        }
        if (typeof overrides.leadTimeReductionDays === 'number') {
            riskBias -= Math.min(0.12, overrides.leadTimeReductionDays / 120);
        }
    }
    const nextRisk = Math.min(1, Math.max(0, action.riskScore + riskBias));
    return {
        ...action,
        expectedDeltaPct: roundTo(action.expectedDeltaPct * deltaMult, 2),
        riskScore: roundTo(nextRisk, 3),
    };
};
exports.applyWhatIfOverrides = applyWhatIfOverrides;
const buildWhatIfOutcomeReport = (plan, overrides) => {
    const projections = plan.actions.map((a) => (0, projection_1.projectOutcome)((0, exports.applyWhatIfOverrides)(a, overrides)));
    const projectedAvgPct = projections.length === 0
        ? 0
        : projections.reduce((s, p) => s + p.projectedDeltaPct, 0) / projections.length;
    const confidenceAvg = projections.length === 0
        ? 0
        : projections.reduce((s, p) => s + p.confidence, 0) / projections.length;
    return {
        generatedAt: new Date().toISOString(),
        projectedAvgPct: roundTo(projectedAvgPct, 2),
        confidenceAvg: roundTo(confidenceAvg, 2),
        rationale: 'Lightweight OutcomeAgent-style projection using deterministic simulator math with parameter overrides.',
        parameterOverrides: { ...overrides },
        agentsExecuted: ['OutcomeProjection'],
    };
};
exports.buildWhatIfOutcomeReport = buildWhatIfOutcomeReport;
//# sourceMappingURL=what-if-outcome.js.map