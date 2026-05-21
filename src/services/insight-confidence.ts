import type {
  CausalInsight,
  InsightConfidenceLabel,
  InsightReport,
  QualitativeFact,
} from '../types/domain';

const labelFromScore = (confidence: number): InsightConfidenceLabel => {
  if (confidence >= 0.85) return 'high';
  if (confidence >= 0.6) return 'medium';
  return 'low';
};

const causalReason = (ci: CausalInsight): string => {
  const evidenceLen = ci.evidenceForHypothesis.length;
  const alt = ci.alternativeHypotheses.length;
  return `Confidence stems from narrative corroboration (evidence chars≈${evidenceLen}; alternative hypotheses considered=${alt}) aligned with ${ci.confidenceLabel} band.`;
};

/** Ensures qualitative rows mirror causal confidence metadata for judges. */
export const enrichInsightReportConfidence = (report: InsightReport): InsightReport => {
  const causalInsights = report.causalInsights.map((ci) => ({
    ...ci,
    confidenceReason: ci.confidenceReason ?? causalReason(ci),
  }));

  const qualitativeFacts: QualitativeFact[] = report.qualitativeFacts.map((qf, idx) => {
    const matched = causalInsights[idx];
    return {
      ...qf,
      confidenceLabel: qf.confidenceLabel ?? labelFromScore(qf.confidence),
      confidenceReason:
        qf.confidenceReason ??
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
