import {
  VertexAI,
  type GenerativeModel,
  type GenerationConfig,
  type ResponseSchema,
} from '@google-cloud/vertexai';

import { config } from '../config/env';
import { ToolExecutionError } from '../utils/errors';
import { logger } from '../utils/logger';
import { isValid } from './schema-validator';

/**
 * Thin client around Google Vertex AI's Gemini models, configured for
 * Antigravity-style structured reasoning.
 *
 * Two execution modes are supported:
 *
 *  1) `live`   — talks to Vertex AI for real (when USE_VERTEX=true and
 *                credentials resolve).
 *  2) `local`  — deterministic offline fallback used in CI, demos, or when
 *                Vertex is unreachable. The fallback never fabricates
 *                business numbers; it ONLY restructures the input text into
 *                schema-valid JSON via heuristic parsing.
 *
 * The Antigravity orchestrator (mcp bridge) is identical in both modes — it
 * calls `generateStructured(prompt, schema)` and gets typed JSON back.
 */

export interface StructuredCall<T> {
  systemPrompt: string;
  userPrompt: string;
  schemaName: string;
  /** Echo of the Ajv JSON chunk for prompt grounding — Vertex binding uses {@link vertexResponseSchema}. */
  schema: Record<string, unknown>;
  /** Vertex OpenAPI-subset schema — mirrors Ajv file when provided so Gemini JSON-mode validates structurally. */
  vertexResponseSchema?: ResponseSchema;
  fallback: () => Promise<T> | T;
}

class AntigravityClient {
  public readonly mode: 'live' | 'local';
  private model: GenerativeModel | null = null;
  private modelFallback: GenerativeModel | null = null;

  constructor() {
    if (config.vertex.enabled) {
      try {
        const vertex = new VertexAI({
          project: config.gcp.projectId,
          location: config.gcp.location,
        });
        this.model = vertex.getGenerativeModel({
          model: config.vertex.primary,
          generationConfig: {
            temperature: config.vertex.temperature,
            maxOutputTokens: config.vertex.maxOutputTokens,
            responseMimeType: 'application/json',
          } satisfies GenerationConfig,
        });
        this.modelFallback = vertex.getGenerativeModel({
          model: config.vertex.fallback,
          generationConfig: {
            temperature: config.vertex.temperature,
            maxOutputTokens: config.vertex.maxOutputTokens,
            responseMimeType: 'application/json',
          } satisfies GenerationConfig,
        });
        this.mode = 'live';
        logger.info(
          {
            project: config.gcp.projectId,
            location: config.gcp.location,
            primary: config.vertex.primary,
          },
          'antigravity-client: live mode',
        );
        return;
      } catch (err) {
        logger.warn({ err }, 'antigravity-client: failed to init Vertex AI; using local mode');
      }
    }
    this.mode = 'local';
    logger.info('antigravity-client: local deterministic mode');
  }

  async generateStructured<T>(call: StructuredCall<T>): Promise<T> {
    if (this.mode === 'live' && this.model) {
      try {
        return await this.callVertex<T>(this.model, call);
      } catch (err) {
        logger.warn({ err, schema: call.schemaName }, 'primary model failed, trying fallback');
        if (this.modelFallback) {
          try {
            return await this.callVertex<T>(this.modelFallback, call);
          } catch (innerErr) {
            logger.warn(
              { err: innerErr, schema: call.schemaName },
              'antigravity-client: secondary Vertex model failed',
            );
          }
        }
      }
      logger.warn(
        { schema: call.schemaName },
        'antigravity-client: Vertex path exhausted — falling back to local heuristic reasoning',
      );
    }
    return await call.fallback();
  }

  private async callVertex<T>(model: GenerativeModel, call: StructuredCall<T>): Promise<T> {
    const schemaSnippet =
      call.schema && Object.keys(call.schema).length > 0
        ? `\n\nJSON schema excerpt (Ajv source of truth):\n${JSON.stringify(call.schema).slice(0, 12000)}`
        : '';

    const generationConfig: GenerationConfig = {
      temperature: config.vertex.temperature,
      maxOutputTokens: config.vertex.maxOutputTokens,
      responseMimeType: 'application/json',
      ...(call.vertexResponseSchema ? { responseSchema: call.vertexResponseSchema } : {}),
    };

    const result = await model.generateContent({
      contents: [
        {
          role: 'user',
          parts: [
            {
              text:
                `${call.systemPrompt}\n\nReturn JSON conforming to schema "${call.schemaName}".${schemaSnippet}\n\n${call.userPrompt}`,
            },
          ],
        },
      ],
      generationConfig,
    });

    const text =
      result.response?.candidates?.[0]?.content?.parts
        ?.map((p) => ('text' in p ? p.text : ''))
        .join('') ?? '';

    if (!text.trim()) {
      throw new ToolExecutionError(
        'antigravity-client',
        `empty response from model for schema ${call.schemaName}`,
      );
    }

    try {
      const parsed = JSON.parse(text) as unknown;
      if (!isValid(call.schemaName, parsed)) {
        throw new ToolExecutionError('antigravity-client', 'model JSON failed Ajv validation', {
          schema: call.schemaName,
          snippet: text.slice(0, 500),
        });
      }
      return parsed as T;
    } catch (err) {
      if (err instanceof ToolExecutionError) throw err;
      throw new ToolExecutionError('antigravity-client', 'invalid JSON from model', {
        schema: call.schemaName,
        snippet: text.slice(0, 500),
      });
    }
  }
}

export const antigravityClient = new AntigravityClient();
