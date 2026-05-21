/**
 * Domain types — mirror the JSON schemas under .agents/tools/schemas/.
 * Kept intentionally narrow so the validator (Ajv) is the single source of
 * truth at runtime; these interfaces give us TS ergonomics at compile time.
 */

export type Severity = 'info' | 'warn' | 'high' | 'critical';

/** Lifecycle tag judges see on each trace line (distinct from pipeline RunStatus). */
export type TraceAgentStatus =
  | 'started'
  | 'thinking'
  | 'decided'
  | 'completed'
  | 'failed'
  | 'handoff'
  | 'awaiting_approval';

export interface TraceHandoff {
  from: string;
  to: string;
  context: string;
}
export type Phase = 'ingest' | 'extract' | 'plan' | 'simulate' | 'notify' | 'finalize';
export type SourceType =
  | 'sales-report'
  | 'market-news'
  | 'support-ticket'
  | 'ops-alert'
  | 'generic';

/** The medium the user submitted content through. */
export type InputKind = 'text' | 'pdf' | 'url' | 'dashboard';

export interface IngestedContent {
  id: string;
  rawText: string;
  language: string;
  /** Domain classification (sales-report / market-news / …). */
  sourceType: SourceType;
  /** Input medium (raw text vs PDF vs URL vs dashboard JSON). */
  inputKind: InputKind;
  sourceHint?: string;
  /** Original URL when inputKind=url, original filename when inputKind=pdf. */
  sourceUri?: string;
  locale?: string;
  ingestedAt: string;
  redactions?: Array<{ start: number; end: number; reason: string }>;
}

/** Commercial vertical inferred from raw narrative tokens — affects causal framing vocabulary. */
export type InsightBusinessDomain =
  | 'logistics'
  | 'retail'
  | 'policy'
  | 'finance'
  | 'supply-chain'
  | 'hr';

/** Confidence bucket aligned with numeric InsightConfidence thresholds in causalInsights. */
export type InsightConfidenceLabel = 'high' | 'medium' | 'low';

export interface QualitativeFact {
  statement: string;
  polarity: 'positive' | 'neutral' | 'negative';
  confidence: number;
  /** Aligns with causal insight buckets when surfaced as judge-facing copy. */
  confidenceLabel?: InsightConfidenceLabel;
  /** Short rationale for the numeric confidence score. */
  confidenceReason?: string;
  evidenceRefs?: number[];
}

/** Hypothesis-rich causal bundle surfaced to judges (fact + hypothesized drivers + evidence). */
export interface CausalInsight {
  fact: string;
  rootCauseHypothesis: string;
  evidenceForHypothesis: string;
  alternativeHypotheses: string[];
  confidence: number;
  confidenceLabel: InsightConfidenceLabel;
  surprisingInsight: boolean;
  surprisingExplanation?: string;
  domainFraming?: string;
  /** Narrates evidence strength backing confidenceLabel. */
  confidenceReason?: string;
}

/** Planner-facing precedent vignette replayed from MemoryAgent (scenario / actions / outcome). */
export interface HistoricalPrecedent {
  scenario: string;
  actionTaken: string;
  outcome: string;
  confidence: 'High' | 'Medium' | 'Low';
}

export interface QuantitativeVector {
  metric: string;
  value: number;
  unit: string;
  deltaPct?: number;
  window?: string;
  evidenceRefs?: number[];
}

export interface DomainEntity {
  type: 'product' | 'region' | 'cohort' | 'channel' | 'competitor';
  value: string;
  metadata?: Record<string, unknown>;
}

export interface BusinessImpact {
  area:
    | 'revenue'
    | 'growth'
    | 'retention'
    | 'operations'
    | 'supply-chain'
    | 'brand'
    | 'compliance';
  severity: Severity;
  rationale: string;
  evidenceRefs?: number[];
}

export interface InsightReport {
  contentId: string;
  generatedAt: string;
  businessDomain?: InsightBusinessDomain;
  qualitativeFacts: QualitativeFact[];
  quantitativeVectors: QuantitativeVector[];
  entities: DomainEntity[];
  businessImpacts: BusinessImpact[];
  causalInsights: CausalInsight[];
  historicalPrecedentsUsed?: HistoricalPrecedent[];
}

export type ActionCategory =
  | 'pricing'
  | 'marketing'
  | 'inventory'
  | 'staffing'
  | 'comms'
  | 'escalation';

export type RiskLevel = 'low' | 'medium' | 'high';

export interface ProposedAction {
  id: string;
  title: string;
  description: string;
  category: ActionCategory;
  targetEntity: { type: 'product' | 'region' | 'cohort' | 'channel'; value: string };
  metric?: string;
  expectedDeltaPct: number;
  evaluationWindowDays: number;
  playbook: string[];
  rollbackPlan: string[];
  riskScore: number;
  /** Estimated % KPI improvement if this lever succeeds (planner overlay). */
  expectedROI?: number;
  feasibilityScore?: number;
  timeToImpact?: string;
  riskLevel?: RiskLevel;
  riskDescription?: string;
  confidence?: number;
  rank?: number;
  /** Confidence in the ROI uplift estimate (0–1). */
  expectedROIConfidence?: number;
  /** Holistic execution confidence fusing feasibility, risk, and critique signals. */
  overallActionConfidence?: number;
}

/** Three ranked candidates for one surfaced impact (Action A/B/C). */
export interface RankedCandidateAction extends ProposedAction {
  expectedROI: number;
  feasibilityScore: number;
  timeToImpact: string;
  riskLevel: RiskLevel;
  riskDescription: string;
  confidence: number;
  rank: number;
}

export interface ImpactAlternativeBundle {
  impactArea: string;
  impactRationale?: string;
  candidates: RankedCandidateAction[];
  /** Keys are rank strings "2","3", … — human-readable why lower ranks lost. */
  rejectionByRank?: Record<string, string>;
}

export interface SelectionRationale {
  selectedAction: string;
  reason: string;
  tradeoffsAccepted: string[];
}

export interface ActionPlan {
  contentId: string;
  generatedAt: string;
  actions: ProposedAction[];
  alternativeBundles?: ImpactAlternativeBundle[];
  selectionRationale?: SelectionRationale;
}

/** Horizontal timeline nodes for autonomous cascade demos (e.g. FuelPriceCascade). */
export interface CascadeTimelineNode {
  id: string;
  agentId: string;
  title: string;
  summary: string;
  downstreamEffect?: string;
}

export interface ActionPlanModification {
  actionId: string;
  title?: string;
  description?: string;
  expectedDeltaPct?: number;
  expectedROI?: number;
}

export interface PatchOp {
  op: 'add' | 'replace' | 'remove' | 'increment';
  path: string;
  value?: unknown;
  previousValue?: unknown;
}

export interface OutcomeProjection {
  projectedDeltaPct: number;
  confidence: number;
  horizonDays: number;
  rationale?: string;
}

export interface PushPayload {
  title: string;
  body: string;
  deepLink: string;
}

export interface EmailPayload {
  subject: string;
  previewText: string;
  recipient: string;
  bodyHtml: string;
}

export interface NotificationDispatch {
  channel: 'push' | 'email';
  dispatchId: string;
  audience: string;
  subject?: string;
  push?: PushPayload;
  email?: EmailPayload;
}

export interface SimulatedAction {
  actionId: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  diff: PatchOp[];
  outcome: OutcomeProjection;
  notifications: NotificationDispatch[];
}

export interface SimulationResult {
  runId: string;
  completedAt: string;
  status: 'success' | 'partial' | 'degraded' | 'failed';
  actions: SimulatedAction[];
  /** Aggregate confidence across action projections. */
  projectionConfidence?: number;
  /** Heuristic 0–1 score for snapshot completeness / diff richness. */
  dataQualityScore?: number;
  /** Caveats judges should read alongside sandbox numbers. */
  assumptionsCaveats?: string[];
}

/** Last adversarial review persisted for confidence aggregation + Flutter. */
export interface CritiqueSummaryPersisted {
  approved: boolean;
  overallConfidence: number;
  /** actionId → critic confidence */
  perActionConfidence: Record<string, number>;
}

export interface TraceEvent {
  eventId: string;
  runId: string;
  phase: Phase;
  /** Stable agent identifier (lowercase, e.g. "ingestion", "planner"). */
  agentId: string;
  /** Human-readable display name for legacy UI (e.g. "Planner Agent"). */
  agentName?: string;
  /** PascalCase judge-facing label (e.g. "PlannerAgent"). */
  agent?: string;
  /** One-sentence charter for this emission. */
  goal?: string;
  /** What the agent is doing in this event. */
  agentStatus?: TraceAgentStatus;
  /** Explicit agent-to-agent handoff metadata when agentStatus === "handoff". */
  handoff?: TraceHandoff;
  /** Concrete decision prose (WHAT). */
  decision?: string;
  /** Self-reported confidence for this step (0–1). */
  confidence?: number;
  /** MCP tools correlated with this reasoning step. */
  toolsUsed?: string[];
  summary: string;
  evidence?: unknown;
  level: Severity;
  latencyMs?: number;
  occurredAt: string;
}

/** Persisted pipeline lifecycle — queued/async HTTP runs progress through the non-terminal states first. */
export type RunStatus =
  | 'queued'
  | 'running'
  | 'extracting'
  | 'planning'
  | 'awaiting_approval'
  | 'simulating'
  | 'success'
  | 'partial'
  | 'degraded'
  | 'failed'
  | 'rejected';

export interface RunRecord {
  runId: string;
  contentId: string;
  status: RunStatus;
  startedAt: string;
  completedAt?: string;
  rawText: string;
  /** Populated when status is `failed` after async execution errors. */
  pipelineError?: string;
  /** Judge-visible explanation when ingestion degraded early or skipped sources. */
  degradedReason?: string;
  /** Flutter prompts manual paste when URL fetch times out, etc. */
  ingestionFallbackPrompt?: string;
  /** Accumulated warnings (partial dashboard rows, language caveats, etc.). */
  ingestionWarnings?: string[];
  /** Notes about skipped structured fields (e.g. dashboard recovery). */
  partialDataNotes?: string[];
  /** Latest lightweight OutcomeAgent-style projection snapshot. */
  whatIfOutcome?: WhatIfOutcomeReport;
  /** Weighted fusion of insight / plan / simulation / critique confidence. */
  topLevelConfidence?: number;
  critiqueSummary?: CritiqueSummaryPersisted;
  /** When true, pipeline pauses after critic-approved plan until POST …/approve. */
  requiresApproval?: boolean;
  /** Optional preset identifier for scripted judge demos. */
  demoScenario?: 'FuelPriceCascade' | string;
  cascadeTimeline?: CascadeTimelineNode[];
  ingestion?: IngestedContent;
  insight?: InsightReport;
  plan?: ActionPlan;
  simulation?: SimulationResult;
  durationsMs: Partial<Record<Phase, number>>;
}

/** Lightweight outcome envelope from POST /runs/:runId/what-if (OutcomeAgent math only). */
export interface WhatIfOutcomeReport {
  generatedAt: string;
  projectedAvgPct: number;
  confidenceAvg: number;
  rationale?: string;
  parameterOverrides: Record<string, number>;
  agentsExecuted?: string[];
}
