import { InningsStatus, MatchStatus, Prisma } from '@prisma/client';
import type {
  LeaderboardEntryDto,
  PredictionBucket,
  PredictionDto,
  PredictionOverStatusResponse,
  PredictionStatus,
  PredictionWithStatusDto,
  SubmitPredictionRequest,
} from '@krikbuzz/types';
import { prisma } from '../config/prisma';
import { AppError } from '../utils/errors';

const BUCKET_ORDER: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

export function computeBucket(totalRuns: number): PredictionBucket {
  if (totalRuns <= 5) {
    return '0-5';
  }
  if (totalRuns <= 10) {
    return '6-10';
  }
  return '11+';
}

export function computePredictionPoints(
  predicted: PredictionBucket,
  actual: PredictionBucket,
): number {
  const predictedIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(actual);
  const distance = Math.abs(predictedIdx - actualIdx);

  if (distance === 0) {
    return 10;
  }
  if (distance === 1) {
    return 3;
  }
  return 0;
}

function toPredictionDto(prediction: {
  id: string;
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: string;
  submittedAt: Date;
}): PredictionDto {
  return {
    id: prediction.id,
    userId: prediction.userId,
    matchId: prediction.matchId,
    innings: prediction.innings,
    over: prediction.over,
    bucket: prediction.bucket as PredictionBucket,
    submittedAt: prediction.submittedAt.toISOString(),
  };
}

export async function submitPrediction(
  userId: string,
  matchId: string,
  input: SubmitPredictionRequest,
): Promise<PredictionDto> {
  return prisma.$transaction(async (tx) => {
    // Lock the match row so a prediction cannot race with the first delivery of the target over.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM matches WHERE id = ${matchId} FOR UPDATE
    `;

    if (locked.length === 0) {
      throw new AppError(404, 'Match not found');
    }

    const match = await tx.match.findUnique({
      where: { id: matchId },
    });

    if (!match) {
      throw new AppError(404, 'Match not found');
    }

    if (input.over < 1 || input.over > match.oversLimit) {
      throw new AppError(
        400,
        `Over must be between 1 and ${match.oversLimit} for this match`,
      );
    }

    if (match.status === MatchStatus.COMPLETED) {
      throw new AppError(409, 'Prediction window is closed because the match is completed');
    }

    if (input.innings < match.currentInnings) {
      throw new AppError(409, 'Prediction window is closed for a completed innings');
    }

    const targetInnings = await tx.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: input.innings,
        },
      },
    });

    if (targetInnings?.status === InningsStatus.COMPLETED) {
      throw new AppError(409, 'Prediction window is closed for a completed innings');
    }

    if (input.innings === match.currentInnings) {
      const legalBalls = targetInnings?.legalBalls ?? 0;
      const firstBallBoundary = (input.over - 1) * 6;

      if (legalBalls > firstBallBoundary) {
        throw new AppError(409, 'Prediction window is locked because the over has already started');
      }

      // Also check if any delivery (including wides/no-balls) has already been bowled in this 1-based over of the current cycle.
      if (legalBalls > 0 || (targetInnings?.runs ?? 0) > 0) {
        const latestBall = await tx.ball.findFirst({
          where: {
            matchId,
            innings: input.innings,
          },
          orderBy: { seq: 'desc' },
          select: { over: true },
        });

        if (latestBall && latestBall.over >= input.over) {
          throw new AppError(
            409,
            'Prediction window is locked because the over has already started',
          );
        }
      }
    }

    try {
      const created = await tx.prediction.create({
        data: {
          userId,
          matchId,
          innings: input.innings,
          over: input.over,
          bucket: input.bucket,
        },
      });
      return toPredictionDto(created);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new AppError(409, 'Prediction already submitted for this over');
      }
      throw error;
    }
  });
}

export async function scorePredictionsForOver(
  matchId: string,
  innings: number,
  over: number,
  txClient?: Prisma.TransactionClient,
): Promise<number> {
  const db = txClient ?? prisma;

  const allInningsBalls = await db.ball.findMany({
    where: { matchId, innings },
    orderBy: { seq: 'asc' },
    select: { seq: true, over: true, runs: true, extras: true },
  });

  let cycleStartIdx = 0;
  for (let i = 1; i < allInningsBalls.length; i += 1) {
    if (allInningsBalls[i]!.over < allInningsBalls[i - 1]!.over) {
      cycleStartIdx = i;
    }
  }
  const balls = allInningsBalls
    .slice(cycleStartIdx)
    .filter((b) => b.over === over);

  if (balls.length === 0) {
    return 0;
  }

  const totalRunsInOver = balls.reduce(
    (sum, ball) => sum + ball.runs + ball.extras,
    0,
  );
  const actualBucket = computeBucket(totalRunsInOver);

  const unscoredPredictions = await db.prediction.findMany({
    where: {
      matchId,
      innings,
      over,
      score: null,
    },
    select: {
      id: true,
      bucket: true,
    },
  });

  if (unscoredPredictions.length === 0) {
    return 0;
  }

  // Unique constraint on prediction_id + skipDuplicates guarantees idempotent scoring under concurrency.
  const result = await db.predictionScore.createMany({
    data: unscoredPredictions.map((prediction) => ({
      predictionId: prediction.id,
      points: computePredictionPoints(
        prediction.bucket as PredictionBucket,
        actualBucket,
      ),
      actualRuns: totalRunsInOver,
      actualBucket,
    })),
    skipDuplicates: true,
  });

  return result.count;
}

export async function scoreAllUnscoredOversInInnings(
  matchId: string,
  innings: number,
  txClient?: Prisma.TransactionClient,
): Promise<number> {
  const db = txClient ?? prisma;

  const oversWithBalls = await db.ball.findMany({
    where: { matchId, innings },
    distinct: ['over'],
    select: { over: true },
    orderBy: { over: 'asc' },
  });

  let totalScored = 0;
  for (const row of oversWithBalls) {
    totalScored += await scorePredictionsForOver(matchId, innings, row.over, db);
  }
  return totalScored;
}

export async function getFanPredictionsForMatch(
  userId: string,
  matchId: string,
  filters: { innings?: number; over?: number } = {},
): Promise<PredictionWithStatusDto[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      innings: true,
    },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const [predictions, ballGroups] = await Promise.all([
    prisma.prediction.findMany({
      where: {
        userId,
        matchId,
        ...(filters.innings !== undefined ? { innings: filters.innings } : {}),
        ...(filters.over !== undefined ? { over: filters.over } : {}),
      },
      include: {
        score: true,
      },
      orderBy: [{ innings: 'asc' }, { over: 'asc' }],
    }),
    prisma.ball.groupBy({
      by: ['innings', 'over'],
      where: { matchId },
      _count: { _all: true },
    }),
  ]);

  const inningsByNum = new Map(
    match.innings.map((inn) => [inn.inningsNumber, inn]),
  );
  const ballCountByOverKey = new Map(
    ballGroups.map((g) => [`${g.innings}-${g.over}`, g._count._all]),
  );

  return predictions.map((prediction) => {
    const inn = inningsByNum.get(prediction.innings);
    const ballsInOver =
      ballCountByOverKey.get(`${prediction.innings}-${prediction.over}`) ?? 0;

    let status: PredictionStatus = 'OPEN';
    if (prediction.score) {
      status = 'SCORED';
    } else if (
      match.status === MatchStatus.COMPLETED ||
      match.currentInnings > prediction.innings ||
      inn?.status === InningsStatus.COMPLETED ||
      (inn !== undefined && inn.legalBalls > (prediction.over - 1) * 6) ||
      ballsInOver > 0
    ) {
      status = 'LOCKED';
    }

    return {
      ...toPredictionDto(prediction),
      status,
      actualRuns: prediction.score?.actualRuns ?? null,
      actualBucket:
        (prediction.score?.actualBucket as PredictionBucket | null) ?? null,
      points: prediction.score?.points ?? null,
      scoredAt: prediction.score?.scoredAt.toISOString() ?? null,
    };
  });
}

export async function getPredictionOverStatus(
  matchId: string,
  innings: number,
  over: number,
): Promise<PredictionOverStatusResponse> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      innings: {
        where: { inningsNumber: innings },
      },
    },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  if (over < 1 || over > match.oversLimit) {
    throw new AppError(
      400,
      `Over must be between 1 and ${match.oversLimit} for this match`,
    );
  }

  const inningsRecord = match.innings[0];
  const ballsInOver = await prisma.ball.findMany({
    where: { matchId, innings, over },
    select: { runs: true, extras: true, extraType: true },
  });

  const legalInOver = ballsInOver.filter(
    (b) => b.extraType !== 'WIDE' && b.extraType !== 'NO_BALL',
  ).length;
  const inningsClosed =
    match.status === MatchStatus.COMPLETED ||
    match.currentInnings > innings ||
    inningsRecord?.status === InningsStatus.COMPLETED;

  if (ballsInOver.length > 0 && (legalInOver >= 6 || inningsClosed)) {
    const actualRuns = ballsInOver.reduce(
      (sum, ball) => sum + ball.runs + ball.extras,
      0,
    );
    return {
      matchId,
      innings,
      over,
      status: 'SCORED',
      actualRuns,
      actualBucket: computeBucket(actualRuns),
    };
  }

  if (
    ballsInOver.length > 0 ||
    inningsClosed ||
    (inningsRecord !== undefined && inningsRecord.legalBalls > (over - 1) * 6)
  ) {
    return {
      matchId,
      innings,
      over,
      status: 'LOCKED',
      actualRuns: null,
      actualBucket: null,
    };
  }

  return {
    matchId,
    innings,
    over,
    status: 'OPEN',
    actualRuns: null,
    actualBucket: null,
  };
}

export async function getLeaderboard(
  matchId: string,
  txClient?: Prisma.TransactionClient,
): Promise<LeaderboardEntryDto[]> {
  const db = txClient ?? prisma;

  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const allPredictions = await db.prediction.findMany({
    where: { matchId },
    select: {
      userId: true,
      user: { select: { name: true } },
      score: { select: { points: true } },
    },
  });

  const totalByUser = new Map<string, number>();
  const scoredByUser = new Map<
    string,
    {
      userId: string;
      name: string;
      totalPoints: number;
      correctPredictions: number;
      predictionsScored: number;
    }
  >();

  for (const row of allPredictions) {
    totalByUser.set(row.userId, (totalByUser.get(row.userId) ?? 0) + 1);

    if (!row.score) {
      continue;
    }

    const existing = scoredByUser.get(row.userId);
    const points = row.score.points;
    const isExact = points === 10 ? 1 : 0;

    if (existing) {
      existing.totalPoints += points;
      existing.correctPredictions += isExact;
      existing.predictionsScored += 1;
    } else {
      scoredByUser.set(row.userId, {
        userId: row.userId,
        name: row.user.name,
        totalPoints: points,
        correctPredictions: isExact,
        predictionsScored: 1,
      });
    }
  }

  const sorted = Array.from(scoredByUser.values()).sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) {
      return b.totalPoints - a.totalPoints;
    }
    if (b.correctPredictions !== a.correctPredictions) {
      return b.correctPredictions - a.correctPredictions;
    }
    return a.name.localeCompare(b.name);
  });

  return sorted.map((entry, index) => ({
    rank: index + 1,
    userId: entry.userId,
    name: entry.name,
    totalPoints: entry.totalPoints,
    totalPredictions: totalByUser.get(entry.userId) ?? entry.predictionsScored,
    correctPredictions: entry.correctPredictions,
    predictionsScored: entry.predictionsScored,
  }));
}
