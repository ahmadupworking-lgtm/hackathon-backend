"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isAppError = exports.PipelinePausedForApproval = exports.PipelineError = exports.UrlFetchTimeoutError = exports.ToolExecutionError = exports.ValidationError = exports.AppError = void 0;
class AppError extends Error {
    statusCode;
    code;
    details;
    constructor(message, statusCode = 500, code = 'INTERNAL_ERROR', details) {
        super(message);
        this.name = 'AppError';
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
        Object.setPrototypeOf(this, new.target.prototype);
    }
}
exports.AppError = AppError;
class ValidationError extends AppError {
    constructor(message, details) {
        super(message, 400, 'VALIDATION_ERROR', details);
        this.name = 'ValidationError';
    }
}
exports.ValidationError = ValidationError;
class ToolExecutionError extends AppError {
    constructor(toolName, message, details) {
        super(`[${toolName}] ${message}`, 502, 'TOOL_EXECUTION_ERROR', details);
        this.name = 'ToolExecutionError';
    }
}
exports.ToolExecutionError = ToolExecutionError;
/** URL ingestion exceeded client-side fetch timeout (judges see trace + manual paste prompt). */
class UrlFetchTimeoutError extends ToolExecutionError {
    constructor(url) {
        super('url-fetch', `URL fetch timed out after 10s for ${url}`, { code: 'URL_FETCH_TIMEOUT', url });
        this.name = 'UrlFetchTimeoutError';
        Object.setPrototypeOf(this, new.target.prototype);
    }
}
exports.UrlFetchTimeoutError = UrlFetchTimeoutError;
class PipelineError extends AppError {
    constructor(phase, message, details) {
        super(`[phase:${phase}] ${message}`, 500, 'PIPELINE_ERROR', details);
        this.name = 'PipelineError';
    }
}
exports.PipelineError = PipelineError;
/** Normal control-flow pause — orchestrator sets status to awaiting_approval before throwing. */
class PipelinePausedForApproval extends Error {
    runId;
    constructor(runId) {
        super('PIPELINE_AWAITING_APPROVAL');
        this.runId = runId;
        this.name = 'PipelinePausedForApproval';
        Object.setPrototypeOf(this, new.target.prototype);
    }
}
exports.PipelinePausedForApproval = PipelinePausedForApproval;
const isAppError = (e) => e instanceof AppError;
exports.isAppError = isAppError;
//# sourceMappingURL=errors.js.map