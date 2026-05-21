"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.errorHandler = void 0;
const errors_1 = require("../utils/errors");
const logger_1 = require("../utils/logger");
const errorHandler = (err, req, res, _next) => {
    if ((0, errors_1.isAppError)(err)) {
        logger_1.logger.warn({ err: { message: err.message, code: err.code }, path: req.path }, 'handled app error');
        res.status(err.statusCode).json({
            error: err.code,
            message: err.message,
            details: err.details ?? undefined,
        });
        return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error';
    logger_1.logger.error({ err, path: req.path }, 'unhandled error');
    res.status(500).json({ error: 'INTERNAL_ERROR', message });
};
exports.errorHandler = errorHandler;
//# sourceMappingURL=error-handler.js.map