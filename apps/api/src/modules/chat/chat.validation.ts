import { z } from 'zod';

export const sendChatSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Chat message cannot be empty')
    .max(280, 'Chat message must be at most 280 characters'),
});
