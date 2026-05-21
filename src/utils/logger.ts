import pino from 'pino';
import { config } from '../config/env';

export const logger = pino({
  level: config.logLevel,
  base: { service: 'content-to-action-backend' },
  timestamp: pino.stdTimeFunctions.isoTime,
  transport:
    config.nodeEnv === 'development'
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:HH:MM:ss.l',
            ignore: 'pid,hostname,service',
          },
        }
      : undefined,
});

export type Logger = typeof logger;
