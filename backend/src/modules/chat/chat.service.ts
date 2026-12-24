import { ModerationStatus } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { redis } from '../../config/redis.js';
import { moderateChatMessage } from '../../services/gemini.service.js';

const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_SEC = 10;

export class ChatError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
  }
}

async function checkChatRateLimit(userId: string): Promise<void> {
  if (redis.status === 'wait') {
    await redis.connect();
  }
  const key = `ratelimit:chat:${userId}`;
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, RATE_LIMIT_WINDOW_SEC);
  }
  if (count > RATE_LIMIT_MAX) {
    throw new ChatError(429, 'Rate limit exceeded: max 5 messages per 10 seconds');
  }
}

export async function getRecentChatMessages(matchId: string) {
  const messages = await prisma.chatMessage.findMany({
    where: {
      matchId,
      moderationStatus: ModerationStatus.APPROVED,
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      user: {
        select: { id: true, name: true },
      },
    },
  });

  return messages.reverse().map((m) => ({
    id: m.id,
    matchId: m.matchId,
    userId: m.userId,
    userName: m.user.name,
    text: m.text,
    createdAt: m.createdAt.toISOString(),
  }));
}

export async function postChatMessage(params: {
  matchId: string;
  userId: string;
  text: string;
}) {
  const { matchId, userId, text } = params;

  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) {
    throw new ChatError(404, 'Match not found');
  }

  await checkChatRateLimit(userId);

  let moderation;
  try {
    moderation = await moderateChatMessage(text);
  } catch {
    throw new ChatError(503, 'Chat moderation service is temporarily unavailable');
  }

  if (!moderation.allowed) {
    throw new ChatError(422, moderation.reason ?? 'Message rejected by moderation');
  }

  return prisma.$transaction(async (tx) => {
    const saved = await tx.chatMessage.create({
      data: {
        matchId,
        userId,
        text,
        moderationStatus: ModerationStatus.APPROVED,
      },
      include: {
        user: { select: { id: true, name: true } },
      },
    });

    const payload = {
      type: 'chat',
      id: saved.id,
      matchId: saved.matchId,
      userId: saved.userId,
      userName: saved.user.name,
      text: saved.text,
      timestamp: saved.createdAt.toISOString(),
    };

    await tx.outboxEvent.create({
      data: {
        aggregateId: matchId,
        eventType: 'chat',
        payload,
      },
    });

    return payload;
  });
}
