"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.INSIGHT_REPORT_VERTEX_SCHEMA = void 0;
const vertexai_1 = require("@google-cloud/vertexai");
/**
 * Mirrors `.agents/tools/schemas/insight-report.schema.json` as a Vertex-compatible OpenAPI subset.
 * Passed through {@link GenerationConfig.responseSchema} when InsightAgent hits Gemini.
 */
exports.INSIGHT_REPORT_VERTEX_SCHEMA = {
    type: vertexai_1.SchemaType.OBJECT,
    required: [
        'contentId',
        'generatedAt',
        'businessDomain',
        'qualitativeFacts',
        'quantitativeVectors',
        'entities',
        'businessImpacts',
        'causalInsights',
    ],
    properties: {
        contentId: { type: vertexai_1.SchemaType.STRING },
        generatedAt: { type: vertexai_1.SchemaType.STRING },
        businessDomain: {
            type: vertexai_1.SchemaType.STRING,
            enum: ['logistics', 'retail', 'policy', 'finance', 'supply-chain', 'hr'],
        },
        qualitativeFacts: {
            type: vertexai_1.SchemaType.ARRAY,
            items: {
                type: vertexai_1.SchemaType.OBJECT,
                required: ['statement', 'polarity', 'confidence'],
                properties: {
                    statement: { type: vertexai_1.SchemaType.STRING },
                    polarity: {
                        type: vertexai_1.SchemaType.STRING,
                        enum: ['positive', 'neutral', 'negative'],
                    },
                    confidence: { type: vertexai_1.SchemaType.NUMBER },
                    evidenceRefs: {
                        type: vertexai_1.SchemaType.ARRAY,
                        items: { type: vertexai_1.SchemaType.INTEGER },
                    },
                },
            },
        },
        quantitativeVectors: {
            type: vertexai_1.SchemaType.ARRAY,
            items: {
                type: vertexai_1.SchemaType.OBJECT,
                required: ['metric', 'value', 'unit'],
                properties: {
                    metric: { type: vertexai_1.SchemaType.STRING },
                    value: { type: vertexai_1.SchemaType.NUMBER },
                    unit: { type: vertexai_1.SchemaType.STRING },
                    deltaPct: { type: vertexai_1.SchemaType.NUMBER },
                    window: { type: vertexai_1.SchemaType.STRING },
                    evidenceRefs: {
                        type: vertexai_1.SchemaType.ARRAY,
                        items: { type: vertexai_1.SchemaType.INTEGER },
                    },
                },
            },
        },
        entities: {
            type: vertexai_1.SchemaType.ARRAY,
            items: {
                type: vertexai_1.SchemaType.OBJECT,
                required: ['type', 'value'],
                properties: {
                    type: {
                        type: vertexai_1.SchemaType.STRING,
                        enum: ['product', 'region', 'cohort', 'channel', 'competitor'],
                    },
                    value: { type: vertexai_1.SchemaType.STRING },
                },
            },
        },
        businessImpacts: {
            type: vertexai_1.SchemaType.ARRAY,
            items: {
                type: vertexai_1.SchemaType.OBJECT,
                required: ['area', 'severity', 'rationale'],
                properties: {
                    area: {
                        type: vertexai_1.SchemaType.STRING,
                        enum: [
                            'revenue',
                            'growth',
                            'retention',
                            'operations',
                            'supply-chain',
                            'brand',
                            'compliance',
                        ],
                    },
                    severity: {
                        type: vertexai_1.SchemaType.STRING,
                        enum: ['info', 'warn', 'high', 'critical'],
                    },
                    rationale: { type: vertexai_1.SchemaType.STRING },
                    evidenceRefs: {
                        type: vertexai_1.SchemaType.ARRAY,
                        items: { type: vertexai_1.SchemaType.INTEGER },
                    },
                },
            },
        },
        causalInsights: {
            type: vertexai_1.SchemaType.ARRAY,
            items: {
                type: vertexai_1.SchemaType.OBJECT,
                required: [
                    'fact',
                    'rootCauseHypothesis',
                    'evidenceForHypothesis',
                    'alternativeHypotheses',
                    'confidence',
                    'confidenceLabel',
                    'surprisingInsight',
                ],
                properties: {
                    fact: { type: vertexai_1.SchemaType.STRING },
                    rootCauseHypothesis: { type: vertexai_1.SchemaType.STRING },
                    evidenceForHypothesis: { type: vertexai_1.SchemaType.STRING },
                    alternativeHypotheses: {
                        type: vertexai_1.SchemaType.ARRAY,
                        items: { type: vertexai_1.SchemaType.STRING },
                    },
                    confidence: { type: vertexai_1.SchemaType.NUMBER },
                    confidenceLabel: {
                        type: vertexai_1.SchemaType.STRING,
                        enum: ['high', 'medium', 'low'],
                    },
                    surprisingInsight: { type: vertexai_1.SchemaType.BOOLEAN },
                    surprisingExplanation: { type: vertexai_1.SchemaType.STRING },
                    domainFraming: { type: vertexai_1.SchemaType.STRING },
                },
            },
        },
        historicalPrecedentsUsed: {
            type: vertexai_1.SchemaType.ARRAY,
            items: {
                type: vertexai_1.SchemaType.OBJECT,
                required: ['scenario', 'actionTaken', 'outcome', 'confidence'],
                properties: {
                    scenario: { type: vertexai_1.SchemaType.STRING },
                    actionTaken: { type: vertexai_1.SchemaType.STRING },
                    outcome: { type: vertexai_1.SchemaType.STRING },
                    confidence: {
                        type: vertexai_1.SchemaType.STRING,
                        enum: ['High', 'Medium', 'Low'],
                    },
                },
            },
        },
    },
};
//# sourceMappingURL=insight-report-vertex-schema.js.map