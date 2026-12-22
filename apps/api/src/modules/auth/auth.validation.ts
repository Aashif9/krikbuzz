import { z } from 'zod';

export const signupSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(80, 'Name must be at most 80 characters'),
    email: z
      .string()
      .trim()
      .email('Valid email address is required')
      .max(254, 'Email is too long')
      .transform((value) => value.toLowerCase()),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128, 'Password must be at most 128 characters')
      .refine((value) => value.trim().length > 0, 'Password cannot be blank'),
  })
  .strict();

export const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Valid email address is required')
    .transform((value) => value.toLowerCase()),
  password: z
    .string()
    .min(1, 'Password is required'),
});
