import cors from 'cors';
import express, { type Express } from 'express';
import { env } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { createApiRouter, type ApiRouterOptions } from './routes';

export function createApp(options: ApiRouterOptions = {}): Express {
  const app = express();

  app.use(
    cors({
      origin: env.corsOrigin.split(',').map((origin) => origin.trim()),
      credentials: true,
    }),
  );
  app.use(express.json());

  app.use('/api', createApiRouter(options));

  app.use(errorHandler);

  return app;
}

export const app = createApp();
