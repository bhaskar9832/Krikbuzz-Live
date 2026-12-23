import { PrismaClient, MatchStatus } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const demoMatch = await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      teamA: 'India',
      teamB: 'Australia',
      status: MatchStatus.LIVE,
      currentInnings: 1,
      battingTeam: 'India',
      bowlingTeam: 'Australia',
      totalRuns: 0,
      wickets: 0,
      legalBalls: 0,
      currentOver: 0,
      currentRunRate: 0,
    },
  });

  console.log('Seeded demo match:', demoMatch.id, `${demoMatch.teamA} vs ${demoMatch.teamB}`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
