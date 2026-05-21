"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mcpRouter = void 0;
const express_1 = require("express");
const zod_1 = require("zod");
const antigravity_mcp_bridge_1 = require("../mcp/antigravity-mcp-bridge");
const errors_1 = require("../utils/errors");
exports.mcpRouter = (0, express_1.Router)();
exports.mcpRouter.get('/tools', (_req, res) => {
    res.json({ tools: antigravity_mcp_bridge_1.mcpBridge.listTools() });
});
const invokeSchema = zod_1.z.object({
    tool: zod_1.z.string().min(1),
    args: zod_1.z.record(zod_1.z.unknown()).default({}),
});
exports.mcpRouter.post('/invoke', async (req, res) => {
    const parsed = invokeSchema.safeParse(req.body);
    if (!parsed.success) {
        throw new errors_1.ValidationError('Invalid invoke body', parsed.error.flatten());
    }
    const result = await antigravity_mcp_bridge_1.mcpBridge.invokeTool(parsed.data.tool, parsed.data.args);
    res.json({ ok: true, result });
});
//# sourceMappingURL=mcp.js.map