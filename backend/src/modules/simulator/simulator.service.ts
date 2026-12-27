import { randomUUID } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { redis } from '../../config/redis.js';
import {
  applyDeliveryToMatchState,
  type DeliveryInput,
} from '../matches/cricket.engine.js';
import { getFormatConfig } from '../simulation/formats.config.js';
import {
  buildDeliveryCommentary,
  generateSituationAwareDelivery,
} from '../simulation/delivery.generator.js';
import { generateBallCommentaryWithGemini } from '../../services/gemini.service.js';
import { getNextStrikerAndBowler } from '../simulation/rosters.js';
import {
  lockOverPredictions,
  settleOverPredictions,
} from '../predictions/predictions.service.js';

const INSTANCE_ID = randomUUID();
const TICK_INTERVAL_MS = 3000;
const LOCK_TTL_MS = 2500;

const activeLoops = new Map<string, NodeJS.Timeout>();
const runningFlags = new Map<string, boolean>();

const T20I_CONFIG = getFormatConfig('T20I');
const MAX_LEGAL_BALLS = (T20I_CONFIG.maxOversPerInnings ?? 20) * T20I_CONFIG.ballsPerOver;
const firstInningsTargets = new Map<string, number>();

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

async function getTargetFromStore(matchId: string): Promise<number | null> {
  const mem = firstInningsTargets.get(matchId);
  if (typeof mem === 'number') return mem;

  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const cached = await redis.get(`target:simulator:${matchId}`);
    if (cached) {
      const parsed = Number(cached);
      if (Number.isFinite(parsed) && parsed > 0) {
        firstInningsTargets.set(matchId, parsed);
        return parsed;
      }
    }
  } catch {
    // Fall through to PostgreSQL
  }

  const lastInningsChange = await prisma.outboxEvent.findFirst({
    where: { aggregateId: matchId, eventType: 'innings_change' },
    orderBy: { createdAt: 'desc' },
    select: { payload: true },
  });
  const payload = lastInningsChange?.payload as { target?: unknown } | null;
  if (typeof payload?.target === 'number' && payload.target > 0) {
    firstInningsTargets.set(matchId, payload.target);
    return payload.target;
  }
  return null;
}

async function saveTargetToStore(matchId: string, target: number | null) {
  if (target === null) {
    firstInningsTargets.delete(matchId);
    try {
      if (redis.status === 'wait') await redis.connect();
      await redis.del(`target:simulator:${matchId}`);
    } catch {
      // Non-fatal
    }
    return;
  }
  firstInningsTargets.set(matchId, target);
  try {
    if (redis.status === 'wait') await redis.connect();
    await redis.set(`target:simulator:${matchId}`, String(target), 'EX', 60 * 60 * 12);
  } catch {
    // PostgreSQL OutboxEvent remains the durable source of truth
  }
}

export async function simulateNextBall(matchId: string) {
  const locked = await acquireLock(matchId);
  if (!locked) {
    return null;
  }

  // Resolve target before opening the DB transaction so no extra round-trips hold locks.
  const preloadedTarget = await getTargetFromStore(matchId);

  const txResult = await prisma.$transaction(async (tx) => {
    const match = await tx.match.findUnique({ where: { id: matchId } });
    if (!match) {
      throw new Error(`Match ${matchId} not found`);
    }
    if (match.status === 'COMPLETED') {
      if (matchId === 'demo') {
        await tx.match.update({
          where: { id: matchId },
          data: {
            status: 'LIVE',
            currentInnings: 1,
            totalRuns: 0,
            wickets: 0,
            legalBalls: 0,
            currentOver: 0,
            currentRunRate: 0,
          },
        });
        await tx.outboxEvent.create({
          data: {
            aggregateId: matchId,
            eventType: 'innings_change',
            payload: {
              type: 'innings_change',
              matchId,
              innings: 1,
              battingTeam: match.teamA,
              bowlingTeam: match.teamB,
              target: null,
              reset: true,
              timestamp: new Date().toISOString(),
            },
          },
        });
        return { reset: true as const };
      }
      return null;
    }

    const lastBall = await tx.ball.findFirst({
      where: { matchId },
      orderBy: { seq: 'desc' },
      select: { seq: true },
    });

    const nextSeq = (lastBall?.seq ?? 0) + 1;
    const target = match.currentInnings === 2 ? preloadedTarget : null;
    const proposed = generateSituationAwareDelivery({
      format: T20I_CONFIG,
      overNumber: match.currentOver,
      wickets: match.wickets,
      totalRuns: match.totalRuns,
      target,
      legalBalls: match.legalBalls,
    });
    const delivery: DeliveryInput = {
      batsmanRuns: proposed.batsmanRuns,
      extras: proposed.extras,
      extraType: proposed.extraType,
      isWicket: proposed.isWicket,
    };
    const lastInningsBoundary =
      matchId === 'demo'
        ? await tx.outboxEvent.findFirst({
            where: { aggregateId: matchId, eventType: 'innings_change' },
            orderBy: { createdAt: 'desc' },
            select: { createdAt: true },
          })
        : null;

    const inningsBalls = await tx.ball.findMany({
      where: {
        matchId,
        innings: match.currentInnings,
        ...(lastInningsBoundary ? { createdAt: { gt: lastInningsBoundary.createdAt } } : {}),
      },
      orderBy: { seq: 'asc' },
    });

    const { striker, bowler } = getNextStrikerAndBowler(
      inningsBalls,
      match.battingTeam,
      match.bowlingTeam,
    );

    const fallbackCommentary = buildDeliveryCommentary(proposed, striker, bowler);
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
        batterId: striker,
        bowlerId: bowler,
        batsmanRuns: delivery.batsmanRuns,
        extras: delivery.extras,
        extraType: delivery.extraType,
        totalRuns: outcome.totalRuns,
        isLegal: outcome.isLegal,
        isWicket: delivery.isWicket,
        dismissalType: delivery.isWicket ? (proposed.dismissalType ?? 'bowled') : null,
      },
    });

    // Persist deterministic fallback commentary immediately inside tx; upgrade async post-commit.
    await tx.commentary.create({
      data: {
        ballId: ball.id,
        text: fallbackCommentary,
        status: matchId === 'demo' ? 'PENDING' : 'COMPLETED',
      },
    });

    const inningsDone =
      outcome.nextState.wickets >= 10 ||
      outcome.nextState.legalBalls >= MAX_LEGAL_BALLS ||
      (target !== null && outcome.nextState.totalRuns >= target);

    let nextStatus: 'UPCOMING' | 'LIVE' | 'INNINGS_BREAK' | 'COMPLETED' =
      match.status === 'UPCOMING' ? 'LIVE' : match.status;
    let nextInnings = match.currentInnings;
    let nextBattingTeam = match.battingTeam;
    let nextBowlingTeam = match.bowlingTeam;
    let nextTotalRuns = outcome.nextState.totalRuns;
    let nextWickets = outcome.nextState.wickets;
    let nextLegalBalls = outcome.nextState.legalBalls;
    let nextCurrentOver = outcome.nextState.currentOver;
    let nextRunRate = outcome.nextState.currentRunRate;
    let newTarget: number | null = null;
    let transitionedToInnings2 = false;
    let matchJustCompleted = false;

    if (inningsDone) {
      if (match.currentInnings === 1) {
        newTarget = outcome.nextState.totalRuns + 1;
        transitionedToInnings2 = true;
        nextInnings = 2;
        nextBattingTeam = match.bowlingTeam;
        nextBowlingTeam = match.battingTeam;
        nextTotalRuns = 0;
        nextWickets = 0;
        nextLegalBalls = 0;
        nextCurrentOver = 0;
        nextRunRate = 0;
      } else {
        matchJustCompleted = true;
        nextStatus = 'COMPLETED';
      }
    }

    const updatedMatch = await tx.match.update({
      where: { id: matchId },
      data: {
        status: nextStatus,
        currentInnings: nextInnings,
        battingTeam: nextBattingTeam,
        bowlingTeam: nextBowlingTeam,
        totalRuns: nextTotalRuns,
        wickets: nextWickets,
        legalBalls: nextLegalBalls,
        currentOver: nextCurrentOver,
        currentRunRate: nextRunRate,
      },
    });

    // Keep the ball event tied to the innings and teams in which it was actually bowled.
    const eventPayload = {
      type: 'ball',
      seq: ball.seq,
      matchId: ball.matchId,
      innings: ball.innings,
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      over: ball.overNumber,
      ball: ball.ballInOver,
      runs: ball.totalRuns,
      isWicket: ball.isWicket,
      isWide: ball.extraType === 'wide',
      extraType: ball.extraType,
      batter: ball.batterId,
      bowler: ball.bowlerId,
      commentary: fallbackCommentary,
      timestamp: ball.createdAt.toISOString(),
    };

    await tx.outboxEvent.create({
      data: {
        aggregateId: matchId,
        eventType: 'ball',
        payload: eventPayload,
      },
    });

    if (transitionedToInnings2 && newTarget !== null) {
      await tx.outboxEvent.create({
        data: {
          aggregateId: matchId,
          eventType: 'innings_change',
          payload: {
            type: 'innings_change',
            matchId,
            innings: 2,
            battingTeam: nextBattingTeam,
            bowlingTeam: nextBowlingTeam,
            target: newTarget,
            firstInningsScore: outcome.nextState.totalRuns,
            firstInningsWickets: outcome.nextState.wickets,
            timestamp: new Date().toISOString(),
          },
        },
      });
    } else if (matchJustCompleted) {
      await tx.outboxEvent.create({
        data: {
          aggregateId: matchId,
          eventType: 'match_completed',
          payload: {
            type: 'match_completed',
            matchId,
            innings: 2,
            status: 'COMPLETED',
            target,
            finalRuns: outcome.nextState.totalRuns,
            finalWickets: outcome.nextState.wickets,
            timestamp: new Date().toISOString(),
          },
        },
      });
    }

    return {
      reset: false as const,
      ball,
      match: updatedMatch,
      previousBattingTeam: match.battingTeam,
      previousBowlingTeam: match.bowlingTeam,
      inningsScoreAfterBall: outcome.nextState.totalRuns,
      inningsWicketsAfterBall: outcome.nextState.wickets,
      extraType: delivery.extraType,
      fallbackCommentary,
      newTarget,
      event: eventPayload,
      isOverComplete: outcome.isLegal && outcome.ballInOver === 6,
    };
  });

  if (!txResult) {
    if (matchId !== 'demo') {
      stopSimulator(matchId);
    }
    return null;
  }

  if (txResult.reset) {
    await saveTargetToStore(matchId, null);
    return null;
  }

  if (txResult.newTarget !== null) {
    await saveTargetToStore(matchId, txResult.newTarget);
  }

  // Upgrade demo commentary asynchronously — never blocks ball delivery or DB transaction.
  if (matchId === 'demo') {
    void generateBallCommentaryWithGemini({
      battingTeam: txResult.previousBattingTeam,
      bowlingTeam: txResult.previousBowlingTeam,
      innings: txResult.ball.innings,
      over: txResult.ball.overNumber,
      ball: txResult.ball.ballInOver,
      runs: txResult.ball.totalRuns,
      isWicket: txResult.ball.isWicket,
      extraType: txResult.extraType,
      totalRuns: txResult.inningsScoreAfterBall,
      wickets: txResult.inningsWicketsAfterBall,
      fallback: txResult.fallbackCommentary,
    })
      .then(async (text) => {
        await prisma.commentary.update({
          where: { ballId: txResult.ball.id },
          data: { text, status: 'COMPLETED' },
        });
        if (text && text !== txResult.fallbackCommentary) {
          if (redis.status === 'wait') await redis.connect();
          await redis.publish(
            `match:${matchId}`,
            JSON.stringify({
              type: 'commentary',
              matchId,
              seq: txResult.ball.seq,
              text,
            }),
          );
        }
      })
      .catch(() => {
        void prisma.commentary
          .update({
            where: { ballId: txResult.ball.id },
            data: { status: 'FAILED' },
          })
          .catch(() => {});
      });
  }

  // Lock predictions for the current over and settle if the 6th legal ball just completed.
  await lockOverPredictions(matchId, txResult.ball.innings, txResult.ball.overNumber);
  if (txResult.isOverComplete) {
    await settleOverPredictions(matchId, txResult.ball.innings, txResult.ball.overNumber);
  }

  if (txResult.match.status === 'COMPLETED' && matchId !== 'demo') {
    stopSimulator(matchId);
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
