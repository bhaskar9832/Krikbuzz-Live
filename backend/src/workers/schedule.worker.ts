import { randomUUID } from 'node:crypto';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';
import { getCachedUpcomingSchedule } from '../services/cricapi.service.js';

const INSTANCE_ID = randomUUID();
const DAYS_AHEAD = 5;
const SCHEDULE_INTERVAL_MS = 6 * 60 * 60 * 1000; // Every 6 hours (<= 4 cycles/day)
const LOCK_TTL_MS = 30_000;

let running = false;
let timer: NodeJS.Timeout | null = null;
let lastRunAt: string | null = null;
let nextRunAt: string | null = null;
let lastError: string | null = null;

async function acquireSchedulerLock(): Promise<boolean> {
  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const res = await redis.set('lock:scheduler:schedule5d', INSTANCE_ID, 'PX', LOCK_TTL_MS, 'NX');
    return res === 'OK';
  } catch {
    return true;
  }
}

async function runOnce() {
  if (!env.CRICAPI_KEY) {
    lastError = 'CRICAPI_KEY not configured';
    return;
  }
  const locked = await acquireSchedulerLock();
  if (!locked) return;

  try {
    // Reads Redis cache first so server restarts / dev reloads don't waste API quota.
    const result = await getCachedUpcomingSchedule(DAYS_AHEAD, false);
    lastRunAt = result.lastUpdated;
    lastError = result.stale ? 'Served stale cache during refresh' : null;
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'Schedule refresh failed';
    console.error('Schedule worker error:', lastError);
  }
}

function scheduleNext() {
  if (!running) return;
  nextRunAt = new Date(Date.now() + SCHEDULE_INTERVAL_MS).toISOString();
  timer = setTimeout(async () => {
    await runOnce();
    scheduleNext();
  }, SCHEDULE_INTERVAL_MS);
}

export function startScheduleWorker() {
  if (running) return;
  running = true;
  // Delay initial fetch slightly so server finishes binding cleanly.
  setTimeout(() => {
    if (running) void runOnce();
  }, 3000);
  scheduleNext();
}

export function stopScheduleWorker() {
  running = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  nextRunAt = null;
}

export function getScheduleWorkerStatus() {
  return {
    running,
    daysAhead: DAYS_AHEAD,
    intervalHours: SCHEDULE_INTERVAL_MS / (60 * 60 * 1000),
    lastRunAt,
    nextRunAt,
    lastError,
  };
}
