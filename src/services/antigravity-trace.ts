import type { InsightReport, RunRecord, TraceEvent } from '../types/domain';

export interface AntigravityToolCall {
  tool: string;
  args: Record<string, unknown>;
  result: string;
}

export interface AntigravityTraceStep {
  step: number;
  agent: string;
  goal: string;
  reasoning: string;
  decision: string;
  confidence: number;
  alternativesConsidered: string[];
  toolCalls: AntigravityToolCall[];
  handoffTo: string | null;
  durationMs: number;
}

export interface AntigravityTraceResponse {
  runId: string;
  agentTrace: AntigravityTraceStep[];
  totalAgents: number;
  totalSteps: number;
  finalOutcome: string;
}

const AGENT_ID_TO_PASCAL: Record<string, string> = {
  ingestion: 'IngestionAgent',
  insight: 'InsightAgent',
  impact: 'ImpactAgent',
  planner: 'PlannerAgent',
  critic: 'CriticAgent',
  simulator: 'SimulationAgent',
  trace: 'OutcomeAgent',
};

const PHASE_GOAL_FALLBACK: Record<string, string> = {
  ingest: 'Normalize inputs and classify content for downstream reasoning.',
  extract: 'Derive structured signals from unstructured enterprise content.',
  plan: 'Translate impacts into executable strategic actions.',
  simulate: 'Execute sandbox mutations and capture observable deltas.',
  notify: 'Simulate stakeholder notifications tied to each action.',
  finalize: 'Seal the run with audit-grade summaries.',
};

function pascalAgent(ev: TraceEvent): string {
  if (ev.agent && ev.agent.length > 0) return ev.agent;
  return AGENT_ID_TO_PASCAL[ev.agentId] ?? `${ev.agentId}Agent`;
}

function goalFallback(ev: TraceEvent): string {
  if (ev.goal && ev.goal.length > 0) return ev.goal;
  return PHASE_GOAL_FALLBACK[ev.phase] ?? 'Advance the autonomous pipeline.';
}

function reasoningFrom(ev: TraceEvent): string {
  const evi = ev.evidence;
  if (evi && typeof evi === 'object' && evi !== null && 'reasoning' in evi) {
    const r = (evi as { reasoning?: unknown }).reasoning;
    if (typeof r === 'string' && r.trim()) return r;
  }
  return ev.summary;
}

function confidenceFrom(ev: TraceEvent): number {
  if (typeof ev.confidence === 'number' && Number.isFinite(ev.confidence)) {
    return Math.min(1, Math.max(0, ev.confidence));
  }
  switch (ev.level) {
    case 'critical':
      return 0.38;
    case 'high':
      return 0.62;
    case 'warn':
      return 0.74;
    default:
      return 0.86;
  }
}

function alternativesFrom(ev: TraceEvent): string[] {
  const evi = ev.evidence;
  if (!evi || typeof evi !== 'object') return [];
  const alt = (evi as { alternativesConsidered?: unknown }).alternativesConsidered;
  if (!Array.isArray(alt)) return [];
  return alt.filter((x): x is string => typeof x === 'string');
}

function toolCallsFrom(ev: TraceEvent): AntigravityToolCall[] {
  const tools = ev.toolsUsed ?? [];
  return tools.map((tool) => ({
    tool,
    args: {},
    result: 'Recorded via MCP trace.append / bridge instrumentation.',
  }));
}

/**
 * Reshape persisted SSE trace events into a judge-friendly Antigravity-style dossier.
 */
export function buildAntigravityTrace(
  traceEvents: TraceEvent[],
  run?: RunRecord | null,
): AntigravityTraceResponse {
  const sorted = [...traceEvents].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  const runId = run?.runId ?? sorted[0]?.runId ?? '';

  const agentTrace: AntigravityTraceStep[] = sorted.map((ev, idx) => ({
    step: idx + 1,
    agent: pascalAgent(ev),
    goal: goalFallback(ev),
    reasoning: reasoningFrom(ev),
    decision: ev.decision ?? ev.summary,
    confidence: confidenceFrom(ev),
    alternativesConsidered: alternativesFrom(ev),
    toolCalls: toolCallsFrom(ev),
    handoffTo: ev.handoff?.to ?? null,
    durationMs: ev.latencyMs ?? 0,
  }));

  const agents = new Set(agentTrace.map((s) => s.agent));

  let finalOutcome: string;
  if (run?.pipelineError) {
    finalOutcome = `Run failed: ${run.pipelineError}`;
  } else if (run?.simulation && run.status) {
    const sim = run.simulation;
    finalOutcome = `Pipeline ${run.status}; simulation ${sim.status} with ${sim.actions.length} executed action(s).`;
    if (run.insight) {
      const ir = run.insight as InsightReport;
      if (ir.businessImpacts?.[0]) {
        finalOutcome += ` Primary impact: ${ir.businessImpacts[0].area} (${ir.businessImpacts[0].severity}).`;
      }
    }
  } else if (sorted.length > 0) {
    finalOutcome = sorted[sorted.length - 1]!.summary;
  } else {
    finalOutcome = 'No trace events recorded for this run yet.';
  }

  return {
    runId,
    agentTrace,
    totalAgents: agents.size,
    totalSteps: agentTrace.length,
    finalOutcome,
  };
}
