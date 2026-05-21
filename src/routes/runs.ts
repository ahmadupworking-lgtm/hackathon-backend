import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { v4 as uuid } from 'uuid';

import { mcpBridge } from '../mcp/antigravity-mcp-bridge';
import { traceStream } from '../services/trace-stream';
import { getStateStore } from '../services/state-store';
import {
  extractPdfWithGrace,
  extractTextFromUrl,
} from '../services/ingestion-sources';
import { serializeDashboardTolerant } from '../services/dashboard-serializer';
import { buildAntigravityTrace } from '../services/antigravity-trace';
import { buildWhatIfOutcomeReport } from '../services/what-if-outcome';
import { UrlFetchTimeoutError, ValidationError } from '../utils/errors';
import { logger } from '../utils/logger';
import type { ActionPlan, ActionPlanModification, RunRecord, TraceEvent } from '../types/domain';
import { validate } from '../services/schema-validator';

export const runsRouter = Router();

const schedulePipeline = (runId: string, task: () => Promise<void>): void => {
  setImmediate(() => {
    void task().catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      logger.error({ err, runId }, 'background pipeline failed');
      void failRun(runId, message);
    });
  });
};

async function failRun(runId: string, message: string): Promise<void> {
  try {
    await getStateStore().mergeDoc(`runs/${runId}`, {
      status: 'failed',
      completedAt: new Date().toISOString(),
      pipelineError: message,
    });
    await traceStream.append({
      runId,
      phase: 'finalize',
      agentId: 'trace',
      summary: `OutcomeAgent halted pipeline after fatal error: ${message}`,
      agentStatus: 'failed',
      decision: message,
      confidence: 0.18,
      toolsUsed: ['trace.append'],
      level: 'critical',
      evidence: { error: message },
    });
  } catch (err) {
    logger.error({ err, runId }, 'failRun helper error');
  }
}

async function sealEarlyDegradedRun(
  runId: string,
  patch: {
    degradedReason: string;
    ingestionFallbackPrompt: string;
    rawTextHint?: string;
  },
): Promise<void> {
  await getStateStore().mergeDoc(`runs/${runId}`, {
    status: 'degraded',
    completedAt: new Date().toISOString(),
    degradedReason: patch.degradedReason,
    ingestionFallbackPrompt: patch.ingestionFallbackPrompt,
    rawText: patch.rawTextHint ?? '',
    ingestionWarnings: [patch.degradedReason],
  });
}

function coerceBool(v: unknown): boolean | undefined {
  if (v === true || v === 'true') return true;
  if (v === false || v === 'false') return false;
  return undefined;
}

const approveModificationSchema = z.object({
  actionId: z.string(),
  title: z.string().optional(),
  description: z.string().optional(),
  expectedDeltaPct: z.number().optional(),
  expectedROI: z.number().optional(),
});

const approveBodySchema = z.object({
  approved: z.boolean(),
  modifications: z.array(approveModificationSchema).optional().nullable(),
});

const whatIfBodySchema = z.object({
  overrides: z.record(z.string(), z.number()),
});

function applyActionPlanModifications(plan: ActionPlan, mods: ActionPlanModification[]): ActionPlan {
  const cloned = JSON.parse(JSON.stringify(plan)) as ActionPlan;
  for (const m of mods) {
    const idx = cloned.actions.findIndex((a) => a.id === m.actionId);
    if (idx < 0) continue;
    const cur = cloned.actions[idx]!;
    cloned.actions[idx] = {
      ...cur,
      ...(m.title !== undefined ? { title: m.title } : {}),
      ...(m.description !== undefined ? { description: m.description } : {}),
      ...(m.expectedDeltaPct !== undefined ? { expectedDeltaPct: m.expectedDeltaPct } : {}),
      ...(m.expectedROI !== undefined ? { expectedROI: m.expectedROI } : {}),
    };
  }
  return validate<ActionPlan>('ActionPlan', cloned);
}

async function rejectHumanGate(runId: string, reason: string): Promise<void> {
  await getStateStore().mergeDoc(`runs/${runId}`, {
    status: 'rejected',
    completedAt: new Date().toISOString(),
    pipelineError: reason,
  });
  await traceStream.append({
    runId,
    phase: 'finalize',
    agentId: 'trace',
    summary: `Human reviewer rejected action plan: ${reason}`,
    agentStatus: 'completed',
    decision: reason,
    confidence: 0.52,
    toolsUsed: ['trace.append'],
    level: 'warn',
  });
}

async function writeQueuedRun(runId: string, rawText: string): Promise<void> {
  await getStateStore().setDoc(`runs/${runId}`, {
    runId,
    contentId: '',
    status: 'queued',
    startedAt: new Date().toISOString(),
    rawText,
    durationsMs: {},
  });
}

function accepted(res: Response, runId: string): void {
  res.status(202).json({ runId, status: 'queued' });
}

// In-memory multipart parser, capped at 25 MB.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

const textBodySchema = z.object({
  rawText: z.string().min(1).optional(),
  url: z.string().url().optional(),
  dashboard: z.unknown().optional(),
  sourceHint: z.string().optional(),
  locale: z.string().optional(),
  requiresApproval: z.boolean().optional(),
  demoScenario: z.literal('FuelPriceCascade').optional(),
});

/**
 * POST /runs
 *
 * Accepts THREE shapes (selected by Content-Type and body):
 *   1. JSON  { rawText: "..." }                 → text
 *   2. JSON  { url: "https://..." }             → URL fetch + html-to-text
 *   3. JSON  { dashboard: { ... } }             → dashboard JSON serializer
 *   4. multipart/form-data with field "pdf"     → pdf-parse
 *
 * In every case we end up calling mcpBridge.runPipeline(...) with a normalized
 * rawText + the appropriate inputKind.
 */
runsRouter.post(
  '/',
  upload.single('pdf'),
  async (req: Request, res: Response) => {
    // Branch 1: multipart PDF upload — extraction happens in the background.
    if (req.file) {
      const pdfBuffer = req.file.buffer;
      const filename = req.file.originalname || 'upload.pdf';
      logger.info(
        { filename, size: pdfBuffer.length },
        'POST /runs: PDF upload (async)',
      );
      const runId = `run_${uuid()}`;
      await writeQueuedRun(runId, '');
      schedulePipeline(runId, async () => {
        const pdfResult = await extractPdfWithGrace(pdfBuffer);
        const body = req.body as Record<string, unknown>;
        if (!pdfResult.ok) {
          await sealEarlyDegradedRun(runId, {
            degradedReason: pdfResult.reason,
            ingestionFallbackPrompt: pdfResult.fallback,
          });
          await traceStream.append({
            runId,
            phase: 'ingest',
            agentId: 'ingestion',
            agent: 'IngestionAgent',
            summary: `PDF ingestion degraded — ${pdfResult.reason}`,
            agentStatus: 'completed',
            decision: pdfResult.fallback,
            level: 'warn',
            toolsUsed: ['pdf-parse'],
            evidence: {
              status: 'degraded',
              reason: pdfResult.reason,
              fallback: pdfResult.fallback,
            },
          });
          return;
        }
        const { text, pages } = pdfResult;
        await mcpBridge.enqueuePipeline(runId, {
          rawText: text,
          inputKind: 'pdf',
          sourceUri: filename,
          sourceHint: `pdf:${filename} (${pages} page${pages === 1 ? '' : 's'})`,
          requiresApproval: coerceBool(body.requiresApproval) ?? false,
          ...(body.demoScenario === 'FuelPriceCascade'
            ? { demoScenario: 'FuelPriceCascade' as const }
            : {}),
        });
      });
      accepted(res, runId);
      return;
    }

    // Branch 2–4: JSON body.
    const parsed = textBodySchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationError('Invalid request body', parsed.error.flatten());
    }
    const { rawText, url, dashboard, sourceHint, locale, requiresApproval, demoScenario } =
      parsed.data;

    if (url) {
      const runId = `run_${uuid()}`;
      await writeQueuedRun(runId, '');
      schedulePipeline(runId, async () => {
        try {
          const fetched = await extractTextFromUrl(url);
          await mcpBridge.enqueuePipeline(runId, {
            rawText: fetched.text,
            inputKind: 'url',
            sourceUri: fetched.finalUrl,
            sourceHint: sourceHint ?? `url:${fetched.finalUrl}`,
            locale,
            requiresApproval: requiresApproval ?? false,
            ...(demoScenario ? { demoScenario } : {}),
          });
        } catch (err) {
          if (err instanceof UrlFetchTimeoutError) {
            await sealEarlyDegradedRun(runId, {
              degradedReason: 'URL fetch timed out after 10 seconds',
              ingestionFallbackPrompt:
                'The link took too long to respond. Paste the article or dashboard text manually and submit as plain text.',
            });
            await traceStream.append({
              runId,
              phase: 'ingest',
              agentId: 'ingestion',
              agent: 'IngestionAgent',
              summary: 'IngestionAgent: URL fetch timed out — requesting fallback',
              agentStatus: 'completed',
              decision:
                'Paste the destination content manually — automated fetch exceeded the 10s guardrail.',
              level: 'warn',
              toolsUsed: ['url-fetch'],
              evidence: { url, status: 'degraded' },
            });
            return;
          }
          throw err;
        }
      });
      accepted(res, runId);
      return;
    }

    if (dashboard !== undefined) {
      const flattened = serializeDashboardTolerant(dashboard);
      const ingestWarnings = [...flattened.warnings];
      if (flattened.skippedFields.length > 0) {
        ingestWarnings.push(
          `Skipped nested dashboard branches: ${flattened.skippedFields.join(', ')}`,
        );
      }
      const runId = `run_${uuid()}`;
      await writeQueuedRun(runId, flattened.text);
      schedulePipeline(runId, async () => {
        await mcpBridge.enqueuePipeline(runId, {
          rawText: flattened.text,
          inputKind: 'dashboard',
          sourceUri: flattened.label,
          sourceHint: sourceHint ?? `dashboard:${flattened.label}`,
          locale,
          requiresApproval: requiresApproval ?? false,
          ...(demoScenario ? { demoScenario } : {}),
          ingestionWarnings: ingestWarnings,
        });
      });
      accepted(res, runId);
      return;
    }

    if (rawText) {
      const runId = `run_${uuid()}`;
      await writeQueuedRun(runId, rawText);
      schedulePipeline(runId, async () => {
        await mcpBridge.enqueuePipeline(runId, {
          rawText,
          inputKind: 'text',
          sourceHint,
          locale,
          requiresApproval: requiresApproval ?? false,
          ...(demoScenario ? { demoScenario } : {}),
        });
      });
      accepted(res, runId);
      return;
    }

    throw new ValidationError(
      'Request must include exactly one of: rawText, url, dashboard, or a multipart "pdf" file.',
    );
  },
);

runsRouter.post('/:runId/approve', async (req: Request, res: Response) => {
  const runId = req.params.runId;
  if (!runId) throw new ValidationError('runId required');
  const parsed = approveBodySchema.safeParse(req.body);
  if (!parsed.success) {
    throw new ValidationError('Invalid approve payload', parsed.error.flatten());
  }

  const store = getStateStore();
  const run = await store.getDoc<RunRecord>(`runs/${runId}`);
  if (!run) {
    res.status(404).json({ error: 'NOT_FOUND', message: `run ${runId} not found` });
    return;
  }
  if (run.status !== 'awaiting_approval') {
    res.status(400).json({
      error: 'INVALID_STATE',
      message: `Run status is ${run.status}; expected awaiting_approval`,
    });
    return;
  }

  if (!parsed.data.approved) {
    await rejectHumanGate(runId, 'Reviewer declined approval via POST /approve');
    res.json({ ok: true, status: 'rejected' });
    return;
  }

  let plan = run.plan;
  if (!plan) {
    res.status(400).json({ error: 'NO_PLAN', message: 'Run has no persisted ActionPlan' });
    return;
  }

  if (parsed.data.modifications?.length) {
    plan = applyActionPlanModifications(plan, parsed.data.modifications as ActionPlanModification[]);
    await store.mergeDoc(`runs/${runId}`, { plan: plan as unknown as Record<string, unknown> });
  }

  schedulePipeline(runId, async () => {
    await mcpBridge.continuePipelineAfterApproval(runId, plan);
  });

  res.status(202).json({ ok: true, status: 'running' });
});

runsRouter.post('/:runId/reject', async (req: Request, res: Response) => {
  const runId = req.params.runId;
  if (!runId) throw new ValidationError('runId required');

  const store = getStateStore();
  const run = await store.getDoc<RunRecord>(`runs/${runId}`);
  if (!run) {
    res.status(404).json({ error: 'NOT_FOUND', message: `run ${runId} not found` });
    return;
  }
  if (run.status !== 'awaiting_approval') {
    res.status(400).json({
      error: 'INVALID_STATE',
      message: `Run status is ${run.status}; expected awaiting_approval`,
    });
    return;
  }

  const reason =
    typeof (req.body as { reason?: unknown })?.reason === 'string' &&
    String((req.body as { reason?: string }).reason).trim()
      ? String((req.body as { reason: string }).reason).trim()
      : 'Reviewer rejected via POST /runs/:runId/reject';

  await rejectHumanGate(runId, reason);
  res.json({ ok: true, status: 'rejected' });
});

runsRouter.post('/:runId/what-if', async (req: Request, res: Response) => {
  const runId = req.params.runId;
  if (!runId) throw new ValidationError('runId required');

  const parsed = whatIfBodySchema.safeParse(req.body);
  if (!parsed.success) {
    throw new ValidationError('Invalid what-if payload', parsed.error.flatten());
  }

  const store = getStateStore();
  const run = await store.getDoc<RunRecord>(`runs/${runId}`);
  if (!run) {
    res.status(404).json({ error: 'NOT_FOUND', message: `run ${runId} not found` });
    return;
  }
  if (!run.plan) {
    res.status(400).json({
      error: 'NO_PLAN',
      message: 'Run has no persisted ActionPlan yet — wait for the planner phase to finish.',
    });
    return;
  }

  const report = buildWhatIfOutcomeReport(run.plan, parsed.data.overrides);
  await store.mergeDoc(`runs/${runId}`, {
    whatIfOutcome: report as unknown as Record<string, unknown>,
  });

  res.json({ ok: true, outcomeReport: report });
});

runsRouter.get('/', async (_req, res) => {
  const docs = await getStateStore().listCollection<Record<string, unknown>>('runs');
  res.json({ runs: docs });
});

runsRouter.get('/:runId', async (req, res) => {
  const { runId } = req.params;
  if (!runId) throw new ValidationError('runId required');
  const run = await getStateStore().getDoc<Record<string, unknown>>(`runs/${runId}`);
  if (!run) {
    res.status(404).json({ error: 'NOT_FOUND', message: `run ${runId} not found` });
    return;
  }
  res.json({ run });
});

runsRouter.get('/:runId/events', async (req, res) => {
  const { runId } = req.params;
  if (!runId) throw new ValidationError('runId required');
  const events = await getStateStore().listCollection<TraceEvent>(`runs/${runId}/events`);
  events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  res.json({ events });
});

/**
 * GET /runs/:runId/antigravity-trace
 *
 * Judge-facing dossier: reshapes persisted trace SSE events into Antigravity-style steps.
 */
runsRouter.get('/:runId/antigravity-trace', async (req, res) => {
  const { runId } = req.params;
  if (!runId) throw new ValidationError('runId required');
  const run = await getStateStore().getDoc<RunRecord>(`runs/${runId}`);
  if (!run) {
    res.status(404).json({ error: 'NOT_FOUND', message: `run ${runId} not found` });
    return;
  }
  const events = await getStateStore().listCollection<TraceEvent>(`runs/${runId}/events`);
  res.json(buildAntigravityTrace(events, run));
});

runsRouter.get('/:runId/notifications', async (req, res) => {
  const { runId } = req.params;
  if (!runId) throw new ValidationError('runId required');
  const notifications = await getStateStore().listCollection<Record<string, unknown>>(
    `runs/${runId}/notifications`,
  );
  res.json({ notifications });
});

runsRouter.get('/:runId/crm-records', async (req, res) => {
  const { runId } = req.params;
  if (!runId) throw new ValidationError('runId required');
  const records = await getStateStore().listCollection<Record<string, unknown>>(
    `runs/${runId}/crm`,
  );
  records.sort((a, b) => {
    const ta = String((a as { updatedAt?: string }).updatedAt ?? '');
    const tb = String((b as { updatedAt?: string }).updatedAt ?? '');
    return ta.localeCompare(tb);
  });
  res.json({ records });
});

/**
 * Server-Sent Events stream of agent trace events for a run.
 * The Flutter client opens this to render the live "Thinking Trace".
 */
runsRouter.get('/:runId/stream', (req, res) => {
  const { runId } = req.params;
  if (!runId) throw new ValidationError('runId required');

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const send = (event: TraceEvent): void => {
    res.write(`id: ${event.eventId}\n`);
    res.write(`event: trace\n`);
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  void getStateStore()
    .listCollection<TraceEvent>(`runs/${runId}/events`)
    .then((events) => {
      events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
      events.forEach(send);
    })
    .catch((err) => logger.warn({ err, runId }, 'failed to replay events for stream'));

  const unsubscribe = traceStream.subscribe(runId, send);

  const keepAlive = setInterval(() => {
    res.write(`: ping ${Date.now()}\n\n`);
  }, 15_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
    res.end();
  });
});
