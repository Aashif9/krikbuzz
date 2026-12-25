import { Router, type NextFunction, type Request, type Response } from 'express';
import { env } from '../config/env';
import { authenticate } from '../middleware/authenticate';
import { loginSchema, signupSchema } from '../modules/auth/auth.validation';
import * as authService from '../services/auth.service';
import {
  InMemorySlidingWindowRateLimiter,
  type SlidingWindowRateLimiter,
} from '../services/rateLimiter.service';
import { AppError } from '../utils/errors';

export interface AuthRouterOptions {
  rateLimiter?: SlidingWindowRateLimiter;
  loginMaxAttempts?: number;
  signupMaxAttempts?: number;
  windowMs?: number;
}

const DEFAULT_AUTH_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_LOGIN_MAX_ATTEMPTS = 10;
const DEFAULT_SIGNUP_MAX_ATTEMPTS = 5;
const DEFAULT_ME_WINDOW_MS = 60 * 1000;
const DEFAULT_ME_MAX_ATTEMPTS = 30;

async function enforceAuthRateLimit(
  rateLimiter: SlidingWindowRateLimiter,
  key: string,
  limit: number,
  windowMs: number,
  res: Response,
): Promise<void> {
  const result = await rateLimiter.consume(key, limit, windowMs);
  if (!result.allowed) {
    const retryAfterSeconds = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    throw new AppError(
      429,
      'Too many authentication attempts. Please try again later.',
    );
  }
}

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const router = Router();
  const rateLimiter = options.rateLimiter ?? new InMemorySlidingWindowRateLimiter();
  const windowMs = options.windowMs ?? DEFAULT_AUTH_WINDOW_MS;
  const loginMax =
    options.loginMaxAttempts ??
    (env.nodeEnv === 'test' ? 100 : DEFAULT_LOGIN_MAX_ATTEMPTS);
  const signupMax =
    options.signupMaxAttempts ??
    (env.nodeEnv === 'test' ? 100 : DEFAULT_SIGNUP_MAX_ATTEMPTS);

  router.post(
    '/signup',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const clientIp = req.ip || 'unknown';
        await enforceAuthRateLimit(
          rateLimiter,
          `auth:signup:${clientIp}`,
          signupMax,
          windowMs,
          res,
        );
        const input = signupSchema.parse(req.body);
        const result = await authService.signup(input);
        res.status(201).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/login',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const clientIp = req.ip || 'unknown';
        await enforceAuthRateLimit(
          rateLimiter,
          `auth:login:${clientIp}`,
          loginMax,
          windowMs,
          res,
        );
        const input = loginSchema.parse(req.body);
        const result = await authService.login(input);
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/me',
    authenticate,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const rateKey = `auth:me:${req.user?.userId ?? req.ip ?? 'unknown'}`;
        await enforceAuthRateLimit(
          rateLimiter,
          rateKey,
          DEFAULT_ME_MAX_ATTEMPTS,
          DEFAULT_ME_WINDOW_MS,
          res,
        );
        const user = await authService.getUserById(req.user!.userId);
        res.status(200).json({ user });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}

export const authRouter = createAuthRouter();
