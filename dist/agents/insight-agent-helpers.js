"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.avgInsightConfidence = avgInsightConfidence;
function avgInsightConfidence(insight) {
    const causal = insight.causalInsights ?? [];
    if (causal.length > 0) {
        const sum = causal.reduce((acc, c) => acc + (c.confidence ?? 0), 0);
        return Math.round((sum / causal.length) * 100) / 100;
    }
    const facts = insight.qualitativeFacts ?? [];
    if (facts.length === 0)
        return 0.82;
    const sum = facts.reduce((acc, f) => acc + (f.confidence ?? 0), 0);
    return Math.round((sum / facts.length) * 100) / 100;
}
//# sourceMappingURL=insight-agent-helpers.js.map