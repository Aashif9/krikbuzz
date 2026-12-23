import { z } from 'zod';

const PLAYER_ROLE_VALUES = [
  'BATTER',
  'BOWLER',
  'ALL_ROUNDER',
  'WICKET_KEEPER',
] as const;

const nullableText = (maxLen: number, label: string) =>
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

export const createTeamSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Team name must be at least 2 characters')
      .max(80, 'Team name must be at most 80 characters'),
    shortName: z
      .string()
      .trim()
      .min(2, 'Short name must be at least 2 characters')
      .max(10, 'Short name must be at most 10 characters')
      .transform((v) => v.toUpperCase()),
    country: z
      .string()
      .trim()
      .min(2, 'Country must be at least 2 characters')
      .max(80, 'Country must be at most 80 characters'),
    logoUrl: nullableText(300, 'Logo URL'),
  })
  .strict();

export const updateTeamSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Team name must be at least 2 characters')
      .max(80, 'Team name must be at most 80 characters')
      .optional(),
    shortName: z
      .string()
      .trim()
      .min(2, 'Short name must be at least 2 characters')
      .max(10, 'Short name must be at most 10 characters')
      .transform((v) => v.toUpperCase())
      .optional(),
    country: z
      .string()
      .trim()
      .min(2, 'Country must be at least 2 characters')
      .max(80, 'Country must be at most 80 characters')
      .optional(),
    logoUrl: nullableText(300, 'Logo URL'),
  })
  .strict();

export const createPlayerSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Player full name must be at least 2 characters')
      .max(100, 'Player full name must be at most 100 characters'),
    shortName: nullableText(30, 'Short name'),
    role: z.enum(PLAYER_ROLE_VALUES),
    battingStyle: nullableText(60, 'Batting style'),
    bowlingStyle: nullableText(60, 'Bowling style'),
  })
  .strict();

export const updatePlayerSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Player full name must be at least 2 characters')
      .max(100, 'Player full name must be at most 100 characters')
      .optional(),
    shortName: nullableText(30, 'Short name'),
    role: z.enum(PLAYER_ROLE_VALUES).optional(),
    battingStyle: nullableText(60, 'Batting style'),
    bowlingStyle: nullableText(60, 'Bowling style'),
  })
  .strict();

export const assignMatchTeamsSchema = z
  .object({
    team1Id: z.string().uuid('team1Id must be a valid UUID'),
    team2Id: z.string().uuid('team2Id must be a valid UUID'),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.team1Id === data.team2Id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['team2Id'],
        message: 'Team 1 and Team 2 must be different teams',
      });
    }
  });

export const updateMatchSquadSchema = z
  .object({
    players: z
      .array(
        z
          .object({
            playerId: z.string().uuid('playerId must be a valid UUID'),
            teamId: z.string().uuid('teamId must be a valid UUID'),
            isPlaying: z.boolean(),
            isCaptain: z.boolean().optional(),
            isWicketKeeper: z.boolean().optional(),
            battingOrder: z.coerce
              .number()
              .int('battingOrder must be an integer')
              .min(1)
              .max(15)
              .nullable()
              .optional(),
          })
          .strict(),
      )
      .max(40, 'Match squad cannot exceed 40 players'),
  })
  .strict();
