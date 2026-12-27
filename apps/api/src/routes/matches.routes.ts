import { Router, type NextFunction, type Request, type Response } from 'express';
import { MatchStatus } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';
import { askMatchSchema } from '../modules/ai/ask.validation';
import { getChatQuerySchema, sendChatSchema } from '../modules/chat/chat.validation';
import {
  simulateMatchBodySchema,
  simulateMatchParamsSchema,
} from '../modules/matches/simulate.validation';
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
import type { CommentaryService } from '../services/commentary.service';
import {
  getBallsSince,
  getMatchById,
  listMatches,
} from '../services/cricketScoring.service';
import type { BallEventPublisher } from '../services/eventPublisher.service';
import {
  DEMO_MATCH_ID,
  ensureDemoMatch,
  MatchSimulator,
} from '../services/matchSimulator.service';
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
  limit: z.coerce
    .number()
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(500, 'limit cannot exceed 500')
    .optional(),
});

const commentaryQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(500, 'limit cannot exceed 500')
    .optional(),
});

export interface MatchesRouterOptions {
  chatDeps?: SendChatDependencies;
  aiProvider?: AiProvider;
  voiceCommentaryService?: VoiceCommentaryService;
  simulator?: MatchSimulator;
  simulators?: Map<string, MatchSimulator>;
  publisher?: BallEventPublisher;
  commentaryService?: CommentaryService;
  redisUrl?: string;
}

export function createMatchesRouter(options: MatchesRouterOptions = {}): Router {
  const router = Router();
  const chatDeps: SendChatDependencies = options.chatDeps ?? {
    rateLimiter: new InMemorySlidingWindowRateLimiter(),
  };
  const voiceService =
    options.voiceCommentaryService ?? new VoiceCommentaryService();
  const simulators = options.simulators ?? new Map<string, MatchSimulator>();
  if (options.simulator && !simulators.has(options.simulator.getMatchId())) {
    simulators.set(options.simulator.getMatchId(), options.simulator);
  }
  const startingSimulators = new Set<string>();

  router.get('/', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      let matches = await listMatches();
      if (!matches.some((m) => m.id === DEMO_MATCH_ID)) {
        await ensureDemoMatch({ resetIfCompleted: true });
        matches = await listMatches();
      }
      const demoSimulator = simulators.get(DEMO_MATCH_ID);
      if (demoSimulator && !demoSimulator.isRunning()) {
        void demoSimulator.start().catch(() => undefined);
      }
      res.status(200).json({ matches });
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const match = await getMatchById(matchId);
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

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

        const { since, limit } = sinceQuerySchema.parse(req.query);
        const balls = await getBallsSince(matchId, since, { limit });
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

        const { limit } = commentaryQuerySchema.parse(req.query);
        const rows = limit
          ? (
              await prisma.ballCommentary.findMany({
                where: { matchId },
                orderBy: { seq: 'desc' },
                take: limit,
              })
            ).reverse()
          : await prisma.ballCommentary.findMany({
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
    '/:id/voice-commentary/fallback/audio',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const audio = await voiceService.getFallbackAudio();
        if (!audio) {
          throw new AppError(404, 'Fallback voice commentary audio not found');
        }
        res.setHeader('Content-Type', audio.mimeType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.status(200).send(audio.data);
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

  router.post(
    '/:id/simulate',
    authenticate,
    authorize('ADMIN'),
    async (req: Request, res: Response, next: NextFunction) => {
      let matchId: string | undefined;
      try {
        const params = simulateMatchParamsSchema.parse({
          id: req.params.id,
        });
        matchId = params.id;
        const body = simulateMatchBodySchema.parse(req.body ?? {});

        if (startingSimulators.has(matchId)) {
          throw new AppError(
            409,
            `Simulator start is already in progress for match "${matchId}"`,
          );
        }
        startingSimulators.add(matchId);

        if (matchId === DEMO_MATCH_ID) {
          await ensureDemoMatch();
        }

        const match = await prisma.match.findUnique({
          where: { id: matchId },
          select: { id: true, status: true, isSimulated: true },
        });

        if (!match) {
          throw new AppError(404, 'Match not found');
        }
        if (match.status === MatchStatus.COMPLETED) {
          throw new AppError(409, 'Completed matches cannot be simulated');
        }
        if (match.status !== MatchStatus.LIVE) {
          throw new AppError(
            409,
            'Match must be LIVE before starting simulation',
          );
        }
        if (!match.isSimulated) {
          throw new AppError(409, 'Match is not configured for simulation');
        }

        const existing = simulators.get(matchId);
        if (existing?.isRunning()) {
          throw new AppError(
            409,
            `Simulator is already running for match "${matchId}"`,
          );
        }

        const canReuseExisting =
          existing &&
          (existing === options.simulator ||
            (body.intervalMs === undefined && body.maxOvers === undefined));

        const targetSimulator = canReuseExisting
          ? existing
          : new MatchSimulator({
              matchId,
              intervalMs: body.intervalMs,
              maxOvers: body.maxOvers,
              publisher: options.publisher,
              commentaryService: options.commentaryService,
              redisUrl: options.redisUrl ?? env.redisUrl,
            });
        simulators.set(matchId, targetSimulator);

        const started = await targetSimulator.start();
        if (!started) {
          throw new AppError(
            409,
            `Simulator is already running for match "${matchId}" on another instance`,
          );
        }

        res.status(200).json({
          matchId: targetSimulator.getMatchId(),
          running: targetSimulator.isRunning(),
          started: true,
        });
      } catch (error) {
        next(error);
      } finally {
        if (matchId) {
          startingSimulators.delete(matchId);
        }
      }
    },
  );

  return router;
}

export const matchesRouter = createMatchesRouter();
