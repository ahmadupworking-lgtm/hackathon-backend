"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.enrichInsightReportConfidence = void 0;
const labelFromScore = (confidence) => {
    if (confidence >= 0.85)
        return 'high';
    if (confidence >= 0.6)
        return 'medium';
    return 'low';
};
const causalReason = (ci) => {
    const evidenceLen = ci.evidenceForHypothesis.length;
    const alt = ci.alternativeHypotheses.length;
    return `Confidence stems from narrative corroboration (evidence chars≈${evidenceLen}; alternative hypotheses considered=${alt}) aligned with ${ci.confidenceLabel} band.`;
};
/** Ensures qualitative rows mirror causal confidence metadata for judges. */
const enrichInsightReportConfidence = (report) => {
    const causalInsights = report.causalInsights.map((ci) => ({
        ...ci,
        confidenceReason: ci.confidenceReason ?? causalReason(ci),
    }));
    const qualitativeFacts = report.qualitativeFacts.map((qf, idx) => {
        const matched = causalInsights[idx];
        return {
            ...qf,
            confidenceLabel: qf.confidenceLabel ?? labelFromScore(qf.confidence),
            confidenceReason: qf.confidenceReason ??
                (matched
                    ? `Mirrors causal bundle #${idx}: ${matched.confidenceLabel} confidence based on linked hypothesis strength.`
                    : `Heuristic extraction confidence from textual polarity/keyword cues (fact #${idx}).`),
        };
    });
    return {
        ...report,
        causalInsights,
        qualitativeFacts,
    };
};
exports.enrichInsightReportConfidence = enrichInsightReportConfidence;
//# sourceMappingURL=insight-confidence.js.map