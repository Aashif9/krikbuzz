import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';
import { askMatchSchema } from '../modules/ai/ask.validation';
import { getChatQuerySchema, sendChatSchema } from '../modules/chat/chat.validation';
import {
  getPredictionsQuerySchema,
  getPredictionStatusQuerySchema,
  submitPredictionSchema,
} from '../modules/predictions/prediction.validation';
import type { AiProvider } from '../services/aiProvider.service';
import { askMatchQuestion } from '../services/askMatch.service';
import {
  listRecentChatMessages,
  sendChatMessage,
  type SendChatDependencies,
} from '../services/chat.service';
import { getBallsSince, listMatches } from '../services/cricketScoring.service';
import { prisma } from '../config/prisma';
import {
  getFanPredictionsForMatch,
  getLeaderboard,
  getPredictionOverStatus,
  submitPrediction,
} from '../services/prediction.service';
import { InMemorySlidingWindowRateLimiter } from '../services/rateLimiter.service';
import { getMatchScorecard } from '../services/scorecard.service';
import { VoiceCommentaryService } from '../services/voiceCommentary.service';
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
  voiceCommentaryService?: VoiceCommentaryService;
}

export function createMatchesRouter(options: MatchesRouterOptions = {}): Router {
  const router = Router();
  const chatDeps: SendChatDependencies = options.chatDeps ?? {
    rateLimiter: new InMemorySlidingWindowRateLimiter(),
  };
  const voiceService =
    options.voiceCommentaryService ?? new VoiceCommentaryService();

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

  router.get(
    '/:id/voice-commentary',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const voiceCommentaries = await voiceService.listForMatch(matchId);
        res.status(200).json({ voiceCommentaries });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/:id/voice-commentary/:innings/:seq/audio',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        const innings = Number.parseInt(req.params.innings ?? '', 10);
        const seq = Number.parseInt(req.params.seq ?? '', 10);
        if (
          !matchId ||
          !Number.isInteger(innings) ||
          innings < 1 ||
          !Number.isInteger(seq) ||
          seq < 1
        ) {
          throw new AppError(400, 'Invalid voice commentary parameters');
        }

        const audio = await voiceService.getAudio(matchId, innings, seq);
        if (!audio) {
          throw new AppError(404, 'Voice commentary audio not found');
        }

        res.setHeader('Content-Type', audio.mimeType);
        res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
        res.status(200).send(audio.data);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/:id/predictions',
    authenticate,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }

        const filters = getPredictionsQuerySchema.parse(req.query);
        const predictions = await getFanPredictionsForMatch(
          req.user!.userId,
          matchId,
          filters,
        );
        res.status(200).json({ predictions });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/:id/predictions/status',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }

        const { innings, over } = getPredictionStatusQuerySchema.parse(req.query);
        const status = await getPredictionOverStatus(matchId, innings, over);
        res.status(200).json(status);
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

        const { limit } = getChatQuerySchema.parse(req.query);
        const messages = await listRecentChatMessages(matchId, limit);
        res.status(200).json({ messages });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/:id/chat',
    authenticate,
    authorize('FAN'),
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

        const rateKey = `ask:${req.user?.userId ?? req.ip ?? 'anonymous'}`;
        const rateResult = await chatDeps.rateLimiter.consume(rateKey, 12, 60_000);
        if (!rateResult.allowed) {
          throw new AppError(
            429,
            'Too many questions asked. Please wait a moment before asking again.',
          );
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
