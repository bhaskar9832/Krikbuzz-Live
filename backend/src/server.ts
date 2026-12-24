import { createServer } from 'node:http';
import pino from 'pino';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { attachWebSocketServer } from './websocket/server.js';
import { startOutboxWorker } from './workers/outbox.worker.js';

const logger = pino({
  level: env.NODE_ENV === 'production' ? 'info' : 'debug',
});

const app = createApp();
const server = createServer(app);

attachWebSocketServer(server);
startOutboxWorker();

server.listen(env.PORT, () => {
  logger.info(`Krikbuzz Live backend listening on port ${env.PORT} (${env.NODE_ENV})`);
});
