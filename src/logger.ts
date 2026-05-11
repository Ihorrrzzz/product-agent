import pino from 'pino';
import { getEnv } from './config/env';

const env = (() => {
  try {
    return getEnv();
  } catch {
    return { LOG_LEVEL: 'info' as const };
  }
})();

export const logger = pino({
  level: env.LOG_LEVEL,
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
});

export type Logger = typeof logger;
