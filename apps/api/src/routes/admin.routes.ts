import { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';
import {
  completeAdminMatchSchema,
  correctLastBallSchema,
  createAdminMatchSchema,
  listAdminMatchesQuerySchema,
  recordManualBallSchema,
  setActivePlayersSchema,
  updateAdminMatchSchema,
  updateMatchTossSchema,
} from '../modules/admin/adminMatch.validation';
import {
  completeAdminMatch,
  completeCurrentInnings,
  correctLastBall,
  createAdminMatch,
  getAdminDashboard,
  getAdminMatch,
  getMatchAuditLogs,
  listAdminMatches,
  recordManualBall,
  setActivePlayers,
  startAdminMatch,
  startNextInnings,
  undoManualBall,
  updateAdminMatch,
  updateMatchToss,
  type ManualScoringDependencies,
} from '../services/adminMatch.service';
import {
  assignMatchTeamsSchema,
  createPlayerSchema,
  createTeamSchema,
  updateMatchSquadSchema,
  updatePlayerSchema,
  updateTeamSchema,
} from '../modules/admin/teamPlayer.validation';
import {
  assignMatchTeams,
  createPlayer,
  createTeam,
  deletePlayer,
  deleteTeam,
  getMatchSquad,
  getPlayerById,
  getTeamById,
  listPlayersByTeam,
  listTeams,
  updateMatchSquad,
  updatePlayer,
  updateTeam,
} from '../services/teamPlayer.service';
import { updateAiSettingsSchema } from '../modules/admin/aiControl.validation';
import {
  sharedAiControlService,
  type AiControlService,
} from '../services/aiControl.service';
import { sharedAiWorkloadManager } from '../services/aiWorkloadManager.service';
import type { MatchSimulator } from '../services/matchSimulator.service';
import {
  getOutboxDiagnostics,
  type OutboxWorker,
} from '../services/outboxWorker.service';
import type { VoiceCommentaryService } from '../services/voiceCommentary.service';
import { AppError } from '../utils/errors';

export interface AdminRouterOptions extends ManualScoringDependencies {
  simulator?: MatchSimulator;
  outboxWorker?: OutboxWorker;
  aiControlService?: AiControlService;
  voiceCommentaryService?: VoiceCommentaryService;
}

export function createAdminRouter(
  options: AdminRouterOptions | MatchSimulator = {},
): Router {
  const resolved: AdminRouterOptions =
    'getMatchId' in options && typeof options.getMatchId === 'function'
      ? { simulator: options }
      : (options as AdminRouterOptions);

  const {
    simulator,
    publisher,
    commentaryService,
    outboxWorker,
    aiControlService = sharedAiControlService,
    voiceCommentaryService,
  } = resolved;
  const router = Router();

  router.use(authenticate, authorize('ADMIN'));

  router.get('/simulator', (_req: Request, res: Response, next: NextFunction) => {
    try {
      if (!simulator) {
        throw new AppError(503, 'Simulator controller is not available');
      }
      res.status(200).json({
        matchId: simulator.getMatchId(),
        running: simulator.isRunning(),
      });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    '/simulator/start',
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        if (!simulator) {
          throw new AppError(503, 'Simulator controller is not available');
        }
        const started = await simulator.start();
        res.status(200).json({
          matchId: simulator.getMatchId(),
          running: simulator.isRunning(),
          started,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/simulator/stop',
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        if (!simulator) {
          throw new AppError(503, 'Simulator controller is not available');
        }
        await simulator.stop();
        res.status(200).json({
          matchId: simulator.getMatchId(),
          running: simulator.isRunning(),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/dashboard',
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const dashboard = await getAdminDashboard();
        res.status(200).json(dashboard);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/matches',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const input = createAdminMatchSchema.parse(req.body);
        const match = await createAdminMatch(input);
        res.status(201).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/matches',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { page, limit } = listAdminMatchesQuerySchema.parse(req.query);
        const result = await listAdminMatches(page, limit);
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/matches/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const match = await getAdminMatch(matchId);
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/matches/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const input = updateAdminMatchSchema.parse(req.body);
        const match = await updateAdminMatch(matchId, input);
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/matches/:id/start',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const match = await startAdminMatch(matchId, publisher);
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/matches/:id/complete',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const body =
          req.body && Object.keys(req.body).length > 0
            ? completeAdminMatchSchema.parse(req.body)
            : undefined;
        const match = await completeAdminMatch(
          matchId,
          simulator,
          body ?? {},
          req.user?.userId,
          publisher,
        );
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/matches/:id/toss',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) throw new AppError(400, 'Match id is required');
        const input = updateMatchTossSchema.parse(req.body);
        const match = await updateMatchToss(
          matchId,
          input,
          req.user?.userId,
          publisher,
        );
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/matches/:id/innings/complete',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) throw new AppError(400, 'Match id is required');
        const match = await completeCurrentInnings(
          matchId,
          req.user?.userId,
          publisher,
        );
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/matches/:id/innings/start',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) throw new AppError(400, 'Match id is required');
        const match = await startNextInnings(
          matchId,
          req.user?.userId,
          publisher,
        );
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/matches/:id/players',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const input = setActivePlayersSchema.parse(req.body);
        const match = await setActivePlayers(matchId, input, publisher);
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/matches/:id/balls',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const headerIdempotencyKey = req.header('idempotency-key')?.trim();
        if (req.header('idempotency-key') !== undefined && !headerIdempotencyKey) {
          throw new AppError(400, 'Idempotency-Key header cannot be empty');
        }
        if (headerIdempotencyKey && headerIdempotencyKey.length > 100) {
          throw new AppError(
            400,
            'Idempotency-Key header must be at most 100 characters',
          );
        }

        const input = recordManualBallSchema.parse(req.body);
        if (
          headerIdempotencyKey &&
          input.clientRequestId &&
          headerIdempotencyKey !== input.clientRequestId
        ) {
          throw new AppError(
            400,
            'Conflicting idempotency key between Idempotency-Key header and clientRequestId',
          );
        }

        const effectiveInput =
          headerIdempotencyKey && !input.clientRequestId
            ? { ...input, clientRequestId: headerIdempotencyKey }
            : input;

        const result = await recordManualBall(
          matchId,
          effectiveInput,
          {
            publisher,
            commentaryService,
          },
          req.user?.userId,
        );
        res.status(201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    '/matches/:id/balls/last',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const result = await undoManualBall(
          matchId,
          { publisher },
          req.user?.userId,
        );
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/matches/:id/balls/correct',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const input = correctLastBallSchema.parse(req.body);
        const result = await correctLastBall(
          matchId,
          input,
          { publisher, commentaryService },
          req.user?.userId,
        );
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/matches/:id/audit',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) {
          throw new AppError(400, 'Match id is required');
        }
        const logs = await getMatchAuditLogs(matchId);
        res.status(200).json({ logs });
      } catch (error) {
        next(error);
      }
    },
  );

  // Team management
  router.post(
    '/teams',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const input = createTeamSchema.parse(req.body);
        const team = await createTeam(input);
        res.status(201).json({ team });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get('/teams', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const teams = await listTeams();
      res.status(200).json({ teams });
    } catch (error) {
      next(error);
    }
  });

  router.get(
    '/teams/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const teamId = req.params.id?.trim();
        if (!teamId) throw new AppError(400, 'Team id is required');
        const team = await getTeamById(teamId);
        res.status(200).json({ team });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/teams/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const teamId = req.params.id?.trim();
        if (!teamId) throw new AppError(400, 'Team id is required');
        const input = updateTeamSchema.parse(req.body);
        const team = await updateTeam(teamId, input);
        res.status(200).json({ team });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    '/teams/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const teamId = req.params.id?.trim();
        if (!teamId) throw new AppError(400, 'Team id is required');
        await deleteTeam(teamId);
        res.status(204).send();
      } catch (error) {
        next(error);
      }
    },
  );

  // Player management
  router.post(
    '/teams/:teamId/players',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const teamId = req.params.teamId?.trim();
        if (!teamId) throw new AppError(400, 'Team id is required');
        const input = createPlayerSchema.parse(req.body);
        const player = await createPlayer(teamId, input);
        res.status(201).json({ player });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/teams/:teamId/players',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const teamId = req.params.teamId?.trim();
        if (!teamId) throw new AppError(400, 'Team id is required');
        const players = await listPlayersByTeam(teamId);
        res.status(200).json({ players });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/players/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const playerId = req.params.id?.trim();
        if (!playerId) throw new AppError(400, 'Player id is required');
        const player = await getPlayerById(playerId);
        res.status(200).json({ player });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/players/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const playerId = req.params.id?.trim();
        if (!playerId) throw new AppError(400, 'Player id is required');
        const input = updatePlayerSchema.parse(req.body);
        const player = await updatePlayer(playerId, input);
        res.status(200).json({ player });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    '/players/:id',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const playerId = req.params.id?.trim();
        if (!playerId) throw new AppError(400, 'Player id is required');
        await deletePlayer(playerId);
        res.status(204).send();
      } catch (error) {
        next(error);
      }
    },
  );

  // Match team assignment & squad
  router.patch(
    '/matches/:id/teams',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) throw new AppError(400, 'Match id is required');
        const input = assignMatchTeamsSchema.parse(req.body);
        const match = await assignMatchTeams(matchId, input);
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/matches/:id/squad',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) throw new AppError(400, 'Match id is required');
        const squad = await getMatchSquad(matchId);
        res.status(200).json(squad);
      } catch (error) {
        next(error);
      }
    },
  );

  router.put(
    '/matches/:id/squad',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const matchId = req.params.id?.trim();
        if (!matchId) throw new AppError(400, 'Match id is required');
        const input = updateMatchSquadSchema.parse(req.body);
        const squad = await updateMatchSquad(matchId, input);
        res.status(200).json(squad);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/outbox/diagnostics',
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const diagnostics = await getOutboxDiagnostics(outboxWorker);
        res.status(200).json(diagnostics);
      } catch (error) {
        next(error);
      }
    },
  );

  // AI Control Centre
  router.get(
    '/ai/settings',
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const settings = await aiControlService.getSettings({ bypassCache: true });
        res.status(200).json({ settings });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    '/ai/settings',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const input = updateAiSettingsSchema.parse(req.body);
        const settings = await aiControlService.updateSettings(
          input,
          req.user?.userId,
        );
        if (!settings.masterEnabled) {
          sharedAiWorkloadManager.cancelQueuedTasks('COMMENTARY');
          sharedAiWorkloadManager.cancelQueuedTasks('SUMMARY');
          voiceCommentaryService?.cancelQueued();
        } else if (!settings.voiceEnabled) {
          voiceCommentaryService?.cancelQueued();
        }
        res.status(200).json({ settings });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/ai/status',
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const ttsMetrics = voiceCommentaryService
          ? await voiceCommentaryService.getMetricsSnapshot()
          : {
              requests: 0,
              successes: 0,
              failures: 0,
              audioCount: 0,
              storageStatus: 'OK' as const,
              lastSuccessAt: null,
              lastError: null,
              lastErrorAt: null,
            };
        const status = await aiControlService.getStatus(ttsMetrics);
        res.status(200).json(status);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/ai/metrics',
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const ttsMetrics = voiceCommentaryService
          ? await voiceCommentaryService.getMetricsSnapshot()
          : {
              requests: 0,
              successes: 0,
              failures: 0,
              audioCount: 0,
              storageStatus: 'OK' as const,
              lastSuccessAt: null,
              lastError: null,
              lastErrorAt: null,
            };
        const metrics = aiControlService.getMetrics(ttsMetrics);
        res.status(200).json(metrics);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/ai/audit',
    async (_req: Request, res: Response, next: NextFunction) => {
      try {
        const logs = await aiControlService.listAuditLogs();
        res.status(200).json({ logs });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
