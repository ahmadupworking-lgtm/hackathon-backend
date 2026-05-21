"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.traceStream = void 0;
const events_1 = require("events");
const uuid_1 = require("uuid");
const state_store_1 = require("./state-store");
const schema_validator_1 = require("./schema-validator");
const logger_1 = require("../utils/logger");
const AGENT_DISPLAY_NAMES = {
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
const AGENT_PASCAL = {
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
const DEFAULT_GOALS = {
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
    emitter = new events_1.EventEmitter();
    constructor() {
        this.emitter.setMaxListeners(200);
    }
    async append(input) {
        const agent = input.agent ?? AGENT_PASCAL[input.agentId] ?? `${input.agentId}Agent`;
        const agentName = input.agentName ?? AGENT_DISPLAY_NAMES[input.agentId] ?? agent.replace(/Agent$/, ' Agent');
        const goal = input.goal ?? DEFAULT_GOALS[input.agentId] ?? DEFAULT_GOALS.ingestion;
        const event = {
            eventId: (0, uuid_1.v4)(),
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
        if (input.agentStatus !== undefined)
            event.agentStatus = input.agentStatus;
        if (input.handoff !== undefined)
            event.handoff = input.handoff;
        if (input.decision !== undefined)
            event.decision = input.decision;
        if (input.confidence !== undefined)
            event.confidence = input.confidence;
        if (input.toolsUsed !== undefined)
            event.toolsUsed = input.toolsUsed;
        if (input.evidence !== undefined)
            event.evidence = input.evidence;
        if (input.latencyMs !== undefined)
            event.latencyMs = input.latencyMs;
        (0, schema_validator_1.validate)('TraceEvent', event);
        try {
            await (0, state_store_1.getStateStore)().appendToCollection(`runs/${input.runId}/events`, event.eventId, event);
        }
        catch (err) {
            logger_1.logger.error({ err, runId: input.runId }, 'failed to persist trace event');
        }
        this.emitter.emit('event', event);
        this.emitter.emit(`run:${input.runId}`, event);
        return event;
    }
    subscribe(runId, listener) {
        const channel = `run:${runId}`;
        this.emitter.on(channel, listener);
        return () => this.emitter.off(channel, listener);
    }
    subscribeAll(listener) {
        this.emitter.on('event', listener);
        return () => this.emitter.off('event', listener);
    }
}
exports.traceStream = new TraceStream();
//# sourceMappingURL=trace-stream.js.map