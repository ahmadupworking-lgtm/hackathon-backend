export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, statusCode = 500, code = 'INTERNAL_ERROR', details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 400, 'VALIDATION_ERROR', details);
    this.name = 'ValidationError';
  }
}

export class ToolExecutionError extends AppError {
  constructor(toolName: string, message: string, details?: unknown) {
    super(`[${toolName}] ${message}`, 502, 'TOOL_EXECUTION_ERROR', details);
    this.name = 'ToolExecutionError';
  }
}

/** URL ingestion exceeded client-side fetch timeout (judges see trace + manual paste prompt). */
export class UrlFetchTimeoutError extends ToolExecutionError {
  constructor(url: string) {
    super(
      'url-fetch',
      `URL fetch timed out after 10s for ${url}`,
      { code: 'URL_FETCH_TIMEOUT', url },
    );
    this.name = 'UrlFetchTimeoutError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PipelineError extends AppError {
  constructor(phase: string, message: string, details?: unknown) {
    super(`[phase:${phase}] ${message}`, 500, 'PIPELINE_ERROR', details);
    this.name = 'PipelineError';
  }
}

/** Normal control-flow pause — orchestrator sets status to awaiting_approval before throwing. */
export class PipelinePausedForApproval extends Error {
  constructor(public readonly runId: string) {
    super('PIPELINE_AWAITING_APPROVAL');
    this.name = 'PipelinePausedForApproval';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export const isAppError = (e: unknown): e is AppError => e instanceof AppError;
