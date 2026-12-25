import { Router } from 'express';
import type { AiControlService } from '../services/aiControl.service';
import type { CommentaryService } from '../services/commentary.service';
import type { BallEventPublisher } from '../services/eventPublisher.service';
import type { MatchSimulator } from '../services/matchSimulator.service';
import type { OutboxWorker } from '../services/outboxWorker.service';
import { createAdminRouter } from './admin.routes';
import { authRouter } from './auth.routes';
import { flagsRouter } from './flags.routes';
import { healthRouter } from './health.routes';
import { createMatchesRouter, type MatchesRouterOptions } from './matches.routes';

export interface ApiRouterOptions extends MatchesRouterOptions {
  simulator?: MatchSimulator;
  publisher?: BallEventPublisher;
  commentaryService?: CommentaryService;
  outboxWorker?: OutboxWorker;
  aiControlService?: AiControlService;
}

export function createApiRouter(options: ApiRouterOptions = {}): Router {
  const router = Router();

  router.use('/health', healthRouter);
  router.use('/auth', authRouter);
  router.use('/flags', flagsRouter);
  router.use('/matches', createMatchesRouter(options));
  router.use(
    '/admin',
    createAdminRouter({
      simulator: options.simulator,
      publisher: options.publisher,
      commentaryService: options.commentaryService,
      outboxWorker: options.outboxWorker,
      aiControlService: options.aiControlService,
      voiceCommentaryService: options.voiceCommentaryService,
    }),
  );

  return router;
}

export const apiRouter = createApiRouter();
