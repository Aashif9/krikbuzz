import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { UserRole } from '@krikbuzz/types';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/errors';

interface JwtPayload {
  sub?: unknown;
  email?: unknown;
  role?: unknown;
}

function isUserRole(value: unknown): value is UserRole {
  return value === 'FAN' || value === 'ADMIN';
}

export async function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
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

  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(token, env.jwtSecret, {
      algorithms: ['HS256'],
    }) as JwtPayload;
  } catch {
    next(new AppError(401, 'Invalid or expired token'));
    return;
  }

  if (
    typeof decoded.sub !== 'string' ||
    decoded.sub.trim().length === 0 ||
    typeof decoded.email !== 'string' ||
    !isUserRole(decoded.role)
  ) {
    next(new AppError(401, 'Invalid or expired token'));
    return;
  }

  try {
    // Re-read role and existence from PostgreSQL so deleted or demoted users cannot retain stale JWT privileges.
    const user = await prisma.user.findUnique({
      where: { id: decoded.sub },
      select: { id: true, email: true, role: true },
    });

    if (!user) {
      next(new AppError(401, 'Invalid or expired token'));
      return;
    }

    req.user = {
      userId: user.id,
      email: user.email,
      role: user.role,
    };
    next();
  } catch (error) {
    next(error);
  }
}
