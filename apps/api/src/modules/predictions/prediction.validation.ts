import { z } from 'zod';

export const submitPredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  // Over numbers are 1-based across API, database, and frontend (1..20).
  over: z.number().int().min(1).max(20),
  bucket: z.enum(['0-5', '6-10', '11+']),
});
