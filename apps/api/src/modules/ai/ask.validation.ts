import { z } from 'zod';

export const askMatchSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, 'Question must be at least 3 characters')
    .max(300, 'Question must be at most 300 characters'),
});
