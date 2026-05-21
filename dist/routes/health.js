"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.healthRouter = void 0;
const express_1 = require("express");
const env_1 = require("../config/env");
const antigravity_client_1 = require("../services/antigravity-client");
const state_store_1 = require("../services/state-store");
exports.healthRouter = (0, express_1.Router)();
exports.healthRouter.get('/', (_req, res) => {
    res.json({
        ok: true,
        service: 'content-to-action-backend',
        nodeEnv: env_1.config.nodeEnv,
        antigravity: { mode: antigravity_client_1.antigravityClient.mode, primary: env_1.config.vertex.primary },
        stateStore: { mode: (0, state_store_1.getStateStore)().mode },
        time: new Date().toISOString(),
    });
});
//# sourceMappingURL=health.js.map