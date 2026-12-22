import { Router } from 'express';
import type { MatchSimulator } from '../services/matchSimulator.service';
import { createAdminRouter } from './admin.routes';
import { authRouter } from './auth.routes';
import { healthRouter } from './health.routes';
import { createMatchesRouter, type MatchesRouterOptions } from './matches.routes';

export interface ApiRouterOptions extends MatchesRouterOptions {
  simulator?: MatchSimulator;
}

export function createApiRouter(options: ApiRouterOptions = {}): Router {
  const router = Router();

  router.use('/health', healthRouter);
  router.use('/auth', authRouter);
  router.use('/matches', createMatchesRouter(options));
  router.use('/admin', createAdminRouter(options.simulator));

  return router;
}

export const apiRouter = createApiRouter();
