import { ExtraType, MatchStatus, type Ball, type Innings, type Match } from '@prisma/client';
import type { BallDto, MatchDto, MatchInningsDto } from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/errors';
import { scorePredictionsForOver } from './prediction.service';

export const DEFAULT_MAX_OVERS = 20;
export const MAX_WICKETS_PER_INNINGS = 10;

export interface DeliveryOutcome {
  runs: number;
  extras: number;
  extraType: ExtraType | null;
  wicket: boolean;
}

export interface RecordDeliveryOptions {
  maxOvers?: number;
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
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs: formatOvers(innings.legalBalls),
    runRate: calculateRunRate(innings.runs, innings.legalBalls),
  };
}

function toBallDto(ball: Ball): BallDto {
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
    createdAt: ball.createdAt.toISOString(),
  };
}

export function toMatchDto(match: Match, inningsList: Innings[]): MatchDto {
  return {
    id: match.id,
    team1: match.team1,
    team2: match.team2,
    format: match.format,
    venue: match.venue,
    scheduledAt: match.scheduledAt ? match.scheduledAt.toISOString() : null,
    tournamentName: match.tournamentName,
    oversLimit: match.oversLimit,
    status: match.status,
    currentInnings: match.currentInnings,
    tossWinner: match.tossWinner,
    tossDecision: match.tossDecision,
    isSimulated: match.isSimulated,
    createdAt: match.createdAt.toISOString(),
    updatedAt: match.updatedAt.toISOString(),
    innings: inningsList
      .slice()
      .sort((a, b) => a.inningsNumber - b.inningsNumber)
      .map(toInningsDto),
  };
}

export async function recordDelivery(
  matchId: string,
  outcome: DeliveryOutcome,
  options: RecordDeliveryOptions = {},
): Promise<RecordedDeliveryResult | null> {
  return prisma.$transaction(async (tx) => {
    // Lock the match row so concurrent writers serialize sequence numbers and innings totals.
    const lockedMatches = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;

    if (lockedMatches.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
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
        },
      });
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
      },
    });

    const updatedInnings = await tx.innings.update({
      where: { id: currentInnings.id },
      data: {
        runs: nextRuns,
        wickets: nextWickets,
        legalBalls: nextLegalBalls,
      },
    });

    let updatedMatch = match;
    const inningsFinished = isInningsComplete(nextWickets, nextLegalBalls, maxOvers);
    const overCompleted = legal && nextLegalBalls > 0 && nextLegalBalls % 6 === 0;
    let targetChased = false;

    if (match.currentInnings === 1 && inningsFinished) {
      await tx.innings.upsert({
        where: {
          matchId_inningsNumber: {
            matchId,
            inningsNumber: 2,
          },
        },
        update: {},
        create: {
          matchId,
          inningsNumber: 2,
        },
      });

      updatedMatch = await tx.match.update({
        where: { id: matchId },
        data: { currentInnings: 2 },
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
        updatedMatch = await tx.match.update({
          where: { id: matchId },
          data: { status: MatchStatus.COMPLETED },
        });
      }
    }

    if (overCompleted || inningsFinished || targetChased) {
      await scorePredictionsForOver(matchId, match.currentInnings, overNumber, tx);
    }

    const allInnings = await tx.innings.findMany({
      where: { matchId },
      orderBy: { inningsNumber: 'asc' },
    });

    return {
      ball: toBallDto(createdBall),
      match: toMatchDto(updatedMatch, allInnings),
      innings: toInningsDto(updatedInnings),
    };
  });
}

export async function getMatchById(matchId: string): Promise<MatchDto> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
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
): Promise<BallDto[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
  });

  return balls.map(toBallDto);
}
