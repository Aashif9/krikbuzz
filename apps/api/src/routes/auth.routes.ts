import { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticate } from '../middleware/authenticate';
import { loginSchema, signupSchema } from '../modules/auth/auth.validation';
import * as authService from '../services/auth.service';

export const authRouter = Router();

authRouter.post(
  '/signup',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input = signupSchema.parse(req.body);
      const result = await authService.signup(input);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  },
);

authRouter.post(
  '/login',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const input = loginSchema.parse(req.body);
      const result = await authService.login(input);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  },
);

authRouter.get(
  '/me',
  authenticate,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = await authService.getUserById(req.user!.userId);
      res.status(200).json({ user });
    } catch (error) {
      next(error);
    }
  },
);
