import { prisma } from '../../config/database.js';

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalPredictions: number;
}

export async function getMatchLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const predictions = await prisma.prediction.findMany({
    where: { matchId },
    include: {
      user: {
        select: { id: true, name: true },
      },
    },
  });

  const byUser = new Map<
    string,
    { userId: string; name: string; totalPoints: number; correctPredictions: number; totalPredictions: number }
  >();

  for (const p of predictions) {
    const existing = byUser.get(p.userId) ?? {
      userId: p.user.id,
      name: p.user.name,
      totalPoints: 0,
      correctPredictions: 0,
      totalPredictions: 0,
    };

    existing.totalPredictions += 1;
    existing.totalPoints += p.pointsAwarded;
    if (p.pointsAwarded === 10) {
      existing.correctPredictions += 1;
    }

    byUser.set(p.userId, existing);
  }

  const sorted = Array.from(byUser.values()).sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.correctPredictions !== a.correctPredictions) {
      return b.correctPredictions - a.correctPredictions;
    }
    return a.name.localeCompare(b.name);
  });

  return sorted.map((entry, idx) => ({
    rank: idx + 1,
    ...entry,
  }));
}
