import type { Server as HttpServer, IncomingMessage } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { prisma } from '../config/database.js';
import { createRedisSubscriber } from '../config/redis.js';

interface BufferedEvent {
  seq?: number;
  raw: string;
}

interface ClientState {
  ws: WebSocket;
  matchId: string;
  mode: 'buffering' | 'live';
  buffer: BufferedEvent[];
  lastSentSeq: number;
}

const rooms = new Map<string, Set<ClientState>>();

function addClientToRoom(client: ClientState) {
  let room = rooms.get(client.matchId);
  if (!room) {
    room = new Set();
    rooms.set(client.matchId, room);
  }
  room.add(client);
}

function removeClientFromRoom(client: ClientState) {
  const room = rooms.get(client.matchId);
  if (!room) return;
  room.delete(client);
  if (room.size === 0) {
    rooms.delete(client.matchId);
  }
}

function sendSafe(client: ClientState, raw: string, seq?: number) {
  if (client.ws.readyState !== WebSocket.OPEN) return;
  if (typeof seq === 'number') {
    if (seq <= client.lastSentSeq) return;
    client.lastSentSeq = seq;
  }
  client.ws.send(raw);
}

function parseConnectionParams(req: IncomingMessage) {
  const url = new URL(req.url ?? '/ws', 'http://localhost');
  const matchId = url.searchParams.get('matchId') ?? 'demo';
  const sinceRaw = Number(url.searchParams.get('since') ?? '0');
  const since = Number.isFinite(sinceRaw) && sinceRaw >= 0 ? Math.floor(sinceRaw) : 0;
  return { matchId, since };
}

export function attachWebSocketServer(httpServer: HttpServer) {
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: 64 * 1024,
  });

  const subscriber = createRedisSubscriber();
  subscriber.psubscribe('match:*').catch((err) => {
    console.error('Redis psubscribe error:', err);
  });

  subscriber.on('pmessage', (_pattern, channel, message) => {
    const matchId = channel.replace(/^match:/, '');
    const room = rooms.get(matchId);
    if (!room) return;

    let seq: number | undefined;
    try {
      const parsed = JSON.parse(message) as { seq?: number };
      if (typeof parsed.seq === 'number') {
        seq = parsed.seq;
      }
    } catch {
      // Non-JSON or non-sequenced message
    }

    for (const client of room) {
      if (client.mode === 'buffering') {
        client.buffer.push({ seq, raw: message });
      } else {
        sendSafe(client, message, seq);
      }
    }
  });

  wss.on('connection', async (ws, req) => {
    const { matchId, since } = parseConnectionParams(req);

    const client: ClientState = {
      ws,
      matchId,
      mode: 'buffering',
      buffer: [],
      lastSentSeq: since,
    };

    addClientToRoom(client);

    ws.on('close', () => {
      removeClientFromRoom(client);
    });

    try {
      // 1. Read current high-water mark from PostgreSQL
      const latest = await prisma.ball.findFirst({
        where: { matchId },
        orderBy: { seq: 'desc' },
        select: { seq: true },
      });
      const highWaterMark = latest?.seq ?? 0;

      // 2. Replay missed events after `since` up to `highWaterMark`
      if (highWaterMark > since) {
        const missedBalls = await prisma.ball.findMany({
          where: {
            matchId,
            seq: { gt: since, lte: highWaterMark },
          },
          orderBy: { seq: 'asc' },
        });

        for (const ball of missedBalls) {
          const payload = JSON.stringify({
            type: 'ball',
            seq: ball.seq,
            matchId: ball.matchId,
            innings: ball.innings,
            over: ball.overNumber,
            ball: ball.ballInOver,
            runs: ball.totalRuns,
            isWicket: ball.isWicket,
            timestamp: ball.createdAt.toISOString(),
          });
          sendSafe(client, payload, ball.seq);
        }
      }

      // 3. Flush buffered live events newer than highWaterMark (deduplicated)
      for (const item of client.buffer) {
        if (typeof item.seq === 'number' && item.seq <= highWaterMark) {
          continue;
        }
        sendSafe(client, item.raw, item.seq);
      }
      client.buffer = [];

      // 4. Switch to normal live delivery
      client.mode = 'live';
    } catch (err) {
      console.error('WebSocket replay error:', err);
      client.mode = 'live';
    }
  });

  return wss;
}
