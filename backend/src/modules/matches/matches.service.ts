import { prisma } from '../../config/database.js';
import { formatOvers } from './cricket.engine.js';

export async function listMatches() {
  const matches = await prisma.match.findMany({
    orderBy: { createdAt: 'asc' },
  });

  return matches.map((m) => ({
    ...m,
    overs: formatOvers(m.legalBalls),
  }));
}

export async function getMatchById(matchId: string) {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
  });

  if (!match) return null;

  const recentBalls = await prisma.ball.findMany({
    where: { matchId },
    orderBy: { seq: 'desc' },
    take: 12,
    include: { commentary: true },
  });

  return {
    ...match,
    overs: formatOvers(match.legalBalls),
    recentDeliveries: recentBalls.reverse(),
  };
}

export async function getBallsSince(matchId: string, sinceSeq: number) {
  return prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
    include: { commentary: true },
  });
}
