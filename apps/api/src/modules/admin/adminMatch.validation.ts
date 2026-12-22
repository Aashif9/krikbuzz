import { z } from 'zod';

const FORMAT_VALUES = ['T20', 'ODI', 'TEST'] as const;
const TOSS_DECISION_VALUES = ['BAT', 'BOWL'] as const;

export const DEFAULT_OVERS_BY_FORMAT: Record<
  (typeof FORMAT_VALUES)[number],
  number
> = {
  T20: 20,
  ODI: 50,
  TEST: 90,
};

export const MAX_OVERS_BY_FORMAT: Record<
  (typeof FORMAT_VALUES)[number],
  number
> = {
  T20: 20,
  ODI: 50,
  TEST: 450,
};

const scheduledAtSchema = z
  .string()
  .trim()
  .min(1, 'Scheduled date/time is required')
  .refine(
    (value) => !Number.isNaN(Date.parse(value)),
    'Scheduled date/time must be a valid ISO date string',
  );

const nullableOptionalText = (maxLen: number, label: string) =>
  z
    .union([
      z
        .string()
        .trim()
        .max(maxLen, `${label} must be at most ${maxLen} characters`),
      z.null(),
    ])
    .optional()
    .transform((value) => {
      if (value === undefined) return undefined;
      if (value === null || value.length === 0) return null;
      return value;
    });

export const createAdminMatchSchema = z
  .object({
    team1: z
      .string()
      .trim()
      .min(2, 'Team 1 must be at least 2 characters')
      .max(80, 'Team 1 must be at most 80 characters'),
    team2: z
      .string()
      .trim()
      .min(2, 'Team 2 must be at least 2 characters')
      .max(80, 'Team 2 must be at most 80 characters'),
    format: z.enum(FORMAT_VALUES),
    venue: z
      .string()
      .trim()
      .min(2, 'Venue must be at least 2 characters')
      .max(160, 'Venue must be at most 160 characters'),
    scheduledAt: scheduledAtSchema,
    oversLimit: z.coerce
      .number()
      .int('Overs limit must be an integer')
      .min(1, 'Overs limit must be at least 1')
      .max(450, 'Overs limit cannot exceed 450')
      .optional(),
    tournamentName: nullableOptionalText(120, 'Tournament name'),
    tossWinner: nullableOptionalText(80, 'Toss winner'),
    tossDecision: z.enum(TOSS_DECISION_VALUES).nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.team1.toLowerCase() === data.team2.toLowerCase()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['team2'],
        message: 'Team 1 and Team 2 must be different',
      });
    }

    const maxOvers = MAX_OVERS_BY_FORMAT[data.format];
    if (data.oversLimit !== undefined && data.oversLimit > maxOvers) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['oversLimit'],
        message: `Overs limit for ${data.format} cannot exceed ${maxOvers}`,
      });
    }

    if (
      data.tossWinner &&
      data.tossWinner.toLowerCase() !== data.team1.toLowerCase() &&
      data.tossWinner.toLowerCase() !== data.team2.toLowerCase()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tossWinner'],
        message: 'Toss winner must be either Team 1 or Team 2',
      });
    }

    if (data.tossDecision && !data.tossWinner) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['tossWinner'],
        message: 'Toss winner is required when toss decision is set',
      });
    }
  });

export const updateAdminMatchSchema = z
  .object({
    team1: z
      .string()
      .trim()
      .min(2, 'Team 1 must be at least 2 characters')
      .max(80, 'Team 1 must be at most 80 characters')
      .optional(),
    team2: z
      .string()
      .trim()
      .min(2, 'Team 2 must be at least 2 characters')
      .max(80, 'Team 2 must be at most 80 characters')
      .optional(),
    format: z.enum(FORMAT_VALUES).optional(),
    venue: z
      .string()
      .trim()
      .min(2, 'Venue must be at least 2 characters')
      .max(160, 'Venue must be at most 160 characters')
      .optional(),
    scheduledAt: scheduledAtSchema.optional(),
    oversLimit: z.coerce
      .number()
      .int('Overs limit must be an integer')
      .min(1, 'Overs limit must be at least 1')
      .max(450, 'Overs limit cannot exceed 450')
      .optional(),
    tournamentName: nullableOptionalText(120, 'Tournament name'),
    tossWinner: nullableOptionalText(80, 'Toss winner'),
    tossDecision: z.enum(TOSS_DECISION_VALUES).nullable().optional(),
  })
  .strict();

export const listAdminMatchesQuerySchema = z.object({
  page: z.coerce
    .number()
    .int('page must be an integer')
    .min(1, 'page must be at least 1')
    .default(1),
  limit: z.coerce
    .number()
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(50, 'limit cannot exceed 50')
    .default(20),
});
