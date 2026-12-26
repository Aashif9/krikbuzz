import { z } from 'zod';

export const simulateMatchParamsSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, 'Match id is required')
    .max(120, 'Match id must be at most 120 characters')
    .regex(
      /^[a-zA-Z0-9_-]+$/,
      'Match id may only contain letters, numbers, hyphens, and underscores',
    ),
});

export const simulateMatchBodySchema = z
  .object({
    intervalMs: z.coerce
      .number()
      .int('intervalMs must be an integer')
      .min(50, 'intervalMs must be at least 50')
      .max(60000, 'intervalMs cannot exceed 60000')
      .optional(),
    maxOvers: z.coerce
      .number()
      .int('maxOvers must be an integer')
      .min(1, 'maxOvers must be at least 1')
      .max(450, 'maxOvers cannot exceed 450')
      .optional(),
  })
  .strict();

export type SimulateMatchBodyInput = z.infer<typeof simulateMatchBodySchema>;
