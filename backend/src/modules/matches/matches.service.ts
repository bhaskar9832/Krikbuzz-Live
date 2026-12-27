import { prisma } from '../../config/database.js';
import { formatOvers } from './cricket.engine.js';

interface BallWithCommentary {
  seq: number;
  matchId: string;
  innings: number;
  overNumber: number;
  ballInOver: number;
  batterId: string;
  bowlerId: string;
  totalRuns: number;
  isWicket: boolean;
  extraType: string | null;
  createdAt: Date;
  commentary: { text: string } | null;
}

export function serializeBall(b: BallWithCommentary) {
  return {
    seq: b.seq,
    matchId: b.matchId,
    innings: b.innings,
    over: b.overNumber,
    ball: b.ballInOver,
    runs: b.totalRuns,
    isWicket: b.isWicket,
    isWide: b.extraType === 'wide',
    extraType: b.extraType,
    batter: b.batterId,
    bowler: b.bowlerId,
    commentary: b.commentary?.text ?? undefined,
    timestamp: b.createdAt.toISOString(),
  };
}

export async function listMatches() {
  const matches = await prisma.match.findMany({
    orderBy: { createdAt: 'asc' },
  });

  return matches.map((m) => ({
    ...m,
    innings: m.currentInnings,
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
    innings: match.currentInnings,
    overs: formatOvers(match.legalBalls),
    recentDeliveries: recentBalls.reverse().map(serializeBall),
  };
}

export async function getBallsSince(matchId: string, sinceSeq: number) {
  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq },
    },
    orderBy: { seq: 'asc' },
    include: { commentary: true },
  });
  return balls.map(serializeBall);
}
