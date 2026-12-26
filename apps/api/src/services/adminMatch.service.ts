import { createHash } from 'node:crypto';
import {
  ExtraType,
  InningsStatus,
  MatchResultType,
  MatchStatus,
  type MatchFormat,
  type Prisma,
  type TossDecision,
} from '@prisma/client';
import type {
  AdminDashboardResponse,
  AdminMatchesResponse,
  CompleteMatchRequest,
  CorrectLastBallRequest,
  CorrectLastBallResponse,
  CreateAdminMatchRequest,
  MatchAuditLogDto,
  MatchDto,
  RecordManualBallRequest,
  RecordManualBallResponse,
  SetActivePlayersRequest,
  UndoLastBallResponse,
  UpdateAdminMatchRequest,
  UpdateMatchTossRequest,
} from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import {
  DEFAULT_OVERS_BY_FORMAT,
  MAX_OVERS_BY_FORMAT,
} from '../modules/admin/adminMatch.validation';
import type { CommentaryService } from './commentary.service';
import {
  computeLimitedOversResult,
  getMatchById,
  isInningsComplete,
  recordDelivery,
  toMatchDto,
  undoLastDelivery,
  writeOutboxEvent,
} from './cricketScoring.service';
import type { BallEventPublisher } from './eventPublisher.service';
import type { MatchSimulator } from './matchSimulator.service';
import {
  getLeaderboard,
  scoreAllUnscoredOversInInnings,
} from './prediction.service';
import { resolveInningsTeams } from './scorecard.service';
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

async function publishMatchState(
  publisher: BallEventPublisher | undefined,
  match: MatchDto,
): Promise<void> {
  if (!publisher) return;
  await publisher.publish(match.id, {
    type: 'match_state',
    matchId: match.id,
    match,
  });
}

export async function startAdminMatch(
  matchId: string,
  publisher?: BallEventPublisher,
): Promise<MatchDto> {
  const match = await prisma.$transaction(async (tx) => {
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
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
    });

    return toMatchDto(updated, updated.innings);
  });

  await publishMatchState(publisher, match);
  return match;
}

interface CanonicalManualBallPayload {
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: boolean;
  dismissalType: string | null;
  strikerId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  dismissedPlayerId: string | null;
  fielderId: string | null;
  nextBatterId: string | null;
  strikerName: string | null;
  nonStrikerName: string | null;
  bowlerName: string | null;
  nextBatterName: string | null;
}

function buildCanonicalBallPayload(
  input: RecordManualBallRequest,
): CanonicalManualBallPayload {
  return {
    runs: input.runs,
    extras: input.extras ?? 0,
    extraType: (input.extraType ?? null) as ExtraType | null,
    wicket: input.wicket ?? false,
    dismissalType: input.dismissalType ?? null,
    strikerId: input.strikerId ?? null,
    nonStrikerId: input.nonStrikerId ?? null,
    bowlerId: input.bowlerId ?? null,
    dismissedPlayerId: input.dismissedPlayerId ?? null,
    fielderId: input.fielderId ?? null,
    nextBatterId: input.nextBatterId ?? null,
    strikerName: input.strikerName ?? null,
    nonStrikerName: input.nonStrikerName ?? null,
    bowlerName: input.bowlerName ?? null,
    nextBatterName: input.nextBatterName ?? null,
  };
}

function hashCanonicalBallPayload(payload: CanonicalManualBallPayload): string {
  const orderedKeys = Object.keys(payload).sort();
  const serialized = JSON.stringify(payload, orderedKeys);
  return createHash('sha256').update(serialized).digest('hex');
}

async function writeAuditLog(
  tx: Prisma.TransactionClient,
  matchId: string,
  adminId: string | undefined,
  action: string,
  details: string,
): Promise<void> {
  await tx.matchAuditLog.create({
    data: {
      matchId,
      adminId: adminId ?? null,
      action,
      details,
    },
  });
}

export async function getAdminDashboard(): Promise<AdminDashboardResponse> {
  const [
    totalMatches,
    upcomingMatches,
    liveMatches,
    completedMatches,
    totalTeams,
    totalPlayers,
    recentMatches,
  ] = await Promise.all([
    prisma.match.count(),
    prisma.match.count({ where: { status: MatchStatus.UPCOMING } }),
    prisma.match.count({ where: { status: MatchStatus.LIVE } }),
    prisma.match.count({ where: { status: MatchStatus.COMPLETED } }),
    prisma.team.count(),
    prisma.player.count(),
    prisma.match.findMany({
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 6,
    }),
  ]);

  return {
    counts: {
      totalMatches,
      upcomingMatches,
      liveMatches,
      completedMatches,
      totalTeams,
      totalPlayers,
    },
    recentMatches: recentMatches.map((m) => toMatchDto(m, m.innings)),
  };
}

export async function completeAdminMatch(
  matchId: string,
  simulator?: MatchSimulator,
  options: CompleteMatchRequest = {},
  adminId?: string,
  publisher?: BallEventPublisher,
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
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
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

    const inn1 = existing.innings.find((i) => i.inningsNumber === 1);
    const inn2 = existing.innings.find((i) => i.inningsNumber === 2);

    if (!options.force) {
      const inn2Complete =
        inn2 !== undefined &&
        (isInningsComplete(inn2.wickets, inn2.legalBalls, existing.oversLimit) ||
          (inn1 !== undefined && inn2.runs > inn1.runs));

      if (!inn2Complete) {
        throw new AppError(
          409,
          'Match has not reached a valid completion state; pass force=true to end early',
        );
      }
    }

    const computed = computeLimitedOversResult(existing, inn1, inn2);
    const nextResultType = (options.resultType ??
      computed.resultType) as MatchResultType;
    let nextWinnerTeam: string | null = null;
    if (nextResultType === MatchResultType.WIN) {
      const candidateWinner = options.winnerTeam ?? computed.winnerTeam;
      if (!candidateWinner) {
        throw new AppError(
          400,
          'winnerTeam is required when resultType is WIN',
        );
      }
      nextWinnerTeam = resolveTossWinner(
        candidateWinner,
        existing.team1,
        existing.team2,
      ) ?? null;
    }

    const nextResultText =
      options.resultText?.trim() ||
      (nextResultType === MatchResultType.NO_RESULT
        ? 'No result'
        : nextResultType === MatchResultType.TIE
          ? 'Match tied'
          : computed.resultText);

    await tx.innings.updateMany({
      where: { matchId, status: InningsStatus.IN_PROGRESS },
      data: { status: InningsStatus.COMPLETED },
    });

    const scored1 = await scoreAllUnscoredOversInInnings(matchId, 1, tx);
    const scored2 = await scoreAllUnscoredOversInInnings(matchId, 2, tx);
    if (scored1 + scored2 > 0) {
      const leaderboard = await getLeaderboard(matchId, tx);
      await writeOutboxEvent(tx, matchId, 'LEADERBOARD_UPDATED', {
        type: 'leaderboard',
        matchId,
        leaderboard,
      });
    }

    const updated = await tx.match.update({
      where: { id: matchId },
      data: {
        status: MatchStatus.COMPLETED,
        resultType: nextResultType,
        winnerTeam: nextWinnerTeam,
        resultText: nextResultText,
      },
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
    });

    await writeAuditLog(
      tx,
      matchId,
      adminId,
      'COMPLETE_MATCH',
      `${nextResultType}: ${nextResultText}${options.force ? ' (forced)' : ''}`,
    );

    return toMatchDto(updated, updated.innings);
  });

  if (simulator && simulator.getMatchId() === matchId && simulator.isRunning()) {
    await simulator.stop();
  }

  await publishMatchState(publisher, result);
  return result;
}

export async function updateMatchToss(
  matchId: string,
  input: UpdateMatchTossRequest,
  adminId?: string,
  publisher?: BallEventPublisher,
): Promise<MatchDto> {
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });
    if (!match) {
      throw new AppError(404, 'Match not found');
    }
    if (match.status === MatchStatus.COMPLETED) {
      throw new AppError(409, 'Cannot update toss on a completed match');
    }

    const ballCount = await tx.ball.count({ where: { matchId } });
    if (ballCount > 0) {
      throw new AppError(
        409,
        'Cannot change toss after deliveries have been bowled',
      );
    }

    const resolvedWinner = resolveTossWinner(
      input.tossWinner,
      match.team1,
      match.team2,
    );
    if (!resolvedWinner) {
      throw new AppError(400, 'Toss winner must be either Team 1 or Team 2');
    }

    const updated = await tx.match.update({
      where: { id: matchId },
      data: {
        tossWinner: resolvedWinner,
        tossDecision: input.tossDecision as TossDecision,
      },
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });

    await writeAuditLog(
      tx,
      matchId,
      adminId,
      'UPDATE_TOSS',
      `${resolvedWinner} won toss and elected to ${input.tossDecision}`,
    );

    return toMatchDto(updated, updated.innings);
  });

  await publishMatchState(publisher, result);
  return result;
}

export async function completeCurrentInnings(
  matchId: string,
  adminId?: string,
  publisher?: BallEventPublisher,
): Promise<MatchDto> {
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
      },
    });
    if (!match) {
      throw new AppError(404, 'Match not found');
    }
    if (match.status !== MatchStatus.LIVE) {
      throw new AppError(409, 'Only LIVE matches can complete an innings');
    }
    if (match.isSimulated) {
      throw new AppError(409, 'Cannot manually control innings on a simulated match');
    }

    const currentInnings = await tx.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: match.currentInnings,
        },
      },
    });

    if (!currentInnings || currentInnings.status !== InningsStatus.IN_PROGRESS) {
      throw new AppError(
        409,
        `Innings ${match.currentInnings} is not currently in progress`,
      );
    }

    await tx.innings.update({
      where: { id: currentInnings.id },
      data: { status: InningsStatus.COMPLETED },
    });

    const scoredCount = await scoreAllUnscoredOversInInnings(
      matchId,
      match.currentInnings,
      tx,
    );
    if (scoredCount > 0) {
      const leaderboard = await getLeaderboard(matchId, tx);
      await writeOutboxEvent(tx, matchId, 'LEADERBOARD_UPDATED', {
        type: 'leaderboard',
        matchId,
        leaderboard,
      });
    }

    await writeAuditLog(
      tx,
      matchId,
      adminId,
      'COMPLETE_INNINGS',
      `Completed innings ${match.currentInnings} at ${currentInnings.runs}/${currentInnings.wickets}`,
    );

    const allInnings = await tx.innings.findMany({
      where: { matchId },
      orderBy: { inningsNumber: 'asc' },
    });

    return toMatchDto(match, allInnings);
  });

  await publishMatchState(publisher, result);
  return result;
}

export async function startNextInnings(
  matchId: string,
  adminId?: string,
  publisher?: BallEventPublisher,
): Promise<MatchDto> {
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });
    if (!match) {
      throw new AppError(404, 'Match not found');
    }
    if (match.status !== MatchStatus.LIVE) {
      throw new AppError(409, 'Match must be LIVE to start the next innings');
    }
    if (match.isSimulated) {
      throw new AppError(409, 'Cannot manually control innings on a simulated match');
    }
    if (match.format === 'TEST') {
      throw new AppError(
        400,
        'Multi-day Test innings transitions are not supported; only 2-innings limited-overs matches are supported',
      );
    }

    const activeInnings = match.innings.filter(
      (inn) => inn.status === InningsStatus.IN_PROGRESS,
    );
    if (activeInnings.length > 0) {
      throw new AppError(
        409,
        `Cannot start next innings while innings ${activeInnings[0]!.inningsNumber} is still IN_PROGRESS`,
      );
    }

    const inn1 = match.innings.find((inn) => inn.inningsNumber === 1);
    if (!inn1 || inn1.status !== InningsStatus.COMPLETED) {
      throw new AppError(
        409,
        'Innings 1 must be completed before starting Innings 2',
      );
    }

    if (match.currentInnings >= 2) {
      throw new AppError(
        409,
        `Limited-overs ${match.format} matches support at most 2 innings`,
      );
    }

    await tx.innings.upsert({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: 2,
        },
      },
      update: { status: InningsStatus.IN_PROGRESS },
      create: {
        matchId,
        inningsNumber: 2,
        status: InningsStatus.IN_PROGRESS,
      },
    });

    const updatedMatch = await tx.match.update({
      where: { id: matchId },
      data: { currentInnings: 2 },
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });

    await writeAuditLog(
      tx,
      matchId,
      adminId,
      'START_INNINGS',
      'Started innings 2',
    );

    return toMatchDto(updatedMatch, updatedMatch.innings);
  });

  await publishMatchState(publisher, result);
  return result;
}

export interface ManualScoringDependencies {
  publisher?: BallEventPublisher;
  commentaryService?: CommentaryService;
}

async function resolveAndValidatePlayerSelections(
  matchId: string,
  inningsNumber: number,
  selections: {
    strikerId?: string | null;
    nonStrikerId?: string | null;
    bowlerId?: string | null;
    dismissedPlayerId?: string | null;
    fielderId?: string | null;
    nextBatterId?: string | null;
  },
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<Map<string, string>> {
  const ids = [
    selections.strikerId,
    selections.nonStrikerId,
    selections.bowlerId,
    selections.dismissedPlayerId,
    selections.fielderId,
    selections.nextBatterId,
  ].filter((id): id is string => typeof id === 'string' && id.length > 0);

  const namesById = new Map<string, string>();
  if (ids.length === 0) {
    return namesById;
  }

  if (
    selections.strikerId &&
    selections.nonStrikerId &&
    selections.strikerId === selections.nonStrikerId
  ) {
    throw new AppError(400, 'Striker and non-striker must be different players');
  }

  const match = await db.match.findUnique({
    where: { id: matchId },
    include: {
      matchPlayers: {
        include: { player: true },
      },
    },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const { battingTeamId, bowlingTeamId } = resolveInningsTeams(
    match,
    inningsNumber,
  );
  const byPlayerId = new Map(
    match.matchPlayers.map((mp) => [mp.playerId, mp]),
  );

  const checkPlayer = (
    playerId: string | null | undefined,
    expectedTeamId: string | null,
    roleLabel: string,
  ) => {
    if (!playerId) return;
    const mp = byPlayerId.get(playerId);
    if (!mp) {
      throw new AppError(
        400,
        `${roleLabel} is not registered in this match squad`,
      );
    }
    if (!mp.isPlaying) {
      throw new AppError(
        400,
        `${roleLabel} is not in the Playing XI for this match`,
      );
    }
    if (expectedTeamId && mp.teamId !== expectedTeamId) {
      throw new AppError(
        400,
        `${roleLabel} does not belong to the correct team for innings ${inningsNumber}`,
      );
    }
    namesById.set(playerId, mp.player.fullName);
  };

  checkPlayer(selections.strikerId, battingTeamId, 'Striker');
  checkPlayer(selections.nonStrikerId, battingTeamId, 'Non-striker');
  checkPlayer(selections.nextBatterId, battingTeamId, 'Next batter');
  checkPlayer(selections.dismissedPlayerId, battingTeamId, 'Dismissed batter');
  checkPlayer(selections.bowlerId, bowlingTeamId, 'Bowler');
  checkPlayer(selections.fielderId, bowlingTeamId, 'Fielder');

  return namesById;
}

export async function setActivePlayers(
  matchId: string,
  input: SetActivePlayersRequest,
  publisher?: BallEventPublisher,
): Promise<MatchDto> {
  const preMatch = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      innings: { orderBy: { inningsNumber: 'asc' } },
    },
  });
  if (!preMatch) {
    throw new AppError(404, 'Match not found');
  }
  if (preMatch.status !== MatchStatus.LIVE) {
    throw new AppError(409, 'Active players can only be updated on a LIVE match');
  }
  if (preMatch.isSimulated) {
    throw new AppError(409, 'Cannot manually set players on a simulated match');
  }

  const currentInnings = preMatch.innings.find(
    (inn) => inn.inningsNumber === preMatch.currentInnings,
  );
  const nextStrikerId =
    input.strikerId !== undefined
      ? input.strikerId
      : (currentInnings?.strikerId ?? null);
  const nextNonStrikerId =
    input.nonStrikerId !== undefined
      ? input.nonStrikerId
      : (currentInnings?.nonStrikerId ?? null);
  const nextBowlerId =
    input.bowlerId !== undefined
      ? input.bowlerId
      : (currentInnings?.bowlerId ?? null);

  const playerNames = await resolveAndValidatePlayerSelections(
    matchId,
    preMatch.currentInnings,
    {
      strikerId: nextStrikerId,
      nonStrikerId: nextNonStrikerId,
      bowlerId: nextBowlerId,
    },
  );

  const updated = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
      },
    });

    if (!match) {
      throw new AppError(404, 'Match not found');
    }
    if (match.status !== MatchStatus.LIVE) {
      throw new AppError(409, 'Active players can only be updated on a LIVE match');
    }
    if (match.isSimulated) {
      throw new AppError(409, 'Cannot manually set players on a simulated match');
    }

    const existingInnings = await tx.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: match.currentInnings,
        },
      },
    });

    const resolvedStrikerName =
      nextStrikerId && playerNames.has(nextStrikerId)
        ? playerNames.get(nextStrikerId)!
        : input.strikerName !== undefined
          ? input.strikerName
          : (existingInnings?.strikerName ?? null);

    const resolvedNonStrikerName =
      nextNonStrikerId && playerNames.has(nextNonStrikerId)
        ? playerNames.get(nextNonStrikerId)!
        : input.nonStrikerName !== undefined
          ? input.nonStrikerName
          : (existingInnings?.nonStrikerName ?? null);

    const resolvedBowlerName =
      nextBowlerId && playerNames.has(nextBowlerId)
        ? playerNames.get(nextBowlerId)!
        : input.bowlerName !== undefined
          ? input.bowlerName
          : (existingInnings?.bowlerName ?? null);

    await tx.innings.upsert({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: match.currentInnings,
        },
      },
      update: {
        strikerId: nextStrikerId,
        nonStrikerId: nextNonStrikerId,
        bowlerId: nextBowlerId,
        strikerName: resolvedStrikerName,
        nonStrikerName: resolvedNonStrikerName,
        bowlerName: resolvedBowlerName,
      },
      create: {
        matchId,
        inningsNumber: match.currentInnings,
        strikerId: nextStrikerId,
        nonStrikerId: nextNonStrikerId,
        bowlerId: nextBowlerId,
        strikerName: resolvedStrikerName,
        nonStrikerName: resolvedNonStrikerName,
        bowlerName: resolvedBowlerName,
      },
    });

    const allInnings = await tx.innings.findMany({
      where: { matchId },
      orderBy: { inningsNumber: 'asc' },
    });

    return toMatchDto(match, allInnings);
  });

  await publishMatchState(publisher, updated);
  return updated;
}

export async function recordManualBall(
  matchId: string,
  input: RecordManualBallRequest,
  deps: ManualScoringDependencies = {},
  adminId?: string,
): Promise<RecordManualBallResponse> {
  const idempotencyKey = input.clientRequestId?.trim() || undefined;
  const effectiveAdminId = adminId ?? 'system';
  const canonicalPayload = buildCanonicalBallPayload(input);
  const requestHash = idempotencyKey
    ? hashCanonicalBallPayload(canonicalPayload)
    : undefined;

  const txOutcome = await prisma.$transaction(async (tx) => {
    // Lock the match row so concurrent retries serialize before checking or inserting idempotency records.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
      select: { id: true, status: true, isSimulated: true, currentInnings: true },
    });

    if (!match) {
      throw new AppError(404, 'Match not found');
    }
    if (match.isSimulated) {
      throw new AppError(409, 'Simulated matches cannot be scored manually');
    }
    if (match.status !== MatchStatus.LIVE) {
      throw new AppError(
        409,
        `Match must be LIVE for manual scoring (current status: ${match.status})`,
      );
    }

    if (idempotencyKey && requestHash) {
      const existing = await tx.manualBallIdempotency.findUnique({
        where: {
          matchId_adminId_idempotencyKey: {
            matchId,
            adminId: effectiveAdminId,
            idempotencyKey,
          },
        },
      });

      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new AppError(
            409,
            'Idempotency key has already been used with a different payload',
          );
        }

        return {
          result: existing.responsePayload as unknown as RecordManualBallResponse,
          isReplay: true,
        };
      }
    }

    const playerNames = await resolveAndValidatePlayerSelections(
      matchId,
      match.currentInnings,
      {
        strikerId: input.strikerId,
        nonStrikerId: input.nonStrikerId,
        bowlerId: input.bowlerId,
        dismissedPlayerId: input.dismissedPlayerId,
        fielderId: input.fielderId,
        nextBatterId: input.nextBatterId,
      },
      tx,
    );

    const result = await recordDelivery(
      matchId,
      {
        runs: input.runs,
        extras: input.extras ?? 0,
        extraType: (input.extraType ?? null) as ExtraType | null,
        wicket: input.wicket ?? false,
        dismissalType: input.dismissalType ?? null,
        strikerId: input.strikerId,
        nonStrikerId: input.nonStrikerId,
        bowlerId: input.bowlerId,
        dismissedPlayerId: input.dismissedPlayerId,
        fielderId: input.fielderId,
        nextBatterId: input.nextBatterId,
        strikerName:
          input.strikerId && playerNames.has(input.strikerId)
            ? playerNames.get(input.strikerId)!
            : input.strikerName,
        nonStrikerName:
          input.nonStrikerId && playerNames.has(input.nonStrikerId)
            ? playerNames.get(input.nonStrikerId)!
            : input.nonStrikerName,
        bowlerName:
          input.bowlerId && playerNames.has(input.bowlerId)
            ? playerNames.get(input.bowlerId)!
            : input.bowlerName,
        nextBatterName:
          input.nextBatterId && playerNames.has(input.nextBatterId)
            ? playerNames.get(input.nextBatterId)!
            : input.nextBatterName,
      },
      { tx },
    );

    if (!result) {
      throw new AppError(409, 'Match is no longer LIVE');
    }

    if (idempotencyKey && requestHash) {
      await tx.manualBallIdempotency.create({
        data: {
          matchId,
          adminId: effectiveAdminId,
          idempotencyKey,
          requestHash,
          requestPayload: canonicalPayload as unknown as Prisma.InputJsonValue,
          responsePayload: result as unknown as Prisma.InputJsonValue,
        },
      });
    }

    return { result, isReplay: false };
  });

  if (!txOutcome.isReplay && deps.commentaryService) {
    void deps.commentaryService
      .generateAndPublishForBall(matchId, txOutcome.result.ball, {
        inningsCompleted: txOutcome.result.innings.status === 'COMPLETED',
        matchCompleted: txOutcome.result.match.status === 'COMPLETED',
      })
      .catch((error) => {
        console.error('Manual ball commentary generation failed:', error);
      });
  }

  return txOutcome.result;
}

export async function undoManualBall(
  matchId: string,
  _deps: ManualScoringDependencies = {},
  adminId?: string,
): Promise<UndoLastBallResponse> {
  const result = await prisma.$transaction(async (tx) => {
    const undone = await undoLastDelivery(matchId, { tx });

    await writeAuditLog(
      tx,
      matchId,
      adminId,
      'UNDO_BALL',
      `Undid delivery #${undone.undoneSeq}`,
    );

    return undone;
  });

  return result;
}

export async function correctLastBall(
  matchId: string,
  input: CorrectLastBallRequest,
  deps: ManualScoringDependencies = {},
  adminId?: string,
): Promise<CorrectLastBallResponse> {
  const rep = input.replacement;
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, status: true, isSimulated: true, currentInnings: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }
  if (match.isSimulated) {
    throw new AppError(409, 'Simulated matches cannot be corrected manually');
  }

  const playerNames = await resolveAndValidatePlayerSelections(
    matchId,
    match.currentInnings,
    {
      strikerId: rep.strikerId,
      nonStrikerId: rep.nonStrikerId,
      bowlerId: rep.bowlerId,
      dismissedPlayerId: rep.dismissedPlayerId,
      fielderId: rep.fielderId,
      nextBatterId: rep.nextBatterId,
    },
  );

  const corrected = await prisma.$transaction(async (tx) => {
    const undone = await undoLastDelivery(matchId, { tx });

    const recorded = await recordDelivery(
      matchId,
      {
        runs: rep.runs,
        extras: rep.extras ?? 0,
        extraType: (rep.extraType ?? null) as ExtraType | null,
        wicket: rep.wicket ?? false,
        dismissalType: rep.dismissalType ?? null,
        strikerId: rep.strikerId,
        nonStrikerId: rep.nonStrikerId,
        bowlerId: rep.bowlerId,
        dismissedPlayerId: rep.dismissedPlayerId,
        fielderId: rep.fielderId,
        nextBatterId: rep.nextBatterId,
        strikerName:
          rep.strikerId && playerNames.has(rep.strikerId)
            ? playerNames.get(rep.strikerId)!
            : rep.strikerName,
        nonStrikerName:
          rep.nonStrikerId && playerNames.has(rep.nonStrikerId)
            ? playerNames.get(rep.nonStrikerId)!
            : rep.nonStrikerName,
        bowlerName:
          rep.bowlerId && playerNames.has(rep.bowlerId)
            ? playerNames.get(rep.bowlerId)!
            : rep.bowlerName,
        nextBatterName:
          rep.nextBatterId && playerNames.has(rep.nextBatterId)
            ? playerNames.get(rep.nextBatterId)!
            : rep.nextBatterName,
      },
      { tx, outboxEventType: 'BALL_CORRECTED' },
    );

    if (!recorded) {
      throw new AppError(409, 'Match is no longer LIVE');
    }

    await writeAuditLog(
      tx,
      matchId,
      adminId,
      'CORRECT_BALL',
      `Corrected delivery #${undone.undoneSeq} -> #${recorded.ball.seq}: ${input.reason}`,
    );

    return {
      undoneSeq: undone.undoneSeq,
      ball: recorded.ball,
      match: recorded.match,
      innings: recorded.innings,
    };
  });

  if (deps.commentaryService) {
    void deps.commentaryService
      .generateAndPublishForBall(matchId, corrected.ball, {
        inningsCompleted: corrected.innings.status === 'COMPLETED',
        matchCompleted: corrected.match.status === 'COMPLETED',
      })
      .catch((error) => {
        console.error('Corrected ball commentary generation failed:', error);
      });
  }

  return corrected;
}

export async function getMatchAuditLogs(
  matchId: string,
): Promise<MatchAuditLogDto[]> {
  const logs = await prisma.matchAuditLog.findMany({
    where: { matchId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });

  return logs.map((log) => ({
    id: log.id,
    matchId: log.matchId,
    adminId: log.adminId,
    action: log.action,
    details: log.details,
    createdAt: log.createdAt.toISOString(),
  }));
}
