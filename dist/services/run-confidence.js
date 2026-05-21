"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.computeTopLevelConfidence = exports.enrichSimulationAggregate = exports.enrichPlanActionConfidences = exports.critiqueToPersist = void 0;
exports.persistRunConfidenceFields = persistRunConfidenceFields;
const state_store_1 = require("./state-store");
const round2 = (n) => Math.round(n * 100) / 100;
const critiqueToPersist = (c) => {
    const perActionConfidence = {};
    for (const f of c.actionFeedback) {
        perActionConfidence[f.actionId] = f.confidence;
    }
    return {
        approved: c.approved,
        overallConfidence: c.overallConfidence,
        perActionConfidence,
    };
};
exports.critiqueToPersist = critiqueToPersist;
/** Adds ROI / holistic confidence columns planners may omit. */
const enrichPlanActionConfidences = (plan, critique) => {
    const criticById = new Map(critique?.actionFeedback.map((f) => [f.actionId, f.confidence]) ?? []);
    const liftAction = (a) => {
        const roiRaw = typeof a.expectedROI === 'number'
            ? Math.min(0.95, 0.52 + Math.min(Math.max(a.expectedROI, 0), 45) / 90)
            : 0.62;
        const expectedROIConfidence = round2(roiRaw * (1 - a.riskScore * 0.35));
        const plannerSignal = typeof a.confidence === 'number'
            ? a.confidence
            : Math.min(0.93, 0.58 + (1 - a.riskScore) * 0.32 + (a.feasibilityScore ?? 0.65) * 0.18);
        const criticSignal = criticById.get(a.id);
        const blended = criticSignal !== undefined
            ? round2(plannerSignal * 0.55 + criticSignal * 0.45)
            : round2(plannerSignal);
        const overallActionConfidence = round2(Math.min(0.97, blended));
        return {
            ...a,
            expectedROIConfidence,
            overallActionConfidence,
        };
    };
    const actions = plan.actions.map(liftAction);
    const bundles = plan.alternativeBundles?.map((b) => ({
        ...b,
        candidates: b.candidates.map((c) => liftAction(c)),
    }));
    return {
        ...plan,
        actions,
        ...(bundles ? { alternativeBundles: bundles } : {}),
    };
};
exports.enrichPlanActionConfidences = enrichPlanActionConfidences;
const enrichSimulationAggregate = (sim) => {
    if (sim.actions.length === 0) {
        return {
            ...sim,
            projectionConfidence: 0.35,
            dataQualityScore: 0.25,
            assumptionsCaveats: ['No simulated actions materialized — projections unavailable.'],
        };
    }
    const projectionConfidence = sim.actions.reduce((s, a) => s + a.outcome.confidence, 0) / sim.actions.length;
    const diffMass = sim.actions.reduce((s, a) => s + a.diff.length, 0);
    const notifyMass = sim.actions.reduce((s, a) => s + a.notifications.length, 0);
    const dataQualityScore = Math.min(1, 0.35 + Math.min(0.45, diffMass * 0.02) + Math.min(0.25, notifyMass * 0.04));
    const assumptionsCaveats = [
        'Sandbox CRM + notifier mocks — not production telemetry.',
        'Projection curve uses deterministic playbook priors, not live elasticity.',
    ];
    if (sim.status !== 'success') {
        assumptionsCaveats.push(`Simulation aggregate status=${sim.status} — some actions rolled back.`);
    }
    return {
        ...sim,
        projectionConfidence: round2(projectionConfidence),
        dataQualityScore: round2(dataQualityScore),
        assumptionsCaveats,
    };
};
exports.enrichSimulationAggregate = enrichSimulationAggregate;
const computeTopLevelConfidence = (run) => {
    const insight = run.insight;
    const plan = run.plan;
    const sim = run.simulation;
    const critique = run.critiqueSummary;
    let insightScore = 0.72;
    if (insight) {
        const causal = insight.causalInsights.map((c) => c.confidence);
        const facts = insight.qualitativeFacts.map((q) => q.confidence);
        const pool = [...causal, ...facts];
        insightScore = pool.length ? pool.reduce((a, b) => a + b, 0) / pool.length : 0.65;
    }
    let planScore = 0.7;
    if (plan?.actions?.length) {
        const xs = plan.actions
            .map((a) => a.overallActionConfidence ?? a.confidence ?? 0.72)
            .filter((x) => typeof x === 'number');
        planScore = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0.68;
    }
    let simScore = sim?.projectionConfidence ?? 0.68;
    if (sim?.dataQualityScore !== undefined) {
        simScore = round2(simScore * 0.75 + sim.dataQualityScore * 0.25);
    }
    const criticScore = critique?.overallConfidence ?? planScore * 0.95;
    const combined = insightScore * 0.28 + planScore * 0.26 + simScore * 0.26 + criticScore * 0.2;
    return round2(Math.min(0.98, Math.max(0.15, combined)));
};
exports.computeTopLevelConfidence = computeTopLevelConfidence;
async function persistRunConfidenceFields(runId) {
    const store = (0, state_store_1.getStateStore)();
    const run = await store.getDoc(`runs/${runId}`);
    if (!run)
        return;
    const topLevelConfidence = (0, exports.computeTopLevelConfidence)(run);
    await store.mergeDoc(`runs/${runId}`, {
        topLevelConfidence,
    });
}
//# sourceMappingURL=run-confidence.js.map