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

const EXTRA_TYPE_VALUES = ['WIDE', 'NO_BALL', 'BYE', 'LEG_BYE'] as const;

const optionalPlayerName = nullableOptionalText(80, 'Player name');

const optionalPlayerId = z
  .union([z.string().uuid('Player id must be a valid UUID'), z.null()])
  .optional();

export const recordManualBallSchema = z
  .object({
    runs: z.coerce
      .number()
      .int('Runs must be an integer')
      .min(0, 'Runs cannot be negative')
      .max(6, 'Runs on a single delivery cannot exceed 6'),
    extras: z.coerce
      .number()
      .int('Extras must be an integer')
      .min(0, 'Extras cannot be negative')
      .max(7, 'Extras cannot exceed 7')
      .default(0),
    extraType: z.enum(EXTRA_TYPE_VALUES).nullable().default(null),
    wicket: z.boolean().default(false),
    dismissalType: nullableOptionalText(60, 'Dismissal type'),
    strikerId: optionalPlayerId,
    nonStrikerId: optionalPlayerId,
    bowlerId: optionalPlayerId,
    dismissedPlayerId: optionalPlayerId,
    fielderId: optionalPlayerId,
    nextBatterId: optionalPlayerId,
    strikerName: optionalPlayerName,
    nonStrikerName: optionalPlayerName,
    bowlerName: optionalPlayerName,
    nextBatterName: optionalPlayerName,
    clientRequestId: z.string().trim().min(1).max(100).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.extraType !== null && data.extras <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['extras'],
        message: 'Extras must be at least 1 when extraType is specified',
      });
    }
    if (data.extraType === null && data.extras > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['extraType'],
        message: 'extraType is required when extras > 0',
      });
    }
  });

export const setActivePlayersSchema = z
  .object({
    strikerId: optionalPlayerId,
    nonStrikerId: optionalPlayerId,
    bowlerId: optionalPlayerId,
    strikerName: optionalPlayerName,
    nonStrikerName: optionalPlayerName,
    bowlerName: optionalPlayerName,
  })
  .strict();

export const completeAdminMatchSchema = z
  .object({
    force: z.boolean().optional(),
    resultType: z.enum(['WIN', 'TIE', 'NO_RESULT']).optional(),
    winnerTeam: nullableOptionalText(80, 'Winner team'),
    resultText: nullableOptionalText(160, 'Result description'),
  })
  .strict()
  .optional();

export const updateMatchTossSchema = z
  .object({
    tossWinner: z
      .string()
      .trim()
      .min(2, 'Toss winner is required')
      .max(80, 'Toss winner must be at most 80 characters'),
    tossDecision: z.enum(TOSS_DECISION_VALUES),
  })
  .strict();

export const correctLastBallSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3, 'Correction reason must be at least 3 characters')
      .max(200, 'Correction reason must be at most 200 characters'),
    confirmed: z.literal(true, {
      message: 'Explicit confirmation is required to correct a delivery',
    }),
    replacement: recordManualBallSchema,
  })
  .strict();
