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

    const events = await prisma.outboxEvent.findMany({
      where: {
        aggregateId: match.id,
        eventType: { in: ['innings_change', 'match_completed'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });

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
      upcoming,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load match history',
    });
  }
});
