import type { InsightReport, OutcomeProjection, ProposedAction } from '../types/domain';
import { narrativeStressMultiplier } from './simulation-metric-profile';

/**
 * Deterministic outcome projection.
 *
 * The intent is *not* to predict reality — it's to provide a credible,
 * reproducible projection that the simulator can attach to every action so
 * the Flutter "Before vs After" view always has a meaningful number.
 *
 * The model is a tunable closed-form expression that combines:
 *   - declared expected delta (truth signal),
 *   - risk score (penalizes confidence and dampens magnitude),
 *   - category prior (different categories converge at different rates),
 *   - playbook depth (more steps -> tighter execution -> higher confidence).
 */

const CATEGORY_PRIOR: Record<ProposedAction['category'], number> = {
  pricing: 0.85,
  marketing: 0.7,
  inventory: 0.78,
  staffing: 0.6,
  comms: 0.55,
  escalation: 0.5,
};

export const projectOutcome = (
  action: ProposedAction,
  insight?: InsightReport,
): OutcomeProjection => {
  const prior = CATEGORY_PRIOR[action.category] ?? 0.6;
  const playbookFactor = Math.min(1, 0.5 + action.playbook.length * 0.08);
  const riskDamp = 1 - Math.min(0.6, action.riskScore * 0.6);
  const narrativeStress = insight ? narrativeStressMultiplier(insight) : 1;

  const projectedDeltaPct = roundTo(
    action.expectedDeltaPct * riskDamp * playbookFactor * narrativeStress,
    2,
  );
  const confidence = roundTo(
    Math.max(0.2, Math.min(0.95, prior * playbookFactor * (1 - action.riskScore * 0.3))),
    2,
  );
  const horizonDays = action.evaluationWindowDays;

  return {
    projectedDeltaPct,
    confidence,
    horizonDays,
    rationale:
      `Projected ${projectedDeltaPct}% in ${horizonDays}d ` +
      `(prior=${prior}, playbookDepth=${action.playbook.length}, risk=${action.riskScore}, stress=${roundTo(narrativeStress, 2)}).`,
  };
};

const roundTo = (n: number, d: number): number => {
  const m = 10 ** d;
  return Math.round(n * m) / m;
};
