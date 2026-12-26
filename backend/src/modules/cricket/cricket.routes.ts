import { Router } from 'express';
import {
  getAllCachedMatches,
  getCachedMatchScorecard,
  getCachedSeriesInfo,
  getCachedSeriesList,
  getCachedUpcomingSchedule,
  getMatchRecordsFromCricApi,
  getMatchesByCategory,
} from '../../services/cricapi.service.js';
import { getScheduleWorkerStatus } from '../../workers/schedule.worker.js';

export const cricketRouter = Router();

const MATCH_ID_RE = /^[a-zA-Z0-9-]+$/;

cricketRouter.get('/live', async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  try {
    const result = await getMatchesByCategory('live', forceRefresh);
    res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'public, max-age=60');
    res.json({
      matches: result.data,
      lastUpdated: result.lastUpdated,
      stale: result.stale,
      source: 'cricapi',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch live matches',
    });
  }
});

cricketRouter.get('/schedule', async (req, res) => {
  const rawDays = Number(req.query.days ?? 5);
  const days = Number.isFinite(rawDays) ? Math.min(14, Math.max(1, Math.floor(rawDays))) : 5;
  const forceRefresh = req.query.refresh === 'true';

  try {
    const result = await getCachedUpcomingSchedule(days, forceRefresh);
    res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'public, max-age=300');
    res.json({
      ...result.data,
      lastUpdated: result.lastUpdated,
      stale: result.stale,
      scheduler: getScheduleWorkerStatus(),
      source: 'cricapi',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch upcoming schedule',
    });
  }
});

cricketRouter.get('/upcoming', async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  try {
    const result = await getMatchesByCategory('upcoming', forceRefresh);
    res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'public, max-age=300');
    res.json({
      matches: result.data,
      lastUpdated: result.lastUpdated,
      stale: result.stale,
      source: 'cricapi',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch upcoming matches',
    });
  }
});

cricketRouter.get('/recent', async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  try {
    const result = await getMatchesByCategory('recent', forceRefresh);
    res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'public, max-age=300');
    res.json({
      matches: result.data,
      lastUpdated: result.lastUpdated,
      stale: result.stale,
      source: 'cricapi',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch recent matches',
    });
  }
});

cricketRouter.get('/series', async (req, res) => {
  const forceRefresh = req.query.refresh === 'true';
  try {
    const result = await getCachedSeriesList(forceRefresh);
    res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'public, max-age=300');
    res.json({
      series: result.data,
      lastUpdated: result.lastUpdated,
      stale: result.stale,
      source: 'cricapi',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch series list',
    });
  }
});

cricketRouter.get('/series/:seriesId', async (req, res) => {
  const { seriesId } = req.params;
  if (!MATCH_ID_RE.test(seriesId)) {
    res.status(400).json({ error: 'Invalid series ID' });
    return;
  }
  const forceRefresh = req.query.refresh === 'true';
  try {
    const result = await getCachedSeriesInfo(seriesId, forceRefresh);
    res.setHeader('Cache-Control', forceRefresh ? 'no-store' : 'public, max-age=300');
    res.json({
      series: result.data,
      lastUpdated: result.lastUpdated,
      stale: result.stale,
      source: 'cricapi',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch series schedule',
    });
  }
});

cricketRouter.get('/:matchId/records', async (req, res) => {
  const { matchId } = req.params;
  if (!MATCH_ID_RE.test(matchId)) {
    res.status(400).json({ error: 'Invalid match ID' });
    return;
  }
  try {
    const result = await getMatchRecordsFromCricApi(matchId);
    res.setHeader('Cache-Control', 'public, max-age=120');
    res.json({
      records: result.data,
      lastUpdated: result.lastUpdated,
      stale: result.stale,
      source: 'cricapi',
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch match records',
    });
  }
});

cricketRouter.get('/:matchId/info', async (req, res) => {
  const { matchId } = req.params;
  if (!MATCH_ID_RE.test(matchId)) {
    res.status(400).json({ error: 'Invalid match ID' });
    return;
  }

  try {
    const all = await getAllCachedMatches();
    const match = all.data.find((m) => m.id === matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found in feed cache' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({
      match,
      lastUpdated: all.lastUpdated,
      stale: all.stale,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch match info',
    });
  }
});

cricketRouter.get('/:matchId/scorecard', async (req, res) => {
  const { matchId } = req.params;
  if (!MATCH_ID_RE.test(matchId)) {
    res.status(400).json({ error: 'Invalid match ID' });
    return;
  }

  try {
    const result = await getCachedMatchScorecard(matchId);
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json({
      scorecard: result.data,
      lastUpdated: result.lastUpdated,
      stale: result.stale,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch scorecard',
    });
  }
});
