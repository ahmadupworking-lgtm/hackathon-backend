import { EventEmitter } from 'events';
import { v4 as uuid } from 'uuid';
import type { Phase, Severity, TraceAgentStatus, TraceEvent, TraceHandoff } from '../types/domain';
import { getStateStore } from './state-store';
import { validate } from './schema-validator';
import { logger } from '../utils/logger';

/**
 * TraceStream is a fan-out hub for live agent events.
 *
 * - It persists every event to Firestore (`runs/{runId}/events/{eventId}`).
 * - It emits the event on a process-local EventEmitter so Express SSE handlers
 *   can stream to mobile clients without round-tripping Firestore listeners.
 *
 * The Antigravity orchestrator interacts with this class only through the
 * MCP `trace.append` tool, never directly.
 */

export interface AppendInput {
  runId: string;
  phase: Phase;
  agentId: string;
  agentName?: string;
  /** PascalCase judge-facing label — defaults from agentId map. */
  agent?: string;
  goal?: string;
  agentStatus?: TraceAgentStatus;
  handoff?: TraceHandoff;
  decision?: string;
  confidence?: number;
  toolsUsed?: string[];
  summary: string;
  evidence?: unknown;
  level?: Severity;
  latencyMs?: number;
}

const AGENT_DISPLAY_NAMES: Record<string, string> = {
  ingestion: 'Ingestion Agent',
  memory: 'Memory Agent',
  insight: 'Insight Agent',
  impact: 'Impact Agent',
  planner: 'Planner Agent',
  critic: 'Critic Agent',
  simulator: 'Simulation Agent',
  trace: 'Outcome Agent',
  orchestrator: 'Orchestrator',
};

const AGENT_PASCAL: Record<string, string> = {
  ingestion: 'IngestionAgent',
  memory: 'MemoryAgent',
  insight: 'InsightAgent',
  impact: 'ImpactAgent',
  planner: 'PlannerAgent',
  critic: 'CriticAgent',
  simulator: 'SimulationAgent',
  trace: 'OutcomeAgent',
  orchestrator: 'Orchestrator',
};

const DEFAULT_GOALS: Record<string, string> = {
  ingestion: 'Normalize heterogeneous inputs into trusted, redacted plain text.',
  memory: 'Recall relevant historical precedents before causal synthesis.',
  insight: 'Extract qualitative facts, quantitative vectors, and entities without generic summaries.',
  impact: 'Translate extracted signals into prioritized business consequences.',
  planner: 'Propose measurable actions with explicit rollback for each impact.',
  critic: 'Stress-test the action plan for feasibility and hidden risks.',
  simulator: 'Apply sandbox mutations, notifications, and CRM side-effects safely.',
  trace: 'Finalize auditing metadata and pipeline timing.',
  orchestrator: 'Coordinate autonomous agents and enterprise-grade approval gates.',
};

class TraceStream {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(200);
  }

  async append(input: AppendInput): Promise<TraceEvent> {
    const agent = input.agent ?? AGENT_PASCAL[input.agentId] ?? `${input.agentId}Agent`;
    const agentName = input.agentName ?? AGENT_DISPLAY_NAMES[input.agentId] ?? agent.replace(/Agent$/, ' Agent');
    const goal = input.goal ?? DEFAULT_GOALS[input.agentId] ?? DEFAULT_GOALS.ingestion!;

    const event: TraceEvent = {
      eventId: uuid(),
      runId: input.runId,
      phase: input.phase,
      agentId: input.agentId,
      agentName,
      agent,
      goal,
      summary: input.summary,
      level: input.level ?? 'info',
      occurredAt: new Date().toISOString(),
    };
    if (input.agentStatus !== undefined) event.agentStatus = input.agentStatus;
    if (input.handoff !== undefined) event.handoff = input.handoff;
    if (input.decision !== undefined) event.decision = input.decision;
    if (input.confidence !== undefined) event.confidence = input.confidence;
    if (input.toolsUsed !== undefined) event.toolsUsed = input.toolsUsed;
    if (input.evidence !== undefined) event.evidence = input.evidence;
    if (input.latencyMs !== undefined) event.latencyMs = input.latencyMs;

    validate<TraceEvent>('TraceEvent', event);

    try {
      await getStateStore().appendToCollection(
        `runs/${input.runId}/events`,
        event.eventId,
        event as unknown as Record<string, unknown>,
      );
    } catch (err) {
      logger.error({ err, runId: input.runId }, 'failed to persist trace event');
    }

    this.emitter.emit('event', event);
    this.emitter.emit(`run:${input.runId}`, event);
    return event;
  }

  subscribe(runId: string, listener: (event: TraceEvent) => void): () => void {
    const channel = `run:${runId}`;
    this.emitter.on(channel, listener);
    return () => this.emitter.off(channel, listener);
  }

  subscribeAll(listener: (event: TraceEvent) => void): () => void {
    this.emitter.on('event', listener);
    return () => this.emitter.off('event', listener);
  }
}

export const traceStream = new TraceStream();
