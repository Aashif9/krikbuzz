import { Router, type Request, type Response } from 'express';
import type { HealthCheckResponse } from '@krikbuzz/types';

export const healthRouter = Router();

healthRouter.get('/', (_req: Request, res: Response<HealthCheckResponse>) => {
  res.status(200).json({ status: 'ok' });
});
