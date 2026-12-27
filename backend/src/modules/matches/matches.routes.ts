import { Router } from 'express';
import { UserRole } from '@prisma/client';
import { requireAuth, requireRole } from '../../middleware/auth.middleware.js';
import { getChatHandler, postChatHandler } from '../chat/chat.controller.js';
import { getLeaderboardHandler } from '../leaderboard/leaderboard.controller.js';
import {
  createPredictionHandler,
  getMyPredictionsHandler,
} from '../predictions/predictions.controller.js';
import { simulateHandler } from '../simulator/simulator.controller.js';
import {
  getMatchBallsHandler,
  getMatchHandler,
  listMatchesHandler,
} from './matches.controller.js';

import { getCachedLiveMatches } from '../../services/cricapi.service.js';
import { prisma } from '../../config/database.js';
import { answerMatchQuestion } from '../../services/gemini.service.js';
import { buildScorecardFromBalls } from '../simulation/rosters.js';

export const matchesRouter = Router();

matchesRouter.get('/', listMatchesHandler);
matchesRouter.get('/live-feed', async (_req, res) => {
  try {
    const matches = await getCachedLiveMatches();
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({ matches });
  } catch (err) {
    res.status(503).json({
      error: err instanceof Error ? err.message : 'Live feed unavailable',
    });
  }
});
matchesRouter.get('/:id', getMatchHandler);
matchesRouter.get('/:id/balls', getMatchBallsHandler);
matchesRouter.get('/:id/leaderboard', getLeaderboardHandler);
matchesRouter.get('/:id/chat', getChatHandler);
matchesRouter.post('/:id/chat', requireAuth, postChatHandler);
matchesRouter.get('/:id/predictions/me', requireAuth, getMyPredictionsHandler);
matchesRouter.post('/:id/predictions', requireAuth, createPredictionHandler);
matchesRouter.post('/:id/simulate', requireAuth, requireRole(UserRole.admin), simulateHandler);

matchesRouter.post('/:id/ask', async (req, res) => {
  const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
  if (!question) {
    res.status(400).json({ error: 'Question is required' });
    return;
  }

  try {
    const match = await prisma.match.findUnique({ where: { id: req.params.id } });
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const recent = await prisma.ball.findMany({
      where: { matchId: match.id },
      orderBy: { seq: 'desc' },
      take: 6,
    });

    const overs = `${Math.floor(match.legalBalls / 6)}.${match.legalBalls % 6}`;
    const answer = await answerMatchQuestion(question, {
      battingTeam: match.battingTeam,
      bowlingTeam: match.bowlingTeam,
      totalRuns: match.totalRuns,
      wickets: match.wickets,
      overs,
      currentRunRate: Number(match.currentRunRate).toFixed(2),
      status: match.status,
      recentBalls: recent
        .reverse()
        .map((b) => (b.isWicket ? 'W' : b.extraType === 'wide' ? 'Wd' : String(b.batsmanRuns))),
    });

    res.json({ answer });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to answer question',
    });
  }
});

matchesRouter.get('/:id/history', async (req, res) => {
  try {
    const match = await prisma.match.findUnique({ where: { id: req.params.id } });
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const [events, chatRows] = await Promise.all([
      prisma.outboxEvent.findMany({
        where: {
          aggregateId: match.id,
          eventType: { in: ['innings_change', 'match_completed'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      prisma.chatMessage.findMany({
        where: { matchId: match.id, moderationStatus: 'APPROVED' },
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { user: { select: { id: true, name: true } } },
      }),
    ]);

    const pastMessages = chatRows.reverse().map((m) => ({
      id: m.id,
      userId: m.userId,
      userName: m.user.name,
      text: m.text,
      createdAt: m.createdAt.toISOString(),
    }));

    const pastRecords = events.map((e) => {
      const payload = e.payload as Record<string, unknown>;
      return {
        id: e.id,
        eventType: e.eventType,
        innings: typeof payload.innings === 'number' ? payload.innings : null,
        battingTeam: typeof payload.battingTeam === 'string' ? payload.battingTeam : null,
        bowlingTeam: typeof payload.bowlingTeam === 'string' ? payload.bowlingTeam : null,
        firstInningsScore:
          typeof payload.firstInningsScore === 'number' ? payload.firstInningsScore : null,
        firstInningsWickets:
          typeof payload.firstInningsWickets === 'number' ? payload.firstInningsWickets : null,
        target: typeof payload.target === 'number' ? payload.target : null,
        finalRuns: typeof payload.finalRuns === 'number' ? payload.finalRuns : null,
        finalWickets: typeof payload.finalWickets === 'number' ? payload.finalWickets : null,
        reset: Boolean(payload.reset),
        timestamp: e.createdAt.toISOString(),
      };
    });

    const upcoming =
      match.status === 'COMPLETED'
        ? []
        : match.currentInnings === 1
          ? [
              {
                label: '2nd Innings (Chase)',
                battingTeam: match.bowlingTeam,
                bowlingTeam: match.battingTeam,
                note: `Follows completion of ${match.battingTeam}'s 1st innings`,
              },
            ]
          : [
              {
                label: 'Match Result',
                battingTeam: match.battingTeam,
                bowlingTeam: match.bowlingTeam,
                note: `Pending end of ${match.battingTeam}'s chase`,
              },
            ];

    res.json({
      matchId: match.id,
      status: match.status,
      currentInnings: match.currentInnings,
      pastRecords,
      pastMessages,
      upcoming,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load match history',
    });
  }
});

matchesRouter.get('/:id/scorecard', async (req, res) => {
  try {
    const match = await prisma.match.findUnique({ where: { id: req.params.id } });
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    // Find the latest demo reset boundary so previous loops never pollute the current scorecard.
    const recentInningsEvents = await prisma.outboxEvent.findMany({
      where: { aggregateId: match.id, eventType: 'innings_change' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { createdAt: true, payload: true },
    });

    const lastReset = recentInningsEvents.find((e) =>
      Boolean((e.payload as { reset?: unknown } | null)?.reset),
    );
    const lastTargetEvent = recentInningsEvents.find((e) => {
      const p = e.payload as { target?: unknown } | null;
      return typeof p?.target === 'number';
    });
    const target =
      match.currentInnings === 2 && lastTargetEvent
        ? ((lastTargetEvent.payload as { target?: number }).target ?? null)
        : null;

    const allLoopBalls = await prisma.ball.findMany({
      where: {
        matchId: match.id,
        ...(lastReset ? { createdAt: { gt: lastReset.createdAt } } : {}),
      },
      orderBy: { seq: 'asc' },
    });

    const innings1Balls = allLoopBalls.filter((b) => b.innings === 1);
    const innings2Balls = allLoopBalls.filter((b) => b.innings === 2);

    const innings1BattingTeam = match.currentInnings === 1 ? match.battingTeam : match.bowlingTeam;
    const innings1BowlingTeam = match.currentInnings === 1 ? match.bowlingTeam : match.battingTeam;

    const scorecards = [
      buildScorecardFromBalls(
        innings1Balls,
        1,
        innings1BattingTeam,
        innings1BowlingTeam,
        match.currentInnings === 1 && match.status !== 'COMPLETED',
      ),
    ];

    if (match.currentInnings >= 2 || innings2Balls.length > 0) {
      scorecards.push(
        buildScorecardFromBalls(
          innings2Balls,
          2,
          innings1BowlingTeam,
          innings1BattingTeam,
          match.currentInnings === 2 && match.status !== 'COMPLETED',
        ),
      );
    }

    res.json({
      matchId: match.id,
      status: match.status,
      currentInnings: match.currentInnings,
      teamA: match.teamA,
      teamB: match.teamB,
      target,
      innings: scorecards,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to build scorecard',
    });
  }
});

matchesRouter.get('/:id/history/:eventId/scorecard', async (req, res) => {
  try {
    const match = await prisma.match.findUnique({ where: { id: req.params.id } });
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const event = await prisma.outboxEvent.findFirst({
      where: {
        id: req.params.eventId,
        aggregateId: match.id,
        eventType: { in: ['innings_change', 'match_completed'] },
      },
      select: { id: true, eventType: true, createdAt: true, payload: true },
    });

    if (!event) {
      res.status(404).json({ error: 'Historical record not found' });
      return;
    }

    // Find the start of this specific match loop (the latest reset event before this record).
    const priorEvents = await prisma.outboxEvent.findMany({
      where: {
        aggregateId: match.id,
        eventType: 'innings_change',
        createdAt: { lt: event.createdAt },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: { createdAt: true, payload: true },
    });

    const priorReset = priorEvents.find((e) =>
      Boolean((e.payload as { reset?: unknown } | null)?.reset),
    );
    const priorInnings2 = priorEvents.find((e) => {
      const p = e.payload as { innings?: unknown; target?: unknown } | null;
      return p?.innings === 2 && typeof p?.target === 'number';
    });

    const matchBalls = await prisma.ball.findMany({
      where: {
        matchId: match.id,
        createdAt: {
          ...(priorReset ? { gt: priorReset.createdAt } : {}),
          lte: event.createdAt,
        },
      },
      orderBy: { seq: 'asc' },
    });

    const inn1Balls = matchBalls.filter((b) => b.innings === 1);
    const inn2Balls = matchBalls.filter((b) => b.innings === 2);

    const inn1BatTeam =
      ((priorReset?.payload as { battingTeam?: string } | null)?.battingTeam) || match.teamA;
    const inn1BowlTeam =
      ((priorReset?.payload as { bowlingTeam?: string } | null)?.bowlingTeam) || match.teamB;

    const innings = [];
    if (inn1Balls.length > 0) {
      innings.push(buildScorecardFromBalls(inn1Balls, 1, inn1BatTeam, inn1BowlTeam, false));
    }
    if (inn2Balls.length > 0) {
      innings.push(buildScorecardFromBalls(inn2Balls, 2, inn1BowlTeam, inn1BatTeam, false));
    }

    const eventPayload = event.payload as {
      target?: number | null;
      firstInningsScore?: number;
    };
    const target =
      typeof eventPayload?.target === 'number'
        ? eventPayload.target
        : typeof (priorInnings2?.payload as { target?: unknown } | null)?.target === 'number'
          ? ((priorInnings2?.payload as { target: number }).target)
          : null;

    let resultText: string | null = null;
    if (event.eventType === 'match_completed' && innings.length === 2) {
      const s1 = innings[0];
      const s2 = innings[1];
      if (s2.totalRuns > s1.totalRuns) {
        const wLeft = Math.max(1, 10 - s2.wickets);
        resultText = `${s2.battingTeam} won by ${wLeft} ${wLeft === 1 ? 'wicket' : 'wickets'}`;
      } else if (s1.totalRuns > s2.totalRuns) {
        const margin = s1.totalRuns - s2.totalRuns;
        resultText = `${s1.battingTeam} won by ${margin} ${margin === 1 ? 'run' : 'runs'}`;
      } else {
        resultText = 'Match tied';
      }
    }

    res.json({
      eventId: event.id,
      eventType: event.eventType,
      timestamp: event.createdAt.toISOString(),
      target,
      resultText,
      totalBalls: matchBalls.length,
      innings,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load past match details',
    });
  }
});
