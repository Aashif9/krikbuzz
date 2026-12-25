import { z } from 'zod';

export const submitPredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  // Over numbers are 1-based across API, database, and frontend; service enforces match.oversLimit.
  over: z.number().int().min(1).max(50),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export const getPredictionsQuerySchema = z.object({
  innings: z.coerce.number().int().min(1).max(2).optional(),
  over: z.coerce.number().int().min(1).max(50).optional(),
});

export const getPredictionStatusQuerySchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(1).max(50),
});
