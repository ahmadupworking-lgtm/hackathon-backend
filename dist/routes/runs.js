"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runsRouter = void 0;
const express_1 = require("express");
const multer_1 = __importDefault(require("multer"));
const zod_1 = require("zod");
const uuid_1 = require("uuid");
const antigravity_mcp_bridge_1 = require("../mcp/antigravity-mcp-bridge");
const trace_stream_1 = require("../services/trace-stream");
const state_store_1 = require("../services/state-store");
const ingestion_sources_1 = require("../services/ingestion-sources");
const dashboard_serializer_1 = require("../services/dashboard-serializer");
const antigravity_trace_1 = require("../services/antigravity-trace");
const what_if_outcome_1 = require("../services/what-if-outcome");
const errors_1 = require("../utils/errors");
const logger_1 = require("../utils/logger");
const schema_validator_1 = require("../services/schema-validator");
exports.runsRouter = (0, express_1.Router)();
const schedulePipeline = (runId, task) => {
    setImmediate(() => {
        void task().catch((err) => {
            const message = err instanceof Error ? err.message : String(err);
            logger_1.logger.error({ err, runId }, 'background pipeline failed');
            void failRun(runId, message);
        });
    });
};
async function failRun(runId, message) {
    try {
        await (0, state_store_1.getStateStore)().mergeDoc(`runs/${runId}`, {
            status: 'failed',
            completedAt: new Date().toISOString(),
            pipelineError: message,
        });
        await trace_stream_1.traceStream.append({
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
    }
    catch (err) {
        logger_1.logger.error({ err, runId }, 'failRun helper error');
    }
}
async function sealEarlyDegradedRun(runId, patch) {
    await (0, state_store_1.getStateStore)().mergeDoc(`runs/${runId}`, {
        status: 'degraded',
        completedAt: new Date().toISOString(),
        degradedReason: patch.degradedReason,
        ingestionFallbackPrompt: patch.ingestionFallbackPrompt,
        rawText: patch.rawTextHint ?? '',
        ingestionWarnings: [patch.degradedReason],
    });
}
function coerceBool(v) {
    if (v === true || v === 'true')
        return true;
    if (v === false || v === 'false')
        return false;
    return undefined;
}
const approveModificationSchema = zod_1.z.object({
    actionId: zod_1.z.string(),
    title: zod_1.z.string().optional(),
    description: zod_1.z.string().optional(),
    expectedDeltaPct: zod_1.z.number().optional(),
    expectedROI: zod_1.z.number().optional(),
});
const approveBodySchema = zod_1.z.object({
    approved: zod_1.z.boolean(),
    modifications: zod_1.z.array(approveModificationSchema).optional().nullable(),
});
const whatIfBodySchema = zod_1.z.object({
    overrides: zod_1.z.record(zod_1.z.string(), zod_1.z.number()),
});
function applyActionPlanModifications(plan, mods) {
    const cloned = JSON.parse(JSON.stringify(plan));
    for (const m of mods) {
        const idx = cloned.actions.findIndex((a) => a.id === m.actionId);
        if (idx < 0)
            continue;
        const cur = cloned.actions[idx];
        cloned.actions[idx] = {
            ...cur,
            ...(m.title !== undefined ? { title: m.title } : {}),
            ...(m.description !== undefined ? { description: m.description } : {}),
            ...(m.expectedDeltaPct !== undefined ? { expectedDeltaPct: m.expectedDeltaPct } : {}),
            ...(m.expectedROI !== undefined ? { expectedROI: m.expectedROI } : {}),
        };
    }
    return (0, schema_validator_1.validate)('ActionPlan', cloned);
}
async function rejectHumanGate(runId, reason) {
    await (0, state_store_1.getStateStore)().mergeDoc(`runs/${runId}`, {
        status: 'rejected',
        completedAt: new Date().toISOString(),
        pipelineError: reason,
    });
    await trace_stream_1.traceStream.append({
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
async function writeQueuedRun(runId, rawText) {
    await (0, state_store_1.getStateStore)().setDoc(`runs/${runId}`, {
        runId,
        contentId: '',
        status: 'queued',
        startedAt: new Date().toISOString(),
        rawText,
        durationsMs: {},
    });
}
function accepted(res, runId) {
    res.status(202).json({ runId, status: 'queued' });
}
// In-memory multipart parser, capped at 25 MB.
const upload = (0, multer_1.default)({
    storage: multer_1.default.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});
const textBodySchema = zod_1.z.object({
    rawText: zod_1.z.string().min(1).optional(),
    url: zod_1.z.string().url().optional(),
    dashboard: zod_1.z.unknown().optional(),
    sourceHint: zod_1.z.string().optional(),
    locale: zod_1.z.string().optional(),
    requiresApproval: zod_1.z.boolean().optional(),
    demoScenario: zod_1.z.literal('FuelPriceCascade').optional(),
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
exports.runsRouter.post('/', upload.single('pdf'), async (req, res) => {
    // Branch 1: multipart PDF upload — extraction happens in the background.
    if (req.file) {
        const pdfBuffer = req.file.buffer;
        const filename = req.file.originalname || 'upload.pdf';
        logger_1.logger.info({ filename, size: pdfBuffer.length }, 'POST /runs: PDF upload (async)');
        const runId = `run_${(0, uuid_1.v4)()}`;
        await writeQueuedRun(runId, '');
        schedulePipeline(runId, async () => {
            const pdfResult = await (0, ingestion_sources_1.extractPdfWithGrace)(pdfBuffer);
            const body = req.body;
            if (!pdfResult.ok) {
                await sealEarlyDegradedRun(runId, {
                    degradedReason: pdfResult.reason,
                    ingestionFallbackPrompt: pdfResult.fallback,
                });
                await trace_stream_1.traceStream.append({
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
            await antigravity_mcp_bridge_1.mcpBridge.enqueuePipeline(runId, {
                rawText: text,
                inputKind: 'pdf',
                sourceUri: filename,
                sourceHint: `pdf:${filename} (${pages} page${pages === 1 ? '' : 's'})`,
                requiresApproval: coerceBool(body.requiresApproval) ?? false,
                ...(body.demoScenario === 'FuelPriceCascade'
                    ? { demoScenario: 'FuelPriceCascade' }
                    : {}),
            });
        });
        accepted(res, runId);
        return;
    }
    // Branch 2–4: JSON body.
    const parsed = textBodySchema.safeParse(req.body);
    if (!parsed.success) {
        throw new errors_1.ValidationError('Invalid request body', parsed.error.flatten());
    }
    const { rawText, url, dashboard, sourceHint, locale, requiresApproval, demoScenario } = parsed.data;
    if (url) {
        const runId = `run_${(0, uuid_1.v4)()}`;
        await writeQueuedRun(runId, '');
        schedulePipeline(runId, async () => {
            try {
                const fetched = await (0, ingestion_sources_1.extractTextFromUrl)(url);
                await antigravity_mcp_bridge_1.mcpBridge.enqueuePipeline(runId, {
                    rawText: fetched.text,
                    inputKind: 'url',
                    sourceUri: fetched.finalUrl,
                    sourceHint: sourceHint ?? `url:${fetched.finalUrl}`,
                    locale,
                    requiresApproval: requiresApproval ?? false,
                    ...(demoScenario ? { demoScenario } : {}),
                });
            }
            catch (err) {
                if (err instanceof errors_1.UrlFetchTimeoutError) {
                    await sealEarlyDegradedRun(runId, {
                        degradedReason: 'URL fetch timed out after 10 seconds',
                        ingestionFallbackPrompt: 'The link took too long to respond. Paste the article or dashboard text manually and submit as plain text.',
                    });
                    await trace_stream_1.traceStream.append({
                        runId,
                        phase: 'ingest',
                        agentId: 'ingestion',
                        agent: 'IngestionAgent',
                        summary: 'IngestionAgent: URL fetch timed out — requesting fallback',
                        agentStatus: 'completed',
                        decision: 'Paste the destination content manually — automated fetch exceeded the 10s guardrail.',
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
        const flattened = (0, dashboard_serializer_1.serializeDashboardTolerant)(dashboard);
        const ingestWarnings = [...flattened.warnings];
        if (flattened.skippedFields.length > 0) {
            ingestWarnings.push(`Skipped nested dashboard branches: ${flattened.skippedFields.join(', ')}`);
        }
        const runId = `run_${(0, uuid_1.v4)()}`;
        await writeQueuedRun(runId, flattened.text);
        schedulePipeline(runId, async () => {
            await antigravity_mcp_bridge_1.mcpBridge.enqueuePipeline(runId, {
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
        const runId = `run_${(0, uuid_1.v4)()}`;
        await writeQueuedRun(runId, rawText);
        schedulePipeline(runId, async () => {
            await antigravity_mcp_bridge_1.mcpBridge.enqueuePipeline(runId, {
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
    throw new errors_1.ValidationError('Request must include exactly one of: rawText, url, dashboard, or a multipart "pdf" file.');
});
exports.runsRouter.post('/:runId/approve', async (req, res) => {
    const runId = req.params.runId;
    if (!runId)
        throw new errors_1.ValidationError('runId required');
    const parsed = approveBodySchema.safeParse(req.body);
    if (!parsed.success) {
        throw new errors_1.ValidationError('Invalid approve payload', parsed.error.flatten());
    }
    const store = (0, state_store_1.getStateStore)();
    const run = await store.getDoc(`runs/${runId}`);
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
        plan = applyActionPlanModifications(plan, parsed.data.modifications);
        await store.mergeDoc(`runs/${runId}`, { plan: plan });
    }
    schedulePipeline(runId, async () => {
        await antigravity_mcp_bridge_1.mcpBridge.continuePipelineAfterApproval(runId, plan);
    });
    res.status(202).json({ ok: true, status: 'running' });
});
exports.runsRouter.post('/:runId/reject', async (req, res) => {
    const runId = req.params.runId;
    if (!runId)
        throw new errors_1.ValidationError('runId required');
    const store = (0, state_store_1.getStateStore)();
    const run = await store.getDoc(`runs/${runId}`);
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
    const reason = typeof req.body?.reason === 'string' &&
        String(req.body.reason).trim()
        ? String(req.body.reason).trim()
        : 'Reviewer rejected via POST /runs/:runId/reject';
    await rejectHumanGate(runId, reason);
    res.json({ ok: true, status: 'rejected' });
});
exports.runsRouter.post('/:runId/what-if', async (req, res) => {
    const runId = req.params.runId;
    if (!runId)
        throw new errors_1.ValidationError('runId required');
    const parsed = whatIfBodySchema.safeParse(req.body);
    if (!parsed.success) {
        throw new errors_1.ValidationError('Invalid what-if payload', parsed.error.flatten());
    }
    const store = (0, state_store_1.getStateStore)();
    const run = await store.getDoc(`runs/${runId}`);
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
    const report = (0, what_if_outcome_1.buildWhatIfOutcomeReport)(run.plan, parsed.data.overrides);
    await store.mergeDoc(`runs/${runId}`, {
        whatIfOutcome: report,
    });
    res.json({ ok: true, outcomeReport: report });
});
exports.runsRouter.get('/', async (_req, res) => {
    const docs = await (0, state_store_1.getStateStore)().listCollection('runs');
    res.json({ runs: docs });
});
exports.runsRouter.get('/:runId', async (req, res) => {
    const { runId } = req.params;
    if (!runId)
        throw new errors_1.ValidationError('runId required');
    const run = await (0, state_store_1.getStateStore)().getDoc(`runs/${runId}`);
    if (!run) {
        res.status(404).json({ error: 'NOT_FOUND', message: `run ${runId} not found` });
        return;
    }
    res.json({ run });
});
exports.runsRouter.get('/:runId/events', async (req, res) => {
    const { runId } = req.params;
    if (!runId)
        throw new errors_1.ValidationError('runId required');
    const events = await (0, state_store_1.getStateStore)().listCollection(`runs/${runId}/events`);
    events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    res.json({ events });
});
/**
 * GET /runs/:runId/antigravity-trace
 *
 * Judge-facing dossier: reshapes persisted trace SSE events into Antigravity-style steps.
 */
exports.runsRouter.get('/:runId/antigravity-trace', async (req, res) => {
    const { runId } = req.params;
    if (!runId)
        throw new errors_1.ValidationError('runId required');
    const run = await (0, state_store_1.getStateStore)().getDoc(`runs/${runId}`);
    if (!run) {
        res.status(404).json({ error: 'NOT_FOUND', message: `run ${runId} not found` });
        return;
    }
    const events = await (0, state_store_1.getStateStore)().listCollection(`runs/${runId}/events`);
    res.json((0, antigravity_trace_1.buildAntigravityTrace)(events, run));
});
exports.runsRouter.get('/:runId/notifications', async (req, res) => {
    const { runId } = req.params;
    if (!runId)
        throw new errors_1.ValidationError('runId required');
    const notifications = await (0, state_store_1.getStateStore)().listCollection(`runs/${runId}/notifications`);
    res.json({ notifications });
});
exports.runsRouter.get('/:runId/crm-records', async (req, res) => {
    const { runId } = req.params;
    if (!runId)
        throw new errors_1.ValidationError('runId required');
    const records = await (0, state_store_1.getStateStore)().listCollection(`runs/${runId}/crm`);
    records.sort((a, b) => {
        const ta = String(a.updatedAt ?? '');
        const tb = String(b.updatedAt ?? '');
        return ta.localeCompare(tb);
    });
    res.json({ records });
});
/**
 * Server-Sent Events stream of agent trace events for a run.
 * The Flutter client opens this to render the live "Thinking Trace".
 */
exports.runsRouter.get('/:runId/stream', (req, res) => {
    const { runId } = req.params;
    if (!runId)
        throw new errors_1.ValidationError('runId required');
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const send = (event) => {
        res.write(`id: ${event.eventId}\n`);
        res.write(`event: trace\n`);
        res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    void (0, state_store_1.getStateStore)()
        .listCollection(`runs/${runId}/events`)
        .then((events) => {
        events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
        events.forEach(send);
    })
        .catch((err) => logger_1.logger.warn({ err, runId }, 'failed to replay events for stream'));
    const unsubscribe = trace_stream_1.traceStream.subscribe(runId, send);
    const keepAlive = setInterval(() => {
        res.write(`: ping ${Date.now()}\n\n`);
    }, 15_000);
    req.on('close', () => {
        clearInterval(keepAlive);
        unsubscribe();
        res.end();
    });
});
//# sourceMappingURL=runs.js.map