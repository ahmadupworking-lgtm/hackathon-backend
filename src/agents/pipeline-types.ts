import type { AppendInput } from '../services/trace-stream';
import type { InputKind, TraceEvent } from '../types/domain';

/** HTTP / MCP pipeline input (normalized text + provenance). */
export interface RunInput {
  rawText: string;
  sourceHint?: string;
  locale?: string;
  inputKind?: InputKind;
  sourceUri?: string;
  /** Pause after critic-approved plan until POST /runs/:runId/approve. */
  requiresApproval?: boolean;
  /** Scripted judge demos with deterministic artifacts + traces. */
  demoScenario?: 'FuelPriceCascade' | string;
  /** Persisted on RunRecord for partial ingestion UX (Flutter banner). */
  ingestionWarnings?: string[];
}

export type EmitTrace = (evt: AppendInput) => Promise<TraceEvent>;

export type ActionCritiqueVerdict = 'approved' | 'modified' | 'rejected';

export interface ActionFeedback {
  actionId: string;
  verdict: ActionCritiqueVerdict;
  reason: string;
  suggestion: string | null;
  /** Per-action critic confidence (0–1), fused into RunRecord.topLevelConfidence. */
  confidence: number;
}

/** Structured adversarial review emitted by CriticAgent. */
export interface CritiqueReport {
  approved: boolean;
  overallConfidence: number;
  actionFeedback: ActionFeedback[];
  revisionsRequested: string[];
}

export const MAX_CRITIC_REVISION_CYCLES = 2;
