import { Router, type Request, type Response } from 'express';
import type { HealthCheckResponse } from '@krikbuzz/types';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { logger } from '../utils/logger';

export interface HealthRouterOptions {
  checkDatabase?: () => Promise<void>;
  checkRedis?: () => Promise<boolean>;
}

export interface ReadinessResponse {
  status: 'ok' | 'error';
  checks: {
    database: 'ok' | 'error';
    redis: 'ok' | 'error' | 'disabled';
  };
}

export function createHealthRouter(options: HealthRouterOptions = {}): Router {
  const router = Router();
  const checkDatabase =
    options.checkDatabase ??
    (async () => {
      await prisma.$queryRaw`SELECT 1`;
    });

  router.get('/', (_req: Request, res: Response<HealthCheckResponse>) => {
    res.status(200).json({ status: 'ok' });
  });

  router.get('/live', (_req: Request, res: Response<HealthCheckResponse>) => {
    res.status(200).json({ status: 'ok' });
  });

  router.get('/ready', async (_req: Request, res: Response<ReadinessResponse>) => {
    let databaseStatus: 'ok' | 'error' = 'ok';
    try {
      await checkDatabase();
    } catch (error) {
      databaseStatus = 'error';
      logger.error({ err: error }, 'Readiness check failed: database unreachable');
    }

    let redisStatus: 'ok' | 'error' | 'disabled' = env.redisUrl
      ? 'error'
      : 'disabled';
    if (options.checkRedis) {
      try {
        const ok = await options.checkRedis();
        redisStatus = ok ? 'ok' : 'error';
      } catch (error) {
        redisStatus = 'error';
        logger.error({ err: error }, 'Readiness check failed: redis unreachable');
      }
    } else if (!env.redisUrl) {
      redisStatus = 'disabled';
    }

    const healthy =
      databaseStatus === 'ok' &&
      (redisStatus === 'ok' || redisStatus === 'disabled');

    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'error',
      checks: {
        database: databaseStatus,
        redis: redisStatus,
      },
    });
  });

  return router;
}

export const healthRouter = createHealthRouter();
