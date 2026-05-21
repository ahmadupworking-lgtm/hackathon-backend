"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.workplanRouter = void 0;
const promises_1 = __importDefault(require("fs/promises"));
const path_1 = __importDefault(require("path"));
const express_1 = require("express");
const logger_1 = require("../utils/logger");
exports.workplanRouter = (0, express_1.Router)();
const AGENTS_ROOT = path_1.default.resolve(__dirname, '../../../.agents');
const readJson = async (relPath) => {
    const full = path_1.default.join(AGENTS_ROOT, relPath);
    const raw = await promises_1.default.readFile(full, 'utf-8');
    return JSON.parse(raw);
};
const readText = async (relPath) => {
    const full = path_1.default.join(AGENTS_ROOT, relPath);
    return promises_1.default.readFile(full, 'utf-8');
};
/**
 * GET /agent-workplan
 *
 * Returns the live contents of the .agents/ workspace so the Flutter client
 * can render the Antigravity Workplan inside the app (rather than only in
 * the README). Refreshed on every request so edits to .agents/ show up
 * immediately during a demo.
 */
exports.workplanRouter.get('/', async (_req, res) => {
    try {
        const [agentsConfig, toolCatalog, pipelineSpec] = await Promise.all([
            readJson('agents.config.json'),
            readJson('tools/mcp-tools.json'),
            readText('workflows/sdd-pipeline.md'),
        ]);
        const payload = {
            agentsConfig,
            pipelineSpec: { format: 'markdown', content: pipelineSpec },
            toolCatalog,
            meta: {
                loadedAt: new Date().toISOString(),
                rootPath: AGENTS_ROOT,
            },
        };
        res.json(payload);
    }
    catch (err) {
        logger_1.logger.error({ err }, 'failed to load Antigravity workplan');
        res.status(500).json({
            error: 'WORKPLAN_LOAD_FAILED',
            message: err instanceof Error ? err.message : String(err),
        });
    }
});
//# sourceMappingURL=workplan.js.map