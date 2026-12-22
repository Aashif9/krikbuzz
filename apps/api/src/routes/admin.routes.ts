import { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticate } from '../middleware/authenticate';
import { authorize } from '../middleware/authorize';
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

  return router;
}
