import 'express-async-errors';
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

import { config } from './config/env';
import { logger } from './utils/logger';
import { errorHandler } from './middleware/error-handler';
import { healthRouter } from './routes/health';
import { runsRouter } from './routes/runs';
import { mcpRouter } from './routes/mcp';
import { workplanRouter } from './routes/workplan';

export const buildApp = (): express.Express => {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: false, // SSE-friendly; tighten before prod.
    }),
  );
  app.use(cors({ origin: true, credentials: false }));
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(
    morgan(config.nodeEnv === 'development' ? 'dev' : 'combined', {
      stream: { write: (s) => logger.info(s.trim()) },
    }),
  );

  app.get('/', (_req: Request, res: Response) => {
    res.json({
      service: 'content-to-action-backend',
      docs:
        '/health, /agent-workplan, /mcp/tools, /mcp/invoke, ' +
        '/runs (POST → 202 Accepted, pipeline async), /runs/:id, /runs/:id/events, /runs/:id/antigravity-trace, /runs/:id/notifications, ' +
        '/runs/:id/crm-records, /runs/:id/stream (SSE), /runs/:id/approve, /runs/:id/reject',
    });
  });

  app.use('/health', healthRouter);
  app.use('/mcp', mcpRouter);
  app.use('/runs', runsRouter);
  app.use('/agent-workplan', workplanRouter);

  app.use((req, res) => {
    res.status(404).json({ error: 'NOT_FOUND', path: req.path });
  });

  app.use(errorHandler);

  return app;
};

if (require.main === module) {
  const app = buildApp();
  const server = app.listen(config.port, () => {
    logger.info(
      {
        port: config.port,
        env: config.nodeEnv,
      },
      `content-to-action-backend listening on :${config.port}`,
    );
  });

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutdown initiated');
    server.close((err) => {
      if (err) {
        logger.error({ err }, 'error during shutdown');
        process.exit(1);
      }
      logger.info('server closed');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  process.on('unhandledRejection', (reason) => {
    logger.error({ reason }, 'unhandledRejection');
  });
  process.on('uncaughtException', (err) => {
    logger.error({ err }, 'uncaughtException');
  });
}
