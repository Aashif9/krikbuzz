import { MatchStatus, type MatchFormat, type TossDecision } from '@prisma/client';
import type {
  AdminMatchesResponse,
  CreateAdminMatchRequest,
  MatchDto,
  UpdateAdminMatchRequest,
} from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import {
  DEFAULT_OVERS_BY_FORMAT,
  MAX_OVERS_BY_FORMAT,
} from '../modules/admin/adminMatch.validation';
import { getMatchById, toMatchDto } from './cricketScoring.service';
import type { MatchSimulator } from './matchSimulator.service';
import { AppError } from '../utils/errors';

function resolveTossWinner(
  rawWinner: string | null | undefined,
  team1: string,
  team2: string,
): string | null | undefined {
  if (rawWinner === undefined) {
    return undefined;
  }
  if (rawWinner === null) {
    return null;
  }
  if (rawWinner.toLowerCase() === team1.toLowerCase()) {
    return team1;
  }
  if (rawWinner.toLowerCase() === team2.toLowerCase()) {
    return team2;
  }
  throw new AppError(400, 'Toss winner must be either Team 1 or Team 2');
}

export async function createAdminMatch(
  input: CreateAdminMatchRequest,
): Promise<MatchDto> {
  const format = input.format as MatchFormat;
  const oversLimit = input.oversLimit ?? DEFAULT_OVERS_BY_FORMAT[format];
  const tossWinner =
    resolveTossWinner(input.tossWinner, input.team1, input.team2) ?? null;
  const tossDecision = tossWinner
    ? ((input.tossDecision as TossDecision | null | undefined) ?? null)
    : null;

  const created = await prisma.match.create({
    data: {
      team1: input.team1,
      team2: input.team2,
      format,
      venue: input.venue,
      scheduledAt: new Date(input.scheduledAt),
      tournamentName: input.tournamentName ?? null,
      oversLimit,
      status: MatchStatus.UPCOMING,
      currentInnings: 1,
      tossWinner,
      tossDecision,
      isSimulated: false,
    },
    include: {
      innings: {
        orderBy: { inningsNumber: 'asc' },
      },
    },
  });

  return toMatchDto(created, created.innings);
}

export async function listAdminMatches(
  page: number,
  limit: number,
): Promise<AdminMatchesResponse> {
  const skip = (page - 1) * limit;

  const [total, matches] = await Promise.all([
    prisma.match.count(),
    prisma.match.findMany({
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
  ]);

  return {
    matches: matches.map((match) => toMatchDto(match, match.innings)),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getAdminMatch(matchId: string): Promise<MatchDto> {
  return getMatchById(matchId);
}

export async function updateAdminMatch(
  matchId: string,
  input: UpdateAdminMatchRequest,
): Promise<MatchDto> {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const existing = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
    });

    if (!existing) {
      throw new AppError(404, 'Match not found');
    }

    if (existing.status === MatchStatus.COMPLETED) {
      throw new AppError(409, 'Completed matches cannot be edited');
    }

    if (existing.status === MatchStatus.LIVE) {
      const touchesStructuralField =
        input.team1 !== undefined ||
        input.team2 !== undefined ||
        input.format !== undefined ||
        input.oversLimit !== undefined ||
        input.scheduledAt !== undefined;

      if (touchesStructuralField) {
        throw new AppError(
          409,
          'Cannot modify teams, format, overs limit, or schedule of a live match',
        );
      }
    }

    const nextTeam1 = input.team1 ?? existing.team1;
    const nextTeam2 = input.team2 ?? existing.team2;
    if (nextTeam1.toLowerCase() === nextTeam2.toLowerCase()) {
      throw new AppError(400, 'Team 1 and Team 2 must be different');
    }

    const nextFormat = (input.format ?? existing.format) as MatchFormat;
    const nextOversLimit = input.oversLimit ?? existing.oversLimit;
    const maxOvers = MAX_OVERS_BY_FORMAT[nextFormat];
    if (nextOversLimit > maxOvers) {
      throw new AppError(
        400,
        `Overs limit for ${nextFormat} cannot exceed ${maxOvers}`,
      );
    }

    const nextTossWinner =
      input.tossWinner !== undefined
        ? resolveTossWinner(input.tossWinner, nextTeam1, nextTeam2) ?? null
        : existing.tossWinner;
    const nextTossDecision =
      nextTossWinner === null
        ? null
        : input.tossDecision !== undefined
          ? (input.tossDecision as TossDecision | null)
          : existing.tossDecision;

    if (nextTossDecision && !nextTossWinner) {
      throw new AppError(
        400,
        'Toss winner is required when toss decision is set',
      );
    }

    const updated = await tx.match.update({
      where: { id: matchId },
      data: {
        team1: nextTeam1,
        team2: nextTeam2,
        format: nextFormat,
        venue: input.venue ?? existing.venue,
        scheduledAt:
          input.scheduledAt !== undefined
            ? new Date(input.scheduledAt)
            : existing.scheduledAt,
        tournamentName:
          input.tournamentName !== undefined
            ? input.tournamentName
            : existing.tournamentName,
        oversLimit: nextOversLimit,
        tossWinner: nextTossWinner,
        tossDecision: nextTossDecision,
      },
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
    });

    return toMatchDto(updated, updated.innings);
  });
}

export async function startAdminMatch(matchId: string): Promise<MatchDto> {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const existing = await tx.match.findUnique({
      where: { id: matchId },
    });

    if (!existing) {
      throw new AppError(404, 'Match not found');
    }

    if (existing.status !== MatchStatus.UPCOMING) {
      throw new AppError(
        409,
        `Only UPCOMING matches can be started (current status: ${existing.status})`,
      );
    }

    // Preserve any existing innings record via upsert rather than overwriting.
    await tx.innings.upsert({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: existing.currentInnings,
        },
      },
      update: {},
      create: {
        matchId,
        inningsNumber: existing.currentInnings,
      },
    });

    const updated = await tx.match.update({
      where: { id: matchId },
      data: {
        status: MatchStatus.LIVE,
      },
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
    });

    return toMatchDto(updated, updated.innings);
  });
}

export async function completeAdminMatch(
  matchId: string,
  simulator?: MatchSimulator,
): Promise<MatchDto> {
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const existing = await tx.match.findUnique({
      where: { id: matchId },
    });

    if (!existing) {
      throw new AppError(404, 'Match not found');
    }

    if (existing.status !== MatchStatus.LIVE) {
      throw new AppError(
        409,
        `Only LIVE matches can be completed (current status: ${existing.status})`,
      );
    }

    const updated = await tx.match.update({
      where: { id: matchId },
      data: {
        status: MatchStatus.COMPLETED,
      },
      include: {
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
    });

    return toMatchDto(updated, updated.innings);
  });

  if (simulator && simulator.getMatchId() === matchId && simulator.isRunning()) {
    await simulator.stop();
  }

  return result;
}
