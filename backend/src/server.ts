import { createServer } from 'node:http';
import pino from 'pino';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/database.js';
import { attachWebSocketServer } from './websocket/server.js';
import { startOutboxWorker, stopOutboxWorker } from './workers/outbox.worker.js';
import { startScheduleWorker, stopScheduleWorker } from './workers/schedule.worker.js';
import { startSimulator, stopSimulator } from './modules/simulator/simulator.service.js';

const logger = pino({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
});

async function ensureDemoMatchExists() {
  try {
    await prisma.match.upsert({
      where: { id: 'demo' },
      update: {},
      create: {
        id: 'demo',
        teamA: 'India',
        teamB: 'Australia',
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        status: 'LIVE',
        currentInnings: 1,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        currentOver: 0,
        currentRunRate: 0,
      },
    });
  } catch (err) {
    logger.warn({ err }, 'Could not ensure demo match row on startup');
  }
}

const app = createApp();
const server = createServer(app);

attachWebSocketServer(server);
startOutboxWorker();
startScheduleWorker();

server.listen(env.PORT, async () => {
  logger.info(`Krickbazz backend listening on port ${env.PORT} (${env.NODE_ENV})`);
  await ensureDemoMatchExists();
  startSimulator('demo');
  logger.info('Demo match simulator started automatically');
});

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`Received ${signal}, shutting down gracefully...`);

  stopSimulator('demo');
  stopOutboxWorker();
  stopScheduleWorker();

  server.close(async () => {
    try {
      await prisma.$disconnect();
    } catch {
      // Ignore disconnect error during exit
    }
    process.exit(0);
  });

  // Force exit if connections hang longer than 10s
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
