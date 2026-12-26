import { Prisma, PredictionStatus } from '@prisma/client';
import { prisma } from '../../config/database.js';
import {
  calculatePredictionPoints,
  getBucketForRuns,
  toBucketLabel,
  toPrismaBucket,
  type BucketLabel,
} from './predictions.engine.js';

export class PredictionError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
  }
}

export async function createPrediction(params: {
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: BucketLabel;
}) {
  const { userId, matchId, innings, over, bucket } = params;

  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) {
    throw new PredictionError(404, 'Match not found');
  }

  // Determine whether the requested over has already started using the live match state
  // (instead of historical balls, so looping demo matches never stay permanently locked).
  if (innings < match.currentInnings) {
    throw new PredictionError(409, 'That innings has already completed');
  }
  if (innings === match.currentInnings) {
    const currentOverIndex = Math.floor(match.legalBalls / 6);
    if (over < currentOverIndex) {
      throw new PredictionError(409, 'That over has already completed');
    }
    if (over === currentOverIndex && match.legalBalls % 6 > 0) {
      throw new PredictionError(409, 'Predictions are locked once the over has started');
    }
    if (over === currentOverIndex && match.legalBalls % 6 === 0 && match.legalBalls > 0) {
      // Exact boundary between overs: check only if a ball has already been bowled in THIS over
      // since the latest demo reset.
      const lastReset =
        matchId === 'demo'
          ? await prisma.outboxEvent.findFirst({
              where: {
                aggregateId: matchId,
                eventType: 'innings_change',
              },
              orderBy: { createdAt: 'desc' },
              select: { createdAt: true },
            })
          : null;
      const existingBallInOver = await prisma.ball.findFirst({
        where: {
          matchId,
          innings,
          overNumber: over,
          ...(lastReset ? { createdAt: { gt: lastReset.createdAt } } : {}),
        },
        select: { id: true },
      });
      if (existingBallInOver) {
        throw new PredictionError(409, 'Predictions are locked once the over has started');
      }
    }
  }

  try {
    const prediction = await prisma.prediction.create({
      data: {
        userId,
        matchId,
        innings,
        overNumber: over,
        bucket: toPrismaBucket(bucket),
        status: PredictionStatus.OPEN,
      },
    });

    return {
      ...prediction,
      over: prediction.overNumber,
      bucket: toBucketLabel(prediction.bucket),
    };
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new PredictionError(409, 'You have already predicted this over');
    }
    throw err;
  }
}

export async function getUserPredictions(userId: string, matchId: string) {
  const rows = await prisma.prediction.findMany({
    where: { userId, matchId },
    orderBy: [{ innings: 'asc' }, { overNumber: 'asc' }],
  });

  return rows.map((r) => ({
    ...r,
    over: r.overNumber,
    bucket: toBucketLabel(r.bucket),
  }));
}

export async function lockOverPredictions(matchId: string, innings: number, overNumber: number) {
  await prisma.prediction.updateMany({
    where: {
      matchId,
      innings,
      overNumber,
      status: PredictionStatus.OPEN,
    },
    data: { status: PredictionStatus.LOCKED },
  });
}

/**
 * Idempotently settles all predictions for a completed over.
 * Uses OverSettlement's UNIQUE(matchId, innings, overNumber) to guarantee no double-scoring.
 */
export async function settleOverPredictions(
  matchId: string,
  innings: number,
  overNumber: number
) {
  return prisma.$transaction(async (tx) => {
    const alreadySettled = await tx.overSettlement.findUnique({
      where: {
        matchId_innings_overNumber: { matchId, innings, overNumber },
      },
    });

    if (alreadySettled) {
      return null;
    }

    const overBalls = await tx.ball.findMany({
      where: { matchId, innings, overNumber },
      select: { totalRuns: true },
    });

    const totalRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
    const actualBucket = getBucketForRuns(totalRuns);

    const settlement = await tx.overSettlement.create({
      data: {
        matchId,
        innings,
        overNumber,
        totalRuns,
        actualBucket,
      },
    });

    const predictions = await tx.prediction.findMany({
      where: {
        matchId,
        innings,
        overNumber,
        status: { in: [PredictionStatus.OPEN, PredictionStatus.LOCKED] },
      },
    });

    for (const pred of predictions) {
      const points = calculatePredictionPoints(pred.bucket, actualBucket);
      await tx.prediction.update({
        where: { id: pred.id },
        data: {
          status: PredictionStatus.SETTLED,
          pointsAwarded: points,
        },
      });
    }

    return settlement;
  });
}
