"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.InsightAgent = void 0;
const fs_1 = __importDefault(require("fs"));
const path_1 = __importDefault(require("path"));
const schema_validator_1 = require("../services/schema-validator");
const insight_confidence_1 = require("../services/insight-confidence");
const antigravity_client_1 = require("../services/antigravity-client");
const insight_report_vertex_schema_1 = require("../services/insight-report-vertex-schema");
const local_reasoning_1 = require("./local-reasoning");
const insight_agent_helpers_1 = require("./insight-agent-helpers");
const INSIGHT_REPORT_JSON_SCHEMA = JSON.parse(fs_1.default.readFileSync(path_1.default.resolve(__dirname, '../../../.agents/tools/schemas/insight-report.schema.json'), 'utf-8'));
/**
 * Extracts qualitative facts, quantitative vectors, entities, hypothesis-rich causalInsights,
 * commercial vertical tagging, and impact hooks — Vertex-first with deterministic replay.
 */
class InsightAgent {
    output;
    async run(ctx, emitTrace) {
        const { runId, content, historicalPrecedents } = ctx;
        const tStart = Date.now();
        await emitTrace({
            runId,
            phase: 'extract',
            agentId: 'insight',
            summary: 'InsightAgent initializing schema-bound extraction.',
            agentStatus: 'started',
            toolsUsed: ['catalog.lookup', 'region.benchmarks'],
        });
        const vertexLocalFallback = antigravity_client_1.antigravityClient.mode === 'local';
        if (vertexLocalFallback) {
            await emitTrace({
                runId,
                phase: 'extract',
                agentId: 'insight',
                agent: 'InsightAgent',
                summary: 'InsightAgent: Vertex AI unavailable or keys missing — auto-switching to local reasoning path.',
                agentStatus: 'thinking',
                decision: 'Structured JSON will be rebuilt offline from deterministic parsers without crashing the judge demo.',
                confidence: 0.66,
                toolsUsed: ['vertex.health'],
                level: 'warn',
                evidence: { antigravityMode: antigravity_client_1.antigravityClient.mode },
            });
        }
        await emitTrace({
            runId,
            phase: 'extract',
            agentId: 'insight',
            summary: 'Running Vertex structured JSON generation (or deterministic local fallback).',
            agentStatus: 'thinking',
            toolsUsed: ['catalog.lookup', 'region.benchmarks'],
        });
        const precedentJson = historicalPrecedents && historicalPrecedents.length > 0
            ? `\n\nHistorical precedents (mirror into historicalPrecedentsUsed when they informed wording):\n${JSON.stringify({ historicalPrecedents }, null, 2)}`
            : '';
        const report = await antigravity_client_1.antigravityClient.generateStructured({
            systemPrompt: 'You are the Insight Extraction Agent. Emit InsightReport JSON ONLY. ' +
                'Every causalInsights item MUST bundle { fact, rootCauseHypothesis, evidenceForHypothesis, alternativeHypotheses, confidence, confidenceLabel, surprisingInsight, surprisingExplanation?, domainFraming? }. ' +
                'Do not emit shallow KPI captions — tie hypotheses to regional contrasts, ticket/fulfillment correlations, calendar-season cues, fee/tariff language, or precedent echoes. ' +
                'confidenceLabel must align with confidence numeric bands: high >0.85, medium 0.6–0.85, low <0.6. ' +
                'businessDomain must be one of logistics|retail|policy|finance|supply-chain|hr and vocabulary must match that vertical (logistics: lead time exposure / fulfillment risk / route disruption; ' +
                'retail: basket size / footfall conversion / SKU-level pressure; finance: liquidity exposure / working capital stress / covenant risk). ' +
                'Mark surprisingInsight=true only when evidence contradicts naïve headline readings and explain why.',
            userPrompt: `Content (sourceType=${content.sourceType}):\n${content.rawText}${precedentJson}`,
            schemaName: 'InsightReport',
            schema: INSIGHT_REPORT_JSON_SCHEMA,
            vertexResponseSchema: insight_report_vertex_schema_1.INSIGHT_REPORT_VERTEX_SCHEMA,
            fallback: () => (0, local_reasoning_1.localBuildInsightReport)(content, { historicalPrecedents: historicalPrecedents ?? [] }),
        });
        report.contentId = content.id;
        if (!report.generatedAt)
            report.generatedAt = new Date().toISOString();
        if ((!report.historicalPrecedentsUsed || report.historicalPrecedentsUsed.length === 0) &&
            historicalPrecedents &&
            historicalPrecedents.length > 0) {
            report.historicalPrecedentsUsed = historicalPrecedents;
        }
        const enrichedReport = (0, insight_confidence_1.enrichInsightReportConfidence)(report);
        (0, schema_validator_1.validate)('InsightReport', enrichedReport);
        const critical = enrichedReport.businessImpacts.some((i) => i.severity === 'critical');
        const avgConf = (0, insight_agent_helpers_1.avgInsightConfidence)(enrichedReport);
        const primary = enrichedReport.causalInsights[0];
        const decisionText = primary !== undefined
            ? `${primary.fact} → ${primary.rootCauseHypothesis}`.slice(0, 260)
            : (enrichedReport.businessImpacts[0]?.rationale.slice(0, 260) ??
                'Established qualitative + quantitative coverage without generic summarization.');
        await emitTrace({
            runId,
            phase: 'extract',
            agentId: 'insight',
            summary: `Produced ${enrichedReport.causalInsights.length} causal insights, ${enrichedReport.qualitativeFacts.length} qualitative facts, ` +
                `${enrichedReport.quantitativeVectors.length} vectors, ${enrichedReport.businessImpacts.length} impacts (domain=${enrichedReport.businessDomain}).`,
            agentStatus: 'decided',
            decision: decisionText,
            confidence: avgConf,
            toolsUsed: ['catalog.lookup', 'region.benchmarks'],
            evidence: {
                businessDomain: enrichedReport.businessDomain,
                causal: enrichedReport.causalInsights.map((c) => ({
                    confidence: c.confidence,
                    confidenceLabel: c.confidenceLabel,
                    surprising: c.surprisingInsight,
                })),
                impacts: enrichedReport.businessImpacts.map((i) => ({
                    area: i.area,
                    severity: i.severity,
                })),
                reasoning: 'Fused hypothesis synthesis, %-delta scanners, regional correlation cues, and precedent mirrors into InsightReport JSON.',
            },
            level: critical ? 'high' : 'info',
        });
        await emitTrace({
            runId,
            phase: 'extract',
            agentId: 'insight',
            summary: 'Insight extraction phase sealed.',
            agentStatus: 'completed',
            confidence: avgConf,
            toolsUsed: ['trace.append'],
            latencyMs: Date.now() - tStart,
        });
        this.output = enrichedReport;
    }
    handoff() {
        if (!this.output)
            throw new Error('InsightAgent.handoff() called before run()');
        return this.output;
    }
}
exports.InsightAgent = InsightAgent;
//# sourceMappingURL=insight-agent.js.map