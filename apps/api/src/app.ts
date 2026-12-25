import cors from 'cors';
import express, { type Express } from 'express';
import { env } from './config/env';
import { errorHandler } from './middleware/errorHandler';
import { createApiRouter, type ApiRouterOptions } from './routes';
import { AppError } from './utils/errors';

export interface CreateAppOptions extends ApiRouterOptions {
  allowedOrigins?: string[];
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  // Trust only the immediate reverse proxy hop (Render) so req.ip reflects client IP
  // without trusting arbitrary user-supplied X-Forwarded-For chains.
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (env.nodeEnv === 'production' || req.secure) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }
    next();
  });

  const allowedOrigins = (options.allowedOrigins ?? env.corsOrigins)
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  app.use(
    cors({
      origin(requestOrigin, callback) {
        if (!requestOrigin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.includes(requestOrigin)) {
          callback(null, true);
          return;
        }
        callback(new AppError(403, 'Origin not allowed by CORS'));
      },
      credentials: true,
    }),
  );
  app.use(express.json());

  app.use('/api', createApiRouter(options));

  app.use(errorHandler);

  return app;
}

export const app = createApp();
