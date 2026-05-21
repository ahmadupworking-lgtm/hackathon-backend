import { v4 as uuid } from 'uuid';
import fs from 'fs';
import path from 'path';

import { PipelineOrchestrator } from '../agents/pipeline-orchestrator';
import { MemoryAgent } from '../agents/memory-agent';
import { invokeMockApiPayload, persistCrmLedgerRecord } from '../agents/simulation-agent';
import { localDetectLanguage } from '../agents/local-reasoning';
import type { RunInput } from '../agents/pipeline-types';
export type { CritiqueReport, RunInput } from '../agents/pipeline-types';
import { getStateStore } from '../services/state-store';
import { persistRunConfidenceFields } from '../services/run-confidence';
import { traceStream, type AppendInput } from '../services/trace-stream';
import { notifier } from '../services/notifier';
import { logger } from '../utils/logger';
import {
  PipelineError,
  PipelinePausedForApproval,
  ToolExecutionError,
  ValidationError,
} from '../utils/errors';

import type {
  ActionPlan,
  PatchOp,
  Phase,
  ProposedAction,
  RunRecord,
  TraceAgentStatus,
  TraceEvent,
  TraceHandoff,
} from '../types/domain';

export { MAX_CRITIC_REVISION_CYCLES } from '../agents/pipeline-types';

/**
 * AntigravityMcpBridge — MCP catalog + pipeline entrypoints.
 * Execution is delegated to explicit agent classes via `PipelineOrchestrator`.
 */

export interface ToolDescriptor {
  name: string;
  description: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
}

export class AntigravityMcpBridge {
  private readonly toolCatalog: ToolDescriptor[];

  constructor() {
    const catalogPath = path.resolve(
      __dirname,
      '../../../.agents/tools/mcp-tools.json',
    );
    const raw = fs.readFileSync(catalogPath, 'utf-8');
    const parsed = JSON.parse(raw) as { tools: ToolDescriptor[] };
    this.toolCatalog = parsed.tools;
    logger.info({ count: this.toolCatalog.length }, 'mcp bridge: tool catalog loaded');
  }

  listTools(): ToolDescriptor[] {
    return this.toolCatalog;
  }

  async runPipeline(input: RunInput): Promise<{ runId: string; result: RunRecord }> {
    if (!input?.rawText || input.rawText.trim().length === 0) {
      throw new ValidationError('rawText must be a non-empty string');
    }

    const runId = `run_${uuid()}`;
    const startedAt = new Date().toISOString();
    const store = getStateStore();

    await store.setDoc(`runs/${runId}`, {
      runId,
      contentId: '',
      status: 'queued',
      startedAt,
      rawText: input.rawText,
      durationsMs: {},
    } as unknown as Record<string, unknown>);

    await this.executePipelineCore(runId, input, { throwOnError: true });

    const result = await store.getDoc<RunRecord>(`runs/${runId}`);
    if (!result) {
      throw new PipelineError('finalize', 'Run record missing after pipeline execution');
    }
    return { runId, result };
  }

  async enqueuePipeline(runId: string, input: RunInput): Promise<void> {
    if (!input?.rawText || input.rawText.trim().length === 0) {
      throw new ValidationError('rawText must be a non-empty string');
    }
    await getStateStore().mergeDoc(`runs/${runId}`, {
      rawText: input.rawText,
      requiresApproval: input.requiresApproval ?? false,
      ...(input.demoScenario ? { demoScenario: input.demoScenario } : {}),
      ...(input.ingestionWarnings?.length
        ? { ingestionWarnings: input.ingestionWarnings }
        : {}),
    });
    await this.executePipelineCore(runId, input, { throwOnError: false });
  }

  /**
   * Resumes simulation after POST /runs/:runId/approve (human gate).
   */
  async continuePipelineAfterApproval(runId: string, plan?: ActionPlan): Promise<void> {
    const store = getStateStore();
    const run = await store.getDoc<RunRecord>(`runs/${runId}`);
    if (!run) {
      throw new ValidationError(`run ${runId} not found`);
    }
    if (run.status !== 'awaiting_approval') {
      throw new ValidationError(`run ${runId} is not awaiting approval (status=${run.status})`);
    }
    const workingPlan = plan ?? run.plan;
    if (!workingPlan) {
      throw new ValidationError(`run ${runId} has no ActionPlan`);
    }

    const durationsMs: Partial<Record<Phase, number>> = {
      ...(run.durationsMs as Partial<Record<Phase, number>> | undefined),
    };

    const orchestrator = new PipelineOrchestrator((evt) => this.traceEvt(evt));
    const { simulation } = await orchestrator.executeSimulationTail(runId, workingPlan, durationsMs);

    if (run.ingestion && run.insight) {
      try {
        const memoryAgent = new MemoryAgent((evt) => this.traceEvt(evt));
        await memoryAgent.persistCompletedRun({
          runId,
          rawText: run.rawText,
          insight: run.insight,
          plan: workingPlan,
          simulation,
        });
      } catch (err) {
        logger.warn({ err, runId }, 'continuePipelineAfterApproval: memory persist failed');
      }
    }

    const finalStatus: RunRecord['status'] =
      simulation.status === 'success'
        ? 'success'
        : simulation.status === 'partial'
          ? 'partial'
          : simulation.status === 'degraded'
            ? 'degraded'
            : 'failed';

    const completedAt = new Date().toISOString();

    await store.mergeDoc(`runs/${runId}`, {
      status: finalStatus,
      completedAt,
      durationsMs: durationsMs as unknown as Record<string, unknown>,
      plan: workingPlan as unknown as Record<string, unknown>,
    });

    await persistRunConfidenceFields(runId);

    await this.traceEvt({
      runId,
      phase: 'finalize',
      agentId: 'trace',
      summary: `OutcomeAgent sealed pipeline with status=${finalStatus}.`,
      agentStatus: 'completed',
      decision: `Terminal status ${finalStatus}; resumed after human approval.`,
      confidence: finalStatus === 'success' ? 0.93 : 0.71,
      toolsUsed: ['trace.append'],
      evidence: { durationsMs },
      level: finalStatus === 'success' ? 'info' : 'warn',
    });
  }

  private async executePipelineCore(
    runId: string,
    input: RunInput,
    opts: { throwOnError: boolean },
  ): Promise<void> {
    const store = getStateStore();
    const durationsMs: Partial<Record<Phase, number>> = {};

    try {
      await store.mergeDoc(`runs/${runId}`, { status: 'running' });

      const orchestrator = new PipelineOrchestrator((evt) => this.traceEvt(evt));
      const { simulation } = await orchestrator.execute(runId, input, durationsMs);

      const finalStatus: RunRecord['status'] =
        simulation.status === 'success'
          ? 'success'
          : simulation.status === 'partial'
            ? 'partial'
            : simulation.status === 'degraded'
              ? 'degraded'
              : 'failed';

      const completedAt = new Date().toISOString();

      await store.mergeDoc(`runs/${runId}`, {
        status: finalStatus,
        completedAt,
        durationsMs: durationsMs as unknown as Record<string, unknown>,
      });

      await persistRunConfidenceFields(runId);

      await this.traceEvt({
        runId,
        phase: 'finalize',
        agentId: 'trace',
        summary: `OutcomeAgent sealed pipeline with status=${finalStatus}.`,
        agentStatus: 'completed',
        decision: `Terminal status ${finalStatus}; durations captured per phase.`,
        confidence: finalStatus === 'success' ? 0.93 : 0.71,
        toolsUsed: ['trace.append'],
        evidence: { durationsMs },
        level: finalStatus === 'success' ? 'info' : 'warn',
      });
    } catch (err) {
      if (err instanceof PipelinePausedForApproval) {
        logger.info({ runId: err.runId }, 'pipeline paused for human approval');
        await store.mergeDoc(`runs/${runId}`, {
          durationsMs: durationsMs as unknown as Record<string, unknown>,
        });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ err, runId }, 'pipeline failed');
      const completedAt = new Date().toISOString();
      await store.mergeDoc(`runs/${runId}`, {
        status: 'failed',
        completedAt,
        durationsMs: durationsMs as unknown as Record<string, unknown>,
        pipelineError: message,
      });
      await persistRunConfidenceFields(runId);
      await this.traceEvt({
        runId,
        phase: 'finalize',
        agentId: 'trace',
        summary: `OutcomeAgent recorded fatal pipeline abort: ${message}`,
        agentStatus: 'failed',
        decision: message,
        confidence: 0.22,
        toolsUsed: ['trace.append'],
        evidence: { error: message },
        level: 'critical',
      });
      if (opts.throwOnError) {
        throw err instanceof PipelineError ? err : new PipelineError('finalize', message);
      }
    }
  }

  private traceEvt(input: AppendInput): Promise<TraceEvent> {
    return traceStream.append(input);
  }

  async invokeTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
    switch (toolName) {
      case 'lang.detect':
        return localDetectLanguage(String(args.text ?? ''));
      case 'trace.append': {
        const AGENT_STATUSES: TraceAgentStatus[] = [
          'started',
          'thinking',
          'decided',
          'completed',
          'failed',
          'handoff',
          'awaiting_approval',
        ];
        const agentStatus =
          typeof args.agentStatus === 'string' && AGENT_STATUSES.includes(args.agentStatus as TraceAgentStatus)
            ? (args.agentStatus as TraceAgentStatus)
            : undefined;

        let handoff: TraceHandoff | undefined;
        const ho = args.handoff;
        if (
          ho &&
          typeof ho === 'object' &&
          typeof (ho as TraceHandoff).from === 'string' &&
          typeof (ho as TraceHandoff).to === 'string' &&
          typeof (ho as TraceHandoff).context === 'string'
        ) {
          handoff = {
            from: (ho as TraceHandoff).from,
            to: (ho as TraceHandoff).to,
            context: (ho as TraceHandoff).context,
          };
        }

        let toolsUsed: string[] | undefined;
        if (Array.isArray(args.toolsUsed)) {
          toolsUsed = args.toolsUsed.filter((t): t is string => typeof t === 'string');
          if (toolsUsed.length === 0) toolsUsed = undefined;
        }

        const appendPayload: AppendInput = {
          runId: String(args.runId),
          phase: args.phase as Phase,
          agentId: String(args.agentId),
          summary: String(args.summary),
          evidence: args.evidence,
          level: args.level as AppendInput['level'],
          latencyMs: typeof args.latencyMs === 'number' ? args.latencyMs : undefined,
        };
        if (typeof args.agent === 'string' && args.agent.trim()) appendPayload.agent = args.agent.trim();
        if (typeof args.goal === 'string' && args.goal.trim()) appendPayload.goal = args.goal.trim();
        if (agentStatus !== undefined) appendPayload.agentStatus = agentStatus;
        if (handoff !== undefined) appendPayload.handoff = handoff;
        if (typeof args.decision === 'string' && args.decision.trim())
          appendPayload.decision = args.decision.trim();
        if (typeof args.confidence === 'number' && Number.isFinite(args.confidence))
          appendPayload.confidence = args.confidence;
        if (toolsUsed !== undefined) appendPayload.toolsUsed = toolsUsed;

        return traceStream.append(appendPayload);
      }
      case 'firestore.commit': {
        const docPath = String(args.docPath);
        const patch = (args.patch ?? []) as PatchOp[];
        const result = await getStateStore().applyPatch(docPath, patch);
        return { ok: true, version: result.version, before: result.before, after: result.after };
      }
      case 'mockApi.invoke': {
        const action: ProposedAction = {
          id: `inline_${uuid()}`,
          title: String(args.operation),
          description: '',
          category:
            (args.service as ProposedAction['category']) ??
            'comms',
          targetEntity: { type: 'channel', value: String(args.service ?? 'inline') },
          expectedDeltaPct: 0,
          evaluationWindowDays: 1,
          playbook: ['inline'],
          rollbackPlan: ['pause-spend', 'revert-discount'],
          riskScore: 0.1,
        };
        return invokeMockApiPayload(
          action,
          typeof args.runId === 'string' && args.runId.trim()
            ? args.runId.trim()
            : `mcp_${uuid()}`,
        );
      }
      case 'notifier.push':
        return notifier.pushRaw({
          runId: args.runId ? String(args.runId) : undefined,
          audience: String(args.audience),
          title: String(args.title),
          body: String(args.body),
          deepLink: args.deepLink ? String(args.deepLink) : undefined,
          data: (args.data as Record<string, unknown>) ?? undefined,
        });
      case 'notifier.email':
        return notifier.emailRaw({
          runId: args.runId ? String(args.runId) : undefined,
          to: String(args.to),
          subject: String(args.subject),
          html: String(args.html),
          previewText: args.previewText ? String(args.previewText) : undefined,
        });
      case 'crm.update': {
        const fields = (args.fields as Record<string, unknown>) ?? {};
        return persistCrmLedgerRecord({
          runId: String(args.runId ?? 'inline'),
          entityType: String(args.entityType),
          entityValue: String(args.entityValue),
          sheetName: String(args.sheetName),
          fields,
        });
      }
      case 'catalog.lookup': {
        const entityType = String(args.entityType ?? 'region');
        const query = String(args.query ?? '').trim() || 'unknown';
        const slug = query.replace(/\s+/g, '_').slice(0, 48);
        return {
          matches: [
            {
              id: `${entityType}:${slug}`,
              name: query,
              metadata: { stub: true, entityType },
            },
          ],
        };
      }
      case 'region.benchmarks': {
        const regionSlug = String(args.regionSlug ?? 'unknown').trim() || 'unknown';
        return {
          regionSlug,
          metrics: {
            orders_avg_30d: 420,
            aov_usd: 58,
            churn_pct: 3.2,
          },
        };
      }
      case 'calendar.windows': {
        const regionSlug = String(args.regionSlug ?? 'global');
        const durationDays =
          typeof args.durationDays === 'number' ? Math.min(90, Math.max(1, args.durationDays)) : 7;
        const now = Date.now();
        const spanMs = durationDays * 86_400_000;
        return {
          regionSlug,
          windows: [
            {
              startsAt: new Date(now + 86_400_000).toISOString(),
              endsAt: new Date(now + 86_400_000 + spanMs).toISOString(),
              score: 0.92,
            },
            {
              startsAt: new Date(now + 7 * 86_400_000).toISOString(),
              endsAt: new Date(now + 7 * 86_400_000 + spanMs).toISOString(),
              score: 0.78,
            },
          ],
        };
      }
      default:
        throw new ToolExecutionError(toolName, 'unknown tool');
    }
  }
}

export const mcpBridge = new AntigravityMcpBridge();
