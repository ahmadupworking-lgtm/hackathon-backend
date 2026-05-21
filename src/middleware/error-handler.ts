import type { ErrorRequestHandler } from 'express';
import { isAppError } from '../utils/errors';
import { logger } from '../utils/logger';

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (isAppError(err)) {
    logger.warn(
      { err: { message: err.message, code: err.code }, path: req.path },
      'handled app error',
    );
    res.status(err.statusCode).json({
      error: err.code,
      message: err.message,
      details: err.details ?? undefined,
    });
    return;
  }

  const message = err instanceof Error ? err.message : 'Internal server error';
  logger.error({ err, path: req.path }, 'unhandled error');
  res.status(500).json({ error: 'INTERNAL_ERROR', message });
};
