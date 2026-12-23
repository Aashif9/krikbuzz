import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';
import { askMatchSchema } from '../modules/ai/ask.validation';
import { sendChatSchema } from '../modules/chat/chat.validation';
import { submitPredictionSchema } from '../modules/predictions/prediction.validation';
import type { AiProvider } from '../services/aiProvider.service';
import { askMatchQuestion } from '../services/askMatch.service';
import {
  listRecentChatMessages,
  sendChatMessage,
  type SendChatDependencies,
} from '../services/chat.service';
import { getBallsSince, listMatches } from '../services/cricketScoring.service';
import { prisma } from '../config/prisma';
import { getLeaderboard, submitPrediction } from '../services/prediction.service';
import { InMemorySlidingWindowRateLimiter } from '../services/rateLimiter.service';
import { getMatchScorecard } from '../services/scorecard.service';
import { AppError } from '../utils/errors';

const sinceQuerySchema = z.object({
  since: z.coerce
    .number()
    .int('since must be an integer')
    .min(0, 'since must be non-negative')
    .default(0),
});

export interface MatchesRouterOptions {
  chatDeps?: SendChatDependencies;
  aiProvider?: AiProvider;
}

export function createMatchesRouter(options: MatchesRouterOptions = {}): Router {
  const router = Router();
  const chatDeps: SendChatDependencies = options.chatDeps ?? {
    rateLimiter: new InMemorySlidingWindowRateLimiter(),
  };

  router.get('/', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const matches = await listMatches();
      res.status(200).json({ matches });
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/:id/scorecard',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const scorecard = await getMatchScorecard(matchId);
        res.status(200).json(scorecard);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/:id/balls',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }

        const { since } = sinceQuerySchema.parse(req.query);
        const balls = await getBallsSince(matchId, since);
        res.status(200).json({ balls });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/:id/commentary',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }

        const rows = await prisma.ballCommentary.findMany({
          where: { matchId },
          orderBy: { seq: 'asc' },
        });

        res.status(200).json({
          commentaries: rows.map((row) => ({
            id: row.id,
            matchId: row.matchId,
            seq: row.seq,
            text: row.text,
            source: row.source,
            createdAt: row.createdAt.toISOString(),
          })),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:id/predictions',
    authenticate,
    authorize('FAN'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }

        const input = submitPredictionSchema.parse(req.body);
        const prediction = await submitPrediction(req.user!.userId, matchId, input);
        res.status(201).json({ prediction });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/:id/leaderboard',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }

        const leaderboard = await getLeaderboard(matchId);
        res.status(200).json({ leaderboard });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/:id/chat',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }

        const messages = await listRecentChatMessages(matchId);
        res.status(200).json({ messages });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:id/chat',
    authenticate,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }

        const { text } = sendChatSchema.parse(req.body);
        const message = await sendChatMessage(
          req.user!.userId,
          matchId,
          text,
          chatDeps,
        );
        res.status(201).json({ message });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:id/ask',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }

        const { question } = askMatchSchema.parse(req.body);
        const result = await askMatchQuestion(matchId, question, options.aiProvider);
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export const matchesRouter = createMatchesRouter();
