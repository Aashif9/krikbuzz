import { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';
import {
  createAdminMatchSchema,
  listAdminMatchesQuerySchema,
  updateAdminMatchSchema,
} from '../modules/admin/adminMatch.validation';
import {
  completeAdminMatch,
  createAdminMatch,
  getAdminMatch,
  listAdminMatches,
  startAdminMatch,
  updateAdminMatch,
} from '../services/adminMatch.service';
import type { MatchSimulator } from '../services/matchSimulator.service';
import { AppError } from '../utils/errors';

export function createAdminRouter(simulator?: MatchSimulator): Router {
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
        const match = await startAdminMatch(matchId);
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
        const match = await completeAdminMatch(matchId, simulator);
        res.status(200).json({ match });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
