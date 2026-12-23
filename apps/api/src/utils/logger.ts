import pino from 'pino';
import { env } from '../config/env';

export const logger = pino({
  name: 'krikbuzz-api',
  level: process.env.LOG_LEVEL ?? (env.nodeEnv === 'test' ? 'silent' : 'info'),
});
