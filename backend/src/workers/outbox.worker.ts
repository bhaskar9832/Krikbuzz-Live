import { prisma } from '../config/database.js';
import { redis } from '../config/redis.js';

const POLL_INTERVAL_MS = 250;
let running = false;
let timer: NodeJS.Timeout | null = null;

async function publishPendingEvents() {
  const events = await prisma.outboxEvent.findMany({
    where: { publishedAt: null },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });

  if (events.length === 0) return;

  if (redis.status === 'wait') {
    await redis.connect();
  }

  for (const event of events) {
    const channel = `match:${event.aggregateId}`;
    await redis.publish(channel, JSON.stringify(event.payload));

    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: { publishedAt: new Date() },
    });
  }
}

function scheduleNext() {
  if (!running) return;
  timer = setTimeout(async () => {
    try {
      await publishPendingEvents();
    } catch (err) {
      console.error('Outbox worker error:', err);
    } finally {
      scheduleNext();
    }
  }, POLL_INTERVAL_MS);
}

export function startOutboxWorker() {
  if (running) return;
  running = true;
  scheduleNext();
}

export function stopOutboxWorker() {
  running = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
