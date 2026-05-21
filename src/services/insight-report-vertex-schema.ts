import { SchemaType, type ResponseSchema } from '@google-cloud/vertexai';

/**
 * Mirrors `.agents/tools/schemas/insight-report.schema.json` as a Vertex-compatible OpenAPI subset.
 * Passed through {@link GenerationConfig.responseSchema} when InsightAgent hits Gemini.
 */
export const INSIGHT_REPORT_VERTEX_SCHEMA: ResponseSchema = {
  type: SchemaType.OBJECT,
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
    contentId: { type: SchemaType.STRING },
    generatedAt: { type: SchemaType.STRING },
    businessDomain: {
      type: SchemaType.STRING,
      enum: ['logistics', 'retail', 'policy', 'finance', 'supply-chain', 'hr'],
    },
    qualitativeFacts: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        required: ['statement', 'polarity', 'confidence'],
        properties: {
          statement: { type: SchemaType.STRING },
          polarity: {
            type: SchemaType.STRING,
            enum: ['positive', 'neutral', 'negative'],
          },
          confidence: { type: SchemaType.NUMBER },
          evidenceRefs: {
            type: SchemaType.ARRAY,
            items: { type: SchemaType.INTEGER },
          },
        },
      },
    },
    quantitativeVectors: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        required: ['metric', 'value', 'unit'],
        properties: {
          metric: { type: SchemaType.STRING },
          value: { type: SchemaType.NUMBER },
          unit: { type: SchemaType.STRING },
          deltaPct: { type: SchemaType.NUMBER },
          window: { type: SchemaType.STRING },
          evidenceRefs: {
            type: SchemaType.ARRAY,
            items: { type: SchemaType.INTEGER },
          },
        },
      },
    },
    entities: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        required: ['type', 'value'],
        properties: {
          type: {
            type: SchemaType.STRING,
            enum: ['product', 'region', 'cohort', 'channel', 'competitor'],
          },
          value: { type: SchemaType.STRING },
        },
      },
    },
    businessImpacts: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        required: ['area', 'severity', 'rationale'],
        properties: {
          area: {
            type: SchemaType.STRING,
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
            type: SchemaType.STRING,
            enum: ['info', 'warn', 'high', 'critical'],
          },
          rationale: { type: SchemaType.STRING },
          evidenceRefs: {
            type: SchemaType.ARRAY,
            items: { type: SchemaType.INTEGER },
          },
        },
      },
    },
    causalInsights: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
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
          fact: { type: SchemaType.STRING },
          rootCauseHypothesis: { type: SchemaType.STRING },
          evidenceForHypothesis: { type: SchemaType.STRING },
          alternativeHypotheses: {
            type: SchemaType.ARRAY,
            items: { type: SchemaType.STRING },
          },
          confidence: { type: SchemaType.NUMBER },
          confidenceLabel: {
            type: SchemaType.STRING,
            enum: ['high', 'medium', 'low'],
          },
          surprisingInsight: { type: SchemaType.BOOLEAN },
          surprisingExplanation: { type: SchemaType.STRING },
          domainFraming: { type: SchemaType.STRING },
        },
      },
    },
    historicalPrecedentsUsed: {
      type: SchemaType.ARRAY,
      items: {
        type: SchemaType.OBJECT,
        required: ['scenario', 'actionTaken', 'outcome', 'confidence'],
        properties: {
          scenario: { type: SchemaType.STRING },
          actionTaken: { type: SchemaType.STRING },
          outcome: { type: SchemaType.STRING },
          confidence: {
            type: SchemaType.STRING,
            enum: ['High', 'Medium', 'Low'],
          },
        },
      },
    },
  },
};
