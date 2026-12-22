import { MatchStatus, Prisma } from '@prisma/client';
import type {
  LeaderboardEntryDto,
  PredictionBucket,
  PredictionDto,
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

    if (match.status === MatchStatus.COMPLETED) {
      throw new AppError(409, 'Prediction window is closed because the match is completed');
    }

    if (input.innings < match.currentInnings) {
      throw new AppError(409, 'Prediction window is closed for a completed innings');
    }

    if (input.innings === match.currentInnings) {
      const currentInnings = await tx.innings.findUnique({
        where: {
          matchId_inningsNumber: {
            matchId,
            inningsNumber: input.innings,
          },
        },
      });

      const legalBalls = currentInnings?.legalBalls ?? 0;
      const firstBallBoundary = (input.over - 1) * 6;

      if (legalBalls > firstBallBoundary) {
        throw new AppError(409, 'Prediction window is locked because the over has already started');
      }

      // Also check if any delivery (including wides/no-balls) has already been bowled in this 1-based over.
      const ballsInTargetOver = await tx.ball.count({
        where: {
          matchId,
          innings: input.innings,
          over: input.over,
        },
      });

      if (ballsInTargetOver > 0) {
        throw new AppError(409, 'Prediction window is locked because the over has already started');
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

  const balls = await db.ball.findMany({
    where: { matchId, innings, over },
    select: { runs: true, extras: true },
  });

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
    })),
    skipDuplicates: true,
  });

  return result.count;
}

export async function getLeaderboard(
  matchId: string,
): Promise<LeaderboardEntryDto[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(404, 'Match not found');
  }

  const scoredPredictions = await prisma.prediction.findMany({
    where: {
      matchId,
      score: { isNot: null },
    },
    select: {
      userId: true,
      user: { select: { name: true } },
      score: { select: { points: true } },
    },
  });

  const totalsByUser = new Map<string, LeaderboardEntryDto>();

  for (const row of scoredPredictions) {
    const existing = totalsByUser.get(row.userId);
    const points = row.score?.points ?? 0;

    if (existing) {
      existing.totalPoints += points;
      existing.predictionsScored += 1;
    } else {
      totalsByUser.set(row.userId, {
        userId: row.userId,
        name: row.user.name,
        totalPoints: points,
        predictionsScored: 1,
      });
    }
  }

  return Array.from(totalsByUser.values()).sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) {
      return b.totalPoints - a.totalPoints;
    }
    return a.name.localeCompare(b.name);
  });
}
