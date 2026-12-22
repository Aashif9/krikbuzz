import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@krikbuzz/types';
import { env } from '../config/env';
import { AppError } from '../utils/errors';

interface JwtPayload {
  sub?: unknown;
  email?: unknown;
  role?: unknown;
}

function isUserRole(value: unknown): value is UserRole {
  return value === 'FAN' || value === 'ADMIN';
}

export function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new AppError(401, 'Authentication required'));
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next(new AppError(401, 'Authentication required'));
    return;
  }

  try {
    const decoded = jwt.verify(token, env.jwtSecret) as JwtPayload;
    if (
      typeof decoded.sub !== 'string' ||
      typeof decoded.email !== 'string' ||
      !isUserRole(decoded.role)
    ) {
      next(new AppError(401, 'Invalid or expired token'));
      return;
    }

    req.user = {
      userId: decoded.sub,
      email: decoded.email,
      role: decoded.role,
    };
    next();
  } catch {
    next(new AppError(401, 'Invalid or expired token'));
  }
}
