import { Router, type NextFunction, type Request, type Response } from 'express';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/errors';

export const flagsRouter = Router();

flagsRouter.get('/', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const flags = await prisma.countryFlag.findMany({
      select: {
        id: true,
        name: true,
        code: true,
        mimeType: true,
      },
      orderBy: { name: 'asc' },
    });

    res.status(200).json({
      flags: flags.map((flag) => ({
        ...flag,
        imageUrl: `/api/flags/${flag.id}/image`,
      })),
    });
  } catch (error) {
    next(error);
  }
});

flagsRouter.get(
  '/:key/image',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawKey = req.params.key?.trim();
      if (!rawKey) {
        throw new AppError(400, 'Flag id, code, or name is required');
      }

      const flag = await prisma.countryFlag.findFirst({
        where: {
          OR: [
            { id: rawKey.toLowerCase() },
            { code: rawKey.toUpperCase() },
            { name: { equals: rawKey, mode: 'insensitive' } },
          ],
        },
        select: {
          mimeType: true,
          data: true,
        },
      });

      if (!flag) {
        throw new AppError(404, 'Country flag not found');
      }

      res.setHeader('Content-Type', flag.mimeType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.status(200).send(Buffer.from(flag.data));
    } catch (error) {
      next(error);
    }
  },
);
