"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IngestionAgent = void 0;
const uuid_1 = require("uuid");
const schema_validator_1 = require("../services/schema-validator");
const local_reasoning_1 = require("./local-reasoning");
/**
 * Normalizes enterprise content, applies language + classification heuristics,
 * redacts sensitive material, and emits judge-facing trace lines.
 */
class IngestionAgent {
    output;
    async run(ctx, emitTrace) {
        const { runId, input } = ctx;
        const tStart = Date.now();
        await emitTrace({
            runId,
            phase: 'ingest',
            agentId: 'ingestion',
            summary: 'Beginning ingestion — deterministic normalization + guardrails.',
            agentStatus: 'started',
            toolsUsed: ['lang.detect'],
        });
        const { language, confidence } = (0, local_reasoning_1.localDetectLanguage)(input.rawText);
        await emitTrace({
            runId,
            phase: 'ingest',
            agentId: 'ingestion',
            summary: `Language detector settled on ${language} (confidence=${confidence.toFixed(2)}).`,
            agentStatus: 'thinking',
            decision: `Continue reasoning using ${language} locale hints.`,
            confidence,
            toolsUsed: ['lang.detect'],
            evidence: { language, confidence },
        });
        if (language === 'ur' ||
            language === 'mul' ||
            /[\u0600-\u06FF\u0750-\u077F]/.test(input.rawText.slice(0, 600))) {
            await emitTrace({
                runId,
                phase: 'ingest',
                agentId: 'ingestion',
                agent: 'IngestionAgent',
                summary: 'IngestionAgent: Urdu/Roman Urdu detected — limited support, transliterating key terms',
                agentStatus: 'thinking',
                decision: 'Continue extraction focusing on numerics, currency spans, and named entities without full translation.',
                confidence: 0.61,
                toolsUsed: ['lang.detect'],
                level: 'warn',
                evidence: { heuristic: 'arabic-script-density', language },
            });
        }
        const { rawText, redactions } = (0, local_reasoning_1.localRedact)(input.rawText);
        if (redactions.length > 0) {
            await emitTrace({
                runId,
                phase: 'ingest',
                agentId: 'ingestion',
                summary: `Masked ${redactions.length} secret-like substring(s) prior to model exposure.`,
                agentStatus: 'thinking',
                level: 'warn',
                toolsUsed: ['trace.append'],
                evidence: { redactionsCount: redactions.length },
            });
        }
        const sourceType = (0, local_reasoning_1.localClassify)(rawText);
        await emitTrace({
            runId,
            phase: 'ingest',
            agentId: 'ingestion',
            summary: `Heuristic classifier labeled corpus as "${sourceType}".`,
            agentStatus: 'decided',
            decision: `Downstream agents should bias prompts toward ${sourceType} playbooks.`,
            confidence: 0.74,
            toolsUsed: ['trace.append'],
            evidence: { sourceType },
        });
        const ingested = {
            id: (0, uuid_1.v4)(),
            rawText,
            language,
            sourceType,
            inputKind: input.inputKind ?? 'text',
            sourceHint: input.sourceHint,
            sourceUri: input.sourceUri,
            locale: input.locale,
            ingestedAt: new Date().toISOString(),
            redactions,
        };
        (0, schema_validator_1.validate)('IngestedContent', ingested);
        await emitTrace({
            runId,
            phase: 'ingest',
            agentId: 'ingestion',
            summary: `Ingestion sealed — ${ingested.inputKind} payload promoted to InsightAgent.`,
            agentStatus: 'completed',
            decision: `Persisted content ${ingested.id} with ${sourceType} semantics.`,
            confidence: 0.88,
            toolsUsed: ['trace.append'],
            evidence: {
                contentId: ingested.id,
                sourceType,
                inputKind: ingested.inputKind,
                sourceUri: ingested.sourceUri,
            },
            latencyMs: Date.now() - tStart,
        });
        await emitTrace({
            runId,
            phase: 'ingest',
            agentId: 'ingestion',
            summary: 'Handing normalized IngestedContent to InsightAgent.',
            agentStatus: 'handoff',
            confidence,
            handoff: {
                from: 'IngestionAgent',
                to: 'InsightAgent',
                context: `Trusted text ready (${ingested.inputKind}), classified as ${sourceType}.`,
            },
        });
        this.output = ingested;
    }
    /** Payload for InsightAgent.run */
    handoff() {
        if (!this.output)
            throw new Error('IngestionAgent.handoff() called before run()');
        return this.output;
    }
}
exports.IngestionAgent = IngestionAgent;
//# sourceMappingURL=ingestion-agent.js.map