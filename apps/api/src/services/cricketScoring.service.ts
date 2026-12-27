import { randomUUID } from 'node:crypto';
import {
  ExtraType,
  InningsStatus,
  MatchResultType,
  MatchStatus,
  Prisma,
  type Ball,
  type Innings,
  type Match,
} from '@prisma/client';
import type { BallDto, MatchDto, MatchInningsDto, WsMatchEvent } from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/errors';
import { logger } from '../utils/logger';
import { getLeaderboard, scorePredictionsForOver } from './prediction.service';

export const DEFAULT_MAX_OVERS = 20;
export const MAX_WICKETS_PER_INNINGS = 10;

export interface DeliveryOutcome {
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: boolean;
  strikerId?: string | null;
  nonStrikerId?: string | null;
  bowlerId?: string | null;
  dismissedPlayerId?: string | null;
  fielderId?: string | null;
  nextBatterId?: string | null;
  strikerName?: string | null;
  nonStrikerName?: string | null;
  bowlerName?: string | null;
  dismissalType?: string | null;
  nextBatterName?: string | null;
}

export interface RecordDeliveryOptions {
  maxOvers?: number;
  tx?: Prisma.TransactionClient;
  outboxEventType?: 'BALL_RECORDED' | 'BALL_CORRECTED';
}

export async function writeOutboxEvent(
  tx: Prisma.TransactionClient,
  aggregateId: string,
  eventType:
    | 'BALL_RECORDED'
    | 'BALL_UNDONE'
    | 'BALL_CORRECTED'
    | 'MATCH_STATE'
    | 'LEADERBOARD_UPDATED',
  payload: WsMatchEvent,
): Promise<string> {
  const eventId = randomUUID();
  const enrichedPayload = {
    ...payload,
    eventId,
  };

  await tx.outboxEvent.create({
    data: {
      id: eventId,
      aggregateId,
      eventType,
      payload: enrichedPayload as unknown as Prisma.InputJsonValue,
    },
  });

  logger.info(
    { outboxEventId: eventId, aggregateId, eventType },
    'outbox_event_created',
  );

  return eventId;
}

export interface RecordedDeliveryResult {
  ball: BallDto;
  match: MatchDto;
  innings: MatchInningsDto;
}

export function isLegalDelivery(extraType: ExtraType | null): boolean {
  // Wides and no-balls require a re-bowled delivery and do not count toward legal balls.
  return extraType !== ExtraType.WIDE && extraType !== ExtraType.NO_BALL;
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  const overs = legalBalls / 6;
  return Number((runs / overs).toFixed(2));
}

export function isInningsComplete(
  wickets: number,
  legalBalls: number,
  maxOvers: number = DEFAULT_MAX_OVERS,
): boolean {
  return wickets >= MAX_WICKETS_PER_INNINGS || legalBalls >= maxOvers * 6;
}

function toInningsDto(innings: Innings): MatchInningsDto {
  return {
    id: innings.id,
    matchId: innings.matchId,
    inningsNumber: innings.inningsNumber,
    status: innings.status,
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs: formatOvers(innings.legalBalls),
    runRate: calculateRunRate(innings.runs, innings.legalBalls),
    strikerId: innings.strikerId,
    nonStrikerId: innings.nonStrikerId,
    bowlerId: innings.bowlerId,
    strikerName: innings.strikerName,
    nonStrikerName: innings.nonStrikerName,
    bowlerName: innings.bowlerName,
  };
}

export function toBallDto(ball: Ball): BallDto {
  return {
    id: ball.id,
    matchId: ball.matchId,
    innings: ball.innings,
    seq: ball.seq,
    over: ball.over,
    ball: ball.ball,
    runs: ball.runs,
    extras: ball.extras,
    extraType: ball.extraType,
    wicket: ball.wicket,
    strikerId: ball.strikerId,
    nonStrikerId: ball.nonStrikerId,
    bowlerId: ball.bowlerId,
    dismissedPlayerId: ball.dismissedPlayerId,
    fielderId: ball.fielderId,
    strikerName: ball.strikerName,
    nonStrikerName: ball.nonStrikerName,
    bowlerName: ball.bowlerName,
    dismissalType: ball.dismissalType,
    createdAt: ball.createdAt.toISOString(),
  };
}

export type MatchWithTeamLogos = Match & {
  team1Ref?: { logoUrl: string | null } | null;
  team2Ref?: { logoUrl: string | null } | null;
};

export function toMatchDto(
  match: MatchWithTeamLogos,
  inningsList: Innings[],
): MatchDto {
  return {
    id: match.id,
    team1: match.team1,
    team2: match.team2,
    team1Id: match.team1Id,
    team2Id: match.team2Id,
    team1LogoUrl: match.team1Ref?.logoUrl ?? null,
    team2LogoUrl: match.team2Ref?.logoUrl ?? null,
    format: match.format,
    venue: match.venue,
    scheduledAt: match.scheduledAt ? match.scheduledAt.toISOString() : null,
    tournamentName: match.tournamentName,
    oversLimit: match.oversLimit,
    status: match.status,
    currentInnings: match.currentInnings,
    tossWinner: match.tossWinner,
    tossDecision: match.tossDecision,
    resultType: match.resultType,
    winnerTeam: match.winnerTeam,
    resultText: match.resultText,
    isSimulated: match.isSimulated,
    createdAt: match.createdAt.toISOString(),
    updatedAt: match.updatedAt.toISOString(),
    innings: inningsList
      .slice()
      .sort((a, b) => a.inningsNumber - b.inningsNumber)
      .map(toInningsDto),
  };
}

export function computeLimitedOversResult(
  match: Match,
  inn1: { runs: number; wickets: number } | undefined,
  inn2: { runs: number; wickets: number } | undefined,
): {
  resultType: MatchResultType;
  winnerTeam: string | null;
  resultText: string;
} {
  if (!inn1 || !inn2) {
    return {
      resultType: MatchResultType.NO_RESULT,
      winnerTeam: null,
      resultText: 'No result',
    };
  }

  let team1BatsFirst = true;
  if (match.tossWinner && match.tossDecision) {
    const team1WonToss =
      match.tossWinner.toLowerCase() === match.team1.toLowerCase();
    team1BatsFirst =
      (team1WonToss && match.tossDecision === 'BAT') ||
      (!team1WonToss && match.tossDecision === 'BOWL');
  }
  const firstBattingTeam = team1BatsFirst ? match.team1 : match.team2;
  const secondBattingTeam = team1BatsFirst ? match.team2 : match.team1;

  if (inn2.runs > inn1.runs) {
    const wicketsRemaining = Math.max(1, MAX_WICKETS_PER_INNINGS - inn2.wickets);
    return {
      resultType: MatchResultType.WIN,
      winnerTeam: secondBattingTeam,
      resultText: `${secondBattingTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`,
    };
  }

  if (inn1.runs > inn2.runs) {
    const runMargin = inn1.runs - inn2.runs;
    return {
      resultType: MatchResultType.WIN,
      winnerTeam: firstBattingTeam,
      resultText: `${firstBattingTeam} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`,
    };
  }

  return {
    resultType: MatchResultType.TIE,
    winnerTeam: null,
    resultText: 'Match tied',
  };
}

export async function recordDelivery(
  matchId: string,
  outcome: DeliveryOutcome,
  options: RecordDeliveryOptions = {},
): Promise<RecordedDeliveryResult | null> {
  const runInTx = async (tx: Prisma.TransactionClient): Promise<RecordedDeliveryResult | null> => {
    // Lock the match row so concurrent writers serialize sequence numbers and innings totals.
    const lockedMatches = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;

    if (lockedMatches.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
      },
    });

    if (!match || match.status !== MatchStatus.LIVE) {
      return null;
    }

    const maxOvers = options.maxOvers ?? match.oversLimit ?? DEFAULT_MAX_OVERS;

    let currentInnings = await tx.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: match.currentInnings,
        },
      },
    });

    if (!currentInnings) {
      currentInnings = await tx.innings.create({
        data: {
          matchId,
          inningsNumber: match.currentInnings,
          status: InningsStatus.IN_PROGRESS,
        },
      });
    } else if (currentInnings.status === InningsStatus.COMPLETED) {
      throw new AppError(
        409,
        `Innings ${currentInnings.inningsNumber} is already completed`,
      );
    }

    const latestBall = await tx.ball.findFirst({
      where: { matchId },
      orderBy: { seq: 'desc' },
      select: { seq: true },
    });

    const nextSeq = (latestBall?.seq ?? 0) + 1;
    const legal = isLegalDelivery(outcome.extraType);
    const nextLegalBalls = currentInnings.legalBalls + (legal ? 1 : 0);

    // Over numbers are 1-based; ballIndex maps 0..5 -> over 1, 6..11 -> over 2, etc.
    const ballIndex = legal ? nextLegalBalls - 1 : currentInnings.legalBalls;
    const overNumber = Math.floor(ballIndex / 6) + 1;
    const ballInOver = (ballIndex % 6) + 1;

    const nextRuns = currentInnings.runs + outcome.runs + outcome.extras;
    const nextWickets = Math.min(
      MAX_WICKETS_PER_INNINGS,
      currentInnings.wickets + (outcome.wicket ? 1 : 0),
    );

    const effectiveStrikerId =
      outcome.strikerId !== undefined
        ? outcome.strikerId
        : currentInnings.strikerId;
    const effectiveNonStrikerId =
      outcome.nonStrikerId !== undefined
        ? outcome.nonStrikerId
        : currentInnings.nonStrikerId;
    const effectiveBowlerId =
      outcome.bowlerId !== undefined
        ? outcome.bowlerId
        : currentInnings.bowlerId;

    const effectiveStriker =
      outcome.strikerName !== undefined
        ? outcome.strikerName
        : currentInnings.strikerName;
    const effectiveNonStriker =
      outcome.nonStrikerName !== undefined
        ? outcome.nonStrikerName
        : currentInnings.nonStrikerName;
    const effectiveBowler =
      outcome.bowlerName !== undefined
        ? outcome.bowlerName
        : currentInnings.bowlerName;

    const effectiveDismissedPlayerId = outcome.wicket
      ? (outcome.dismissedPlayerId ?? effectiveStrikerId ?? null)
      : null;

    const createdBall = await tx.ball.create({
      data: {
        matchId,
        innings: match.currentInnings,
        seq: nextSeq,
        over: overNumber,
        ball: ballInOver,
        runs: outcome.runs,
        extras: outcome.extras,
        extraType: outcome.extraType,
        wicket: outcome.wicket,
        strikerId: effectiveStrikerId,
        nonStrikerId: effectiveNonStrikerId,
        bowlerId: effectiveBowlerId,
        dismissedPlayerId: effectiveDismissedPlayerId,
        fielderId: outcome.wicket ? (outcome.fielderId ?? null) : null,
        strikerName: effectiveStriker,
        nonStrikerName: effectiveNonStriker,
        bowlerName: effectiveBowler,
        dismissalType: outcome.wicket ? (outcome.dismissalType ?? null) : null,
      },
    });

    const inningsFinished = isInningsComplete(nextWickets, nextLegalBalls, maxOvers);
    const overCompleted = legal && nextLegalBalls > 0 && nextLegalBalls % 6 === 0;

    let nextStrikerId = effectiveStrikerId;
    let nextNonStrikerId = effectiveNonStrikerId;
    let nextBowlerId = effectiveBowlerId;
    let nextStriker = effectiveStriker;
    let nextNonStriker = effectiveNonStriker;
    let nextBowler = effectiveBowler;

    if (outcome.wicket) {
      if (
        effectiveDismissedPlayerId !== null &&
        effectiveDismissedPlayerId === effectiveNonStrikerId
      ) {
        nextNonStrikerId = outcome.nextBatterId ?? null;
        nextNonStriker = outcome.nextBatterName ?? null;
      } else {
        nextStrikerId = outcome.nextBatterId ?? null;
        nextStriker = outcome.nextBatterName ?? null;
      }
    } else if (outcome.runs % 2 === 1) {
      [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
    }

    if (overCompleted) {
      [nextStrikerId, nextNonStrikerId] = [nextNonStrikerId, nextStrikerId];
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
      nextBowlerId = null;
      nextBowler = null;
    }

    const updatedInnings = await tx.innings.update({
      where: { id: currentInnings.id },
      data: {
        status: inningsFinished
          ? InningsStatus.COMPLETED
          : InningsStatus.IN_PROGRESS,
        runs: nextRuns,
        wickets: nextWickets,
        legalBalls: nextLegalBalls,
        strikerId: nextStrikerId,
        nonStrikerId: nextNonStrikerId,
        bowlerId: nextBowlerId,
        strikerName: nextStriker,
        nonStrikerName: nextNonStriker,
        bowlerName: nextBowler,
      },
    });

    let updatedMatch: MatchWithTeamLogos = match;
    let targetChased = false;

    if (match.currentInnings === 1 && inningsFinished) {
      await tx.innings.upsert({
        where: {
          matchId_inningsNumber: {
            matchId,
            inningsNumber: 2,
          },
        },
        update: {
          status: InningsStatus.IN_PROGRESS,
        },
        create: {
          matchId,
          inningsNumber: 2,
          status: InningsStatus.IN_PROGRESS,
        },
      });

      updatedMatch = await tx.match.update({
        where: { id: matchId },
        data: { currentInnings: 2 },
        include: {
          team1Ref: { select: { logoUrl: true } },
          team2Ref: { select: { logoUrl: true } },
        },
      });
    } else if (match.currentInnings === 2) {
      const firstInnings = await tx.innings.findUnique({
        where: {
          matchId_inningsNumber: {
            matchId,
            inningsNumber: 1,
          },
        },
      });

      targetChased = firstInnings !== null && nextRuns > firstInnings.runs;
      if (inningsFinished || targetChased) {
        if (!inningsFinished) {
          await tx.innings.update({
            where: { id: currentInnings.id },
            data: { status: InningsStatus.COMPLETED },
          });
        }
        const result = computeLimitedOversResult(
          match,
          firstInnings ?? undefined,
          { runs: nextRuns, wickets: nextWickets },
        );
        updatedMatch = await tx.match.update({
          where: { id: matchId },
          data: {
            status: MatchStatus.COMPLETED,
            resultType: result.resultType,
            winnerTeam: result.winnerTeam,
            resultText: result.resultText,
          },
          include: {
            team1Ref: { select: { logoUrl: true } },
            team2Ref: { select: { logoUrl: true } },
          },
        });
      }
    }

    let scoredCount = 0;
    if (overCompleted || inningsFinished || targetChased) {
      scoredCount = await scorePredictionsForOver(
        matchId,
        match.currentInnings,
        overNumber,
        tx,
      );
    }

    const allInnings = await tx.innings.findMany({
      where: { matchId },
      orderBy: { inningsNumber: 'asc' },
    });

    const ballDto = toBallDto(createdBall);
    const matchDto = toMatchDto(updatedMatch, allInnings);
    const inningsDto = toInningsDto(updatedInnings);

    await writeOutboxEvent(
      tx,
      matchId,
      options.outboxEventType ?? 'BALL_RECORDED',
      {
        type: 'ball',
        seq: ballDto.seq,
        matchId,
        ball: ballDto,
        match: matchDto,
      },
    );

    if (scoredCount > 0) {
      const leaderboard = await getLeaderboard(matchId, tx);
      await writeOutboxEvent(tx, matchId, 'LEADERBOARD_UPDATED', {
        type: 'leaderboard',
        matchId,
        leaderboard,
      });
    }

    return {
      ball: ballDto,
      match: matchDto,
      innings: inningsDto,
    };
  };

  if (options.tx) {
    return runInTx(options.tx);
  }
  return prisma.$transaction(runInTx);
}

export async function getMatchById(matchId: string): Promise<MatchDto> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      team1Ref: { select: { logoUrl: true } },
      team2Ref: { select: { logoUrl: true } },
      innings: {
        orderBy: { inningsNumber: 'asc' },
      },
    },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  return toMatchDto(match, match.innings);
}

export async function listMatches(): Promise<MatchDto[]> {
  const matches = await prisma.match.findMany({
    include: {
      team1Ref: { select: { logoUrl: true } },
      team2Ref: { select: { logoUrl: true } },
      innings: {
        orderBy: { inningsNumber: 'asc' },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  return matches.map((match) => toMatchDto(match, match.innings));
}

export async function getBallsSince(
  matchId: string,
  sinceSeq: number,
  options: { limit?: number } = {},
): Promise<BallDto[]> {
  if (options.limit !== undefined && options.limit > 0) {
    const recentBalls = await prisma.ball.findMany({
      where: {
        matchId,
        seq: { gt: sinceSeq },
      },
      orderBy: { seq: 'desc' },
      take: options.limit,
    });

    if (recentBalls.length === 0) {
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!match) {
        throw new AppError(404, 'Match not found');
      }
      return [];
    }

    return recentBalls.reverse().map(toBallDto);
  }

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
  });

  if (balls.length === 0) {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!match) {
      throw new AppError(404, 'Match not found');
    }
    return [];
  }

  return balls.map(toBallDto);
}

export async function undoLastDelivery(
  matchId: string,
  options: { tx?: Prisma.TransactionClient } = {},
): Promise<{ undoneSeq: number; match: MatchDto }> {
  const runInTx = async (tx: Prisma.TransactionClient) => {
    const lockedMatches = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;

    if (lockedMatches.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
    });

    if (!match) {
      throw new AppError(404, 'Match not found');
    }

    if (match.isSimulated) {
      throw new AppError(409, 'Cannot manually undo deliveries on a simulated match');
    }

    const latestBall = await tx.ball.findFirst({
      where: { matchId },
      orderBy: { seq: 'desc' },
    });

    if (!latestBall) {
      throw new AppError(409, 'No deliveries to undo');
    }

    await tx.ballCommentary.deleteMany({
      where: { matchId, seq: latestBall.seq },
    });

    await tx.ball.delete({
      where: { id: latestBall.id },
    });

    const remainingInningsBalls = await tx.ball.findMany({
      where: { matchId, innings: latestBall.innings },
      orderBy: { seq: 'asc' },
    });

    let runs = 0;
    let wickets = 0;
    let legalBalls = 0;
    for (const item of remainingInningsBalls) {
      runs += item.runs + item.extras;
      if (item.wicket) {
        wickets = Math.min(MAX_WICKETS_PER_INNINGS, wickets + 1);
      }
      if (isLegalDelivery(item.extraType)) {
        legalBalls += 1;
      }
    }

    // Clear prediction scores for the affected over if undoing reopened it.
    let clearedScoresCount = 0;
    const legalInOver = remainingInningsBalls.filter(
      (item) => item.over === latestBall.over && isLegalDelivery(item.extraType),
    ).length;
    if (legalInOver < 6 && !isInningsComplete(wickets, legalBalls, match.oversLimit)) {
      const deletedScores = await tx.predictionScore.deleteMany({
        where: {
          prediction: {
            matchId,
            innings: latestBall.innings,
            over: latestBall.over,
          },
        },
      });
      clearedScoresCount = deletedScores.count;
    }

    await tx.innings.update({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: latestBall.innings,
        },
      },
      data: {
        status: InningsStatus.IN_PROGRESS,
        runs,
        wickets,
        legalBalls,
        strikerId: latestBall.strikerId,
        nonStrikerId: latestBall.nonStrikerId,
        bowlerId: latestBall.bowlerId,
        strikerName: latestBall.strikerName,
        nonStrikerName: latestBall.nonStrikerName,
        bowlerName: latestBall.bowlerName,
      },
    });

    const updatedMatch = await tx.match.update({
      where: { id: matchId },
      data: {
        status: MatchStatus.LIVE,
        currentInnings: latestBall.innings,
        resultType: null,
        winnerTeam: null,
        resultText: null,
      },
      include: {
        team1Ref: { select: { logoUrl: true } },
        team2Ref: { select: { logoUrl: true } },
      },
    });

    const allInnings = await tx.innings.findMany({
      where: { matchId },
      orderBy: { inningsNumber: 'asc' },
    });

    const matchDto = toMatchDto(updatedMatch, allInnings);

    await writeOutboxEvent(tx, matchId, 'BALL_UNDONE', {
      type: 'ball_undone',
      matchId,
      undoneSeq: latestBall.seq,
      match: matchDto,
    });

    if (clearedScoresCount > 0) {
      const leaderboard = await getLeaderboard(matchId, tx);
      await writeOutboxEvent(tx, matchId, 'LEADERBOARD_UPDATED', {
        type: 'leaderboard',
        matchId,
        leaderboard,
      });
    }

    return {
      undoneSeq: latestBall.seq,
      match: matchDto,
    };
  };

  if (options.tx) {
    return runInTx(options.tx);
  }
  return prisma.$transaction(runInTx);
}
