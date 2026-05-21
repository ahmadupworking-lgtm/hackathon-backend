"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.antigravityClient = void 0;
const vertexai_1 = require("@google-cloud/vertexai");
const env_1 = require("../config/env");
const errors_1 = require("../utils/errors");
const logger_1 = require("../utils/logger");
const schema_validator_1 = require("./schema-validator");
class AntigravityClient {
    mode;
    model = null;
    modelFallback = null;
    constructor() {
        if (env_1.config.vertex.enabled) {
            try {
                const vertex = new vertexai_1.VertexAI({
                    project: env_1.config.gcp.projectId,
                    location: env_1.config.gcp.location,
                });
                this.model = vertex.getGenerativeModel({
                    model: env_1.config.vertex.primary,
                    generationConfig: {
                        temperature: env_1.config.vertex.temperature,
                        maxOutputTokens: env_1.config.vertex.maxOutputTokens,
                        responseMimeType: 'application/json',
                    },
                });
                this.modelFallback = vertex.getGenerativeModel({
                    model: env_1.config.vertex.fallback,
                    generationConfig: {
                        temperature: env_1.config.vertex.temperature,
                        maxOutputTokens: env_1.config.vertex.maxOutputTokens,
                        responseMimeType: 'application/json',
                    },
                });
                this.mode = 'live';
                logger_1.logger.info({
                    project: env_1.config.gcp.projectId,
                    location: env_1.config.gcp.location,
                    primary: env_1.config.vertex.primary,
                }, 'antigravity-client: live mode');
                return;
            }
            catch (err) {
                logger_1.logger.warn({ err }, 'antigravity-client: failed to init Vertex AI; using local mode');
            }
        }
        this.mode = 'local';
        logger_1.logger.info('antigravity-client: local deterministic mode');
    }
    async generateStructured(call) {
        if (this.mode === 'live' && this.model) {
            try {
                return await this.callVertex(this.model, call);
            }
            catch (err) {
                logger_1.logger.warn({ err, schema: call.schemaName }, 'primary model failed, trying fallback');
                if (this.modelFallback) {
                    try {
                        return await this.callVertex(this.modelFallback, call);
                    }
                    catch (innerErr) {
                        logger_1.logger.warn({ err: innerErr, schema: call.schemaName }, 'antigravity-client: secondary Vertex model failed');
                    }
                }
            }
            logger_1.logger.warn({ schema: call.schemaName }, 'antigravity-client: Vertex path exhausted — falling back to local heuristic reasoning');
        }
        return await call.fallback();
    }
    async callVertex(model, call) {
        const schemaSnippet = call.schema && Object.keys(call.schema).length > 0
            ? `\n\nJSON schema excerpt (Ajv source of truth):\n${JSON.stringify(call.schema).slice(0, 12000)}`
            : '';
        const generationConfig = {
            temperature: env_1.config.vertex.temperature,
            maxOutputTokens: env_1.config.vertex.maxOutputTokens,
            responseMimeType: 'application/json',
            ...(call.vertexResponseSchema ? { responseSchema: call.vertexResponseSchema } : {}),
        };
        const result = await model.generateContent({
            contents: [
                {
                    role: 'user',
                    parts: [
                        {
                            text: `${call.systemPrompt}\n\nReturn JSON conforming to schema "${call.schemaName}".${schemaSnippet}\n\n${call.userPrompt}`,
                        },
                    ],
                },
            ],
            generationConfig,
        });
        const text = result.response?.candidates?.[0]?.content?.parts
            ?.map((p) => ('text' in p ? p.text : ''))
            .join('') ?? '';
        if (!text.trim()) {
            throw new errors_1.ToolExecutionError('antigravity-client', `empty response from model for schema ${call.schemaName}`);
        }
        try {
            const parsed = JSON.parse(text);
            if (!(0, schema_validator_1.isValid)(call.schemaName, parsed)) {
                throw new errors_1.ToolExecutionError('antigravity-client', 'model JSON failed Ajv validation', {
                    schema: call.schemaName,
                    snippet: text.slice(0, 500),
                });
            }
            return parsed;
        }
        catch (err) {
            if (err instanceof errors_1.ToolExecutionError)
                throw err;
            throw new errors_1.ToolExecutionError('antigravity-client', 'invalid JSON from model', {
                schema: call.schemaName,
                snippet: text.slice(0, 500),
            });
        }
    }
}
exports.antigravityClient = new AntigravityClient();
//# sourceMappingURL=antigravity-client.js.map