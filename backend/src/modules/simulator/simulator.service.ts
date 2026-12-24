import { randomUUID } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { redis } from '../../config/redis.js';
import {
  applyDeliveryToMatchState,
  type DeliveryInput,
} from '../matches/cricket.engine.js';
import {
  lockOverPredictions,
  settleOverPredictions,
} from '../predictions/predictions.service.js';

const INSTANCE_ID = randomUUID();
const TICK_INTERVAL_MS = 3000;
const LOCK_TTL_MS = 2500;

const activeLoops = new Map<string, NodeJS.Timeout>();
const runningFlags = new Map<string, boolean>();

function pickRandomDelivery(): DeliveryInput {
  const roll = Math.random();
  if (roll < 0.28) return { batsmanRuns: 0, extras: 0, extraType: null, isWicket: false };
  if (roll < 0.56) return { batsmanRuns: 1, extras: 0, extraType: null, isWicket: false };
  if (roll < 0.68) return { batsmanRuns: 2, extras: 0, extraType: null, isWicket: false };
  if (roll < 0.72) return { batsmanRuns: 3, extras: 0, extraType: null, isWicket: false };
  if (roll < 0.84) return { batsmanRuns: 4, extras: 0, extraType: null, isWicket: false };
  if (roll < 0.90) return { batsmanRuns: 6, extras: 0, extraType: null, isWicket: false };
  if (roll < 0.94) return { batsmanRuns: 0, extras: 1, extraType: 'wide', isWicket: false };
  if (roll < 0.97) return { batsmanRuns: 0, extras: 1, extraType: 'no-ball', isWicket: false };
  return { batsmanRuns: 0, extras: 0, extraType: null, isWicket: true };
}

async function acquireLock(matchId: string): Promise<boolean> {
  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const result = await redis.set(
      `lock:simulator:${matchId}`,
      INSTANCE_ID,
      'PX',
      LOCK_TTL_MS,
      'NX'
    );
    return result === 'OK';
  } catch {
    // If Redis is temporarily unavailable in single-instance local dev, allow step.
    return true;
  }
}

export async function simulateNextBall(matchId: string) {
  const locked = await acquireLock(matchId);
  if (!locked) {
    return null;
  }

  const txResult = await prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({ where: { id: matchId } });
    if (!match) {
      throw new Error(`Match ${matchId} not found`);
    }

    const lastBall = await tx.ball.findFirst({
      where: { matchId },
      orderBy: { seq: 'desc' },
      select: { seq: true },
    });

    const nextSeq = (lastBall?.seq ?? 0) + 1;
    const delivery = pickRandomDelivery();
    const outcome = applyDeliveryToMatchState(
      {
        totalRuns: match.totalRuns,
        wickets: match.wickets,
        legalBalls: match.legalBalls,
        currentOver: match.currentOver,
        currentRunRate: match.currentRunRate,
      },
      delivery
    );

    const ball = await tx.ball.create({
      data: {
        matchId,
        seq: nextSeq,
        innings: match.currentInnings,
        overNumber: outcome.overNumber,
        ballInOver: outcome.ballInOver,
        batterId: 'batter-1',
        bowlerId: 'bowler-1',
        batsmanRuns: delivery.batsmanRuns,
        extras: delivery.extras,
        extraType: delivery.extraType,
        totalRuns: outcome.totalRuns,
        isLegal: outcome.isLegal,
        isWicket: delivery.isWicket,
        dismissalType: delivery.isWicket ? 'bowled' : null,
      },
    });

    const updatedMatch = await tx.match.update({
      where: { id: matchId },
      data: {
        totalRuns: outcome.nextState.totalRuns,
        wickets: outcome.nextState.wickets,
        legalBalls: outcome.nextState.legalBalls,
        currentOver: outcome.nextState.currentOver,
        currentRunRate: outcome.nextState.currentRunRate,
      },
    });

    const eventPayload = {
      type: 'ball',
      seq: ball.seq,
      matchId: ball.matchId,
      innings: ball.innings,
      over: ball.overNumber,
      ball: ball.ballInOver,
      runs: ball.totalRuns,
      isWicket: ball.isWicket,
      timestamp: ball.createdAt.toISOString(),
    };

    await tx.outboxEvent.create({
      data: {
        aggregateId: matchId,
        eventType: 'ball',
        payload: eventPayload,
      },
    });

    return { ball, match: updatedMatch, event: eventPayload, isOverComplete: outcome.isLegal && outcome.ballInOver === 6 };
  });

  // Lock predictions for the current over and settle if the 6th legal ball just completed.
  await lockOverPredictions(matchId, txResult.ball.innings, txResult.ball.overNumber);
  if (txResult.isOverComplete) {
    await settleOverPredictions(matchId, txResult.ball.innings, txResult.ball.overNumber);
  }

  return txResult;
}

function scheduleNextTick(matchId: string) {
  if (!runningFlags.get(matchId)) return;

  const timer = setTimeout(async () => {
    try {
      await simulateNextBall(matchId);
    } catch (err) {
      console.error(`Simulator tick error for ${matchId}:`, err);
    } finally {
      scheduleNextTick(matchId);
    }
  }, TICK_INTERVAL_MS);

  activeLoops.set(matchId, timer);
}

export function startSimulator(matchId: string) {
  if (runningFlags.get(matchId)) {
    return { matchId, running: true };
  }
  runningFlags.set(matchId, true);
  scheduleNextTick(matchId);
  return { matchId, running: true };
}

export function stopSimulator(matchId: string) {
  runningFlags.set(matchId, false);
  const timer = activeLoops.get(matchId);
  if (timer) {
    clearTimeout(timer);
    activeLoops.delete(matchId);
  }
  return { matchId, running: false };
}

export function getSimulatorStatus(matchId: string) {
  return {
    matchId,
    running: runningFlags.get(matchId) ?? false,
  };
}
