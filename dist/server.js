"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildApp = void 0;
require("express-async-errors");
const express_1 = __importDefault(require("express"));
const cors_1 = __importDefault(require("cors"));
const helmet_1 = __importDefault(require("helmet"));
const morgan_1 = __importDefault(require("morgan"));
const env_1 = require("./config/env");
const logger_1 = require("./utils/logger");
const error_handler_1 = require("./middleware/error-handler");
const health_1 = require("./routes/health");
const runs_1 = require("./routes/runs");
const mcp_1 = require("./routes/mcp");
const workplan_1 = require("./routes/workplan");
const buildApp = () => {
    const app = (0, express_1.default)();
    app.disable('x-powered-by');
    app.use((0, helmet_1.default)({
        contentSecurityPolicy: false, // SSE-friendly; tighten before prod.
    }));
    app.use((0, cors_1.default)({ origin: true, credentials: false }));
    app.use(express_1.default.json({ limit: '2mb' }));
    app.use(express_1.default.urlencoded({ extended: true }));
    app.use((0, morgan_1.default)(env_1.config.nodeEnv === 'development' ? 'dev' : 'combined', {
        stream: { write: (s) => logger_1.logger.info(s.trim()) },
    }));
    app.get('/', (_req, res) => {
        res.json({
            service: 'content-to-action-backend',
            docs: '/health, /agent-workplan, /mcp/tools, /mcp/invoke, ' +
                '/runs (POST → 202 Accepted, pipeline async), /runs/:id, /runs/:id/events, /runs/:id/antigravity-trace, /runs/:id/notifications, ' +
                '/runs/:id/crm-records, /runs/:id/stream (SSE), /runs/:id/approve, /runs/:id/reject',
        });
    });
    app.use('/health', health_1.healthRouter);
    app.use('/mcp', mcp_1.mcpRouter);
    app.use('/runs', runs_1.runsRouter);
    app.use('/agent-workplan', workplan_1.workplanRouter);
    app.use((req, res) => {
        res.status(404).json({ error: 'NOT_FOUND', path: req.path });
    });
    app.use(error_handler_1.errorHandler);
    return app;
};
exports.buildApp = buildApp;
if (require.main === module) {
    const app = (0, exports.buildApp)();
    const server = app.listen(env_1.config.port, () => {
        logger_1.logger.info({
            port: env_1.config.port,
            env: env_1.config.nodeEnv,
        }, `content-to-action-backend listening on :${env_1.config.port}`);
    });
    const shutdown = (signal) => {
        logger_1.logger.info({ signal }, 'shutdown initiated');
        server.close((err) => {
            if (err) {
                logger_1.logger.error({ err }, 'error during shutdown');
                process.exit(1);
            }
            logger_1.logger.info('server closed');
            process.exit(0);
        });
        setTimeout(() => process.exit(1), 10_000).unref();
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('unhandledRejection', (reason) => {
        logger_1.logger.error({ reason }, 'unhandledRejection');
    });
    process.on('uncaughtException', (err) => {
        logger_1.logger.error({ err }, 'uncaughtException');
    });
}
//# sourceMappingURL=server.js.map