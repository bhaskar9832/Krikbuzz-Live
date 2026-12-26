import { env } from '../config/env.js';
import { redis } from '../config/redis.js';

const CRICAPI_BASE = 'https://api.cricapi.com/v1';

// 15-min TTL keeps polling under CricAPI's 100-hit/day free quota.
const ALL_CACHE_KEY = 'cricapi:allMatches:v2';
const ALL_STALE_KEY = 'cricapi:allMatches:v2:stale';
// Free CricAPI plan = 100 hits/day (~14.4m/hit). Override via CRICAPI_POLL_SECONDS on paid plans.
const LIVE_TTL_SECONDS = env.CRICAPI_POLL_SECONDS;
const STALE_TTL_SECONDS = 60 * 60 * 24; // Keep last known good data for 24h on API error
const SCORECARD_TTL_SECONDS = 300;
const LEGACY_CACHE_KEY = 'cricapi:currentMatches';
const COOLDOWN_KEY = 'cricapi:quotaCooldown';
const COOLDOWN_SECONDS = 30 * 60; // Back off 30 min whenever CricAPI reports quota exceeded
const SCORECARD_NOT_FOUND_TTL_SECONDS = 60 * 60; // Negative-cache missing scorecards for 1h

let quotaBlockedUntilMs = 0;
let inFlightAllPromise: Promise<CachedResult<CricApiMatch[]>> | null = null;

function isQuotaError(message: string): boolean {
  return /\b(exceeded|limit|blocking|quota|too many requests|429)\b/i.test(message);
}

async function isInQuotaCooldown(): Promise<boolean> {
  if (Date.now() < quotaBlockedUntilMs) return true;
  if (await ensureRedis()) {
    try {
      const val = await redis.get(COOLDOWN_KEY);
      if (val) {
        quotaBlockedUntilMs = Number(val) || Date.now() + COOLDOWN_SECONDS * 1000;
        return Date.now() < quotaBlockedUntilMs;
      }
    } catch {
      // Ignore Redis read error
    }
  }
  return false;
}

async function triggerQuotaCooldown(reason: string): Promise<void> {
  quotaBlockedUntilMs = Date.now() + COOLDOWN_SECONDS * 1000;
  console.warn(`CricAPI quota cooldown active for ${COOLDOWN_SECONDS / 60}m: ${reason}`);
  if (await ensureRedis()) {
    await redis.set(COOLDOWN_KEY, String(quotaBlockedUntilMs), 'EX', COOLDOWN_SECONDS).catch(() => {});
  }
}

export type RealMatchCategory = 'live' | 'upcoming' | 'recent';

export interface CricApiMatch {
  id: string;
  name: string;
  matchType: string;
  status: string;
  venue: string;
  date: string;
  dateTimeGMT?: string;
  teams: string[];
  teamInfo?: Array<{
    name: string;
    shortname?: string;
    img?: string;
  }>;
  score?: Array<{
    r: number;
    w: number;
    o: number;
    inning: string;
  }>;
  matchStarted: boolean;
  matchEnded: boolean;
  series_id?: string;
  category?: RealMatchCategory;
}

export interface CricApiSeries {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  odi?: number;
  t20?: number;
  test?: number;
  squads?: number;
  matches?: number;
}

export interface CricApiSeriesInfo {
  info: CricApiSeries;
  matchList: CricApiMatch[];
}

export interface MatchRecords {
  seriesId: string | null;
  seriesName: string | null;
  past: CricApiMatch[];
  live: CricApiMatch[];
  upcoming: CricApiMatch[];
}

export interface CricApiBattingRow {
  batsman?: { id?: string; name?: string };
  'dismissal-text'?: string;
  r?: number;
  b?: number;
  '4s'?: number;
  '6s'?: number;
  sr?: number;
}

export interface CricApiBowlingRow {
  bowler?: { id?: string; name?: string };
  o?: number;
  m?: number;
  r?: number;
  w?: number;
  eco?: number;
  wd?: number;
  nb?: number;
}

export interface CricApiInningsScorecard {
  inning: string;
  batting?: CricApiBattingRow[];
  bowling?: CricApiBowlingRow[];
  extras?: { r?: number; b?: number; lb?: number; w?: number; nb?: number; p?: number };
}

export interface CricApiScorecard {
  id: string;
  name: string;
  matchType: string;
  status: string;
  venue: string;
  date: string;
  teams: string[];
  score?: CricApiMatch['score'];
  scorecard?: CricApiInningsScorecard[];
  matchStarted: boolean;
  matchEnded: boolean;
}

export interface CachedResult<T> {
  data: T;
  lastUpdated: string;
  stale: boolean;
}

interface StoredEnvelope<T> {
  data: T;
  lastUpdated: string;
}

let inMemoryAll: StoredEnvelope<CricApiMatch[]> | null = null;

const LIVE_STATUS_RE =
  /\b(stumps|lunch|tea|drinks|dinner|day\s+\d+|innings\s+break|rain|delayed|bad\s+light|wet\s+outfield|need\s+\d+|trail\s+by|lead\s+by|opt\s+to|won\s+the\s+toss|in\s+progress|live|batting|bowling|suspended|interrupted|inspection)\b/i;
const ENDED_STATUS_RE =
  /\b(won\s+by|win\s+by|beat|defeated|match\s+drawn|match\s+tied|no\s+result|abandoned|cancelled|canceled|called\s+off|walkover|finished|completed|result\s+declared)\b/i;

function getMaxMatchDurationMs(matchType?: string): number {
  const t = (matchType || '').toLowerCase();
  if (t.includes('test') || t.includes('first')) {
    return 6 * 24 * 60 * 60 * 1000; // 6 days max window for multi-day Tests
  }
  if (t.includes('odi') || t.includes('list')) {
    return 14 * 60 * 60 * 1000; // 14 hours max for ODIs (incl. delays)
  }
  // T20 / T10 / The Hundred
  return 8 * 60 * 60 * 1000;
}

function parseMatchStartMs(m: CricApiMatch): number | null {
  const raw = m.dateTimeGMT || m.date;
  if (!raw) return null;
  const normalized = raw.includes('T') ? (raw.endsWith('Z') ? raw : `${raw}Z`) : `${raw}T00:00:00Z`;
  const ms = new Date(normalized).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function classifyMatch(m: CricApiMatch, nowMs = Date.now()): RealMatchCategory {
  const status = (m.status || '').trim();

  // 1. Explicit completion / result text always wins.
  if (m.matchEnded || ENDED_STATUS_RE.test(status)) {
    return 'recent';
  }

  // 2. Check actual match timestamp against wall-clock time BEFORE trusting `matchStarted`.
  const startMs = parseMatchStartMs(m);
  if (startMs !== null) {
    const raw = m.dateTimeGMT || m.date || '';
    const hasExactTime = raw.includes('T');
    const maxDurationMs = hasExactTime
      ? getMaxMatchDurationMs(m.matchType)
      : getMaxMatchDurationMs(m.matchType) + 24 * 60 * 60 * 1000;

    // Match start time is already older than the maximum possible duration → finished match!
    if (nowMs - startMs > maxDurationMs) {
      return 'recent';
    }

    // Match hasn't even started yet (> 5 min in the future) and has no score/live text.
    if (hasExactTime && startMs - nowMs > 5 * 60 * 1000 && !(m.score && m.score.length > 0)) {
      return 'upcoming';
    }
  }

  // 3. Ongoing / delayed / break status or live score present within valid time window.
  if (m.matchStarted || (m.score && m.score.length > 0) || LIVE_STATUS_RE.test(status)) {
    return 'live';
  }
  return 'upcoming';
}

function dedupeMatches(raw: CricApiMatch[]): CricApiMatch[] {
  const byId = new Map<string, CricApiMatch>();
  const seenFixture = new Set<string>();

  for (const m of raw) {
    if (!m?.id) continue;
    const category = classifyMatch(m);
    const normalizedTeams = (m.teams ?? []).map((t) => t.trim().toLowerCase()).sort().join(' vs ');
    const fixtureKey = `${category}:${normalizedTeams || m.name.trim().toLowerCase()}:${m.date || ''}`;

    if (byId.has(m.id) || seenFixture.has(fixtureKey)) continue;
    byId.set(m.id, { ...m, category });
    seenFixture.add(fixtureKey);
  }

  return Array.from(byId.values());
}

async function ensureRedis(): Promise<boolean> {
  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    return redis.status === 'ready';
  } catch {
    return false;
  }
}

async function readEnvelope<T>(key: string): Promise<StoredEnvelope<T> | null> {
  const ready = await ensureRedis();
  if (!ready) return null;
  try {
    const raw = await redis.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as StoredEnvelope<T>;
  } catch {
    return null;
  }
}

async function writeEnvelope<T>(key: string, value: StoredEnvelope<T>, ttlSeconds: number): Promise<void> {
  const ready = await ensureRedis();
  if (!ready) return;
  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch {
    // Ignore transient Redis write failures
  }
}

async function fetchCricApiPage(
  endpoint: 'currentMatches' | 'matches',
  offset: number,
): Promise<{ ok: boolean; status: number; data: CricApiMatch[]; reason?: string }> {
  const url = `${CRICAPI_BASE}/${endpoint}?apikey=${encodeURIComponent(env.CRICAPI_KEY!)}&offset=${offset}`;
  const res = await fetch(url);
  if (!res.ok) {
    return { ok: false, status: res.status, data: [], reason: `HTTP ${res.status}` };
  }
  const json = (await res.json()) as {
    status?: string;
    data?: CricApiMatch[];
    reason?: string;
  };
  if (json.status !== 'success' && isQuotaError(json.reason || '')) {
    await triggerQuotaCooldown(json.reason || 'Quota limit reached');
  }
  return {
    ok: json.status === 'success',
    status: res.status,
    data: json.data ?? [],
    reason: json.reason,
  };
}

async function fetchAllRawFromCricApi(): Promise<CricApiMatch[]> {
  if (!env.CRICAPI_KEY) {
    throw new Error('CRICAPI_KEY is not configured in .env');
  }

  // Fetch page 1 of currentMatches + page 1 of matches (2 API hits total per refresh cycle,
  // staying safely under 100 hits/day when cached for 30 min or fetched on demand).
  // Also fetch page 2 of currentMatches only if page 1 is full (25 items) so major Test
  // matches like AUS vs NZ or SA vs ENG are not cut off by domestic fixtures.
  const [currentP0, scheduleP0] = await Promise.all([
    fetchCricApiPage('currentMatches', 0),
    fetchCricApiPage('matches', 0),
  ]);

  let currentP1Data: CricApiMatch[] = [];
  if (currentP0.ok && currentP0.data.length >= 25) {
    const currentP1 = await fetchCricApiPage('currentMatches', 25).catch(() => null);
    if (currentP1?.ok) {
      currentP1Data = currentP1.data;
    }
  }

  if (!currentP0.ok && !scheduleP0.ok) {
    throw new Error(currentP0.reason || scheduleP0.reason || `CricAPI request failed (${currentP0.status})`);
  }

  const merged = dedupeMatches([...currentP0.data, ...currentP1Data, ...scheduleP0.data]);
  if (merged.length === 0) {
    throw new Error('CricAPI returned no matches');
  }
  return merged;
}

export async function getAllCachedMatches(forceRefresh = false): Promise<CachedResult<CricApiMatch[]>> {
  if (!forceRefresh) {
    const fresh = await readEnvelope<CricApiMatch[]>(ALL_CACHE_KEY);
    if (fresh) {
      inMemoryAll = fresh;
      return { data: fresh.data, lastUpdated: fresh.lastUpdated, stale: false };
    }
  }

  // Stop hitting CricAPI immediately if the daily quota circuit breaker is active.
  if (await isInQuotaCooldown()) {
    const staleRedis = await readEnvelope<CricApiMatch[]>(ALL_STALE_KEY);
    if (staleRedis) {
      inMemoryAll = staleRedis;
      return { data: staleRedis.data, lastUpdated: staleRedis.lastUpdated, stale: true };
    }
    if (inMemoryAll) {
      return { data: inMemoryAll.data, lastUpdated: inMemoryAll.lastUpdated, stale: true };
    }
    throw new Error('Cricket API daily quota reached; cooling down.');
  }

  // Single-flight deduplication: concurrent callers share 1 upstream request.
  if (inFlightAllPromise) {
    return inFlightAllPromise;
  }

  inFlightAllPromise = (async () => {
    try {
      const matches = await fetchAllRawFromCricApi();
      const envelope: StoredEnvelope<CricApiMatch[]> = {
        data: matches,
        lastUpdated: new Date().toISOString(),
      };
      inMemoryAll = envelope;
      await Promise.all([
        writeEnvelope(ALL_CACHE_KEY, envelope, LIVE_TTL_SECONDS),
        writeEnvelope(ALL_STALE_KEY, envelope, STALE_TTL_SECONDS),
      ]);
      return { data: matches, lastUpdated: envelope.lastUpdated, stale: false };
    } catch (err) {
      if (err instanceof Error && isQuotaError(err.message)) {
        await triggerQuotaCooldown(err.message);
      }
      // Never overwrite valid cached data with an empty response on API failure.
      const staleRedis = await readEnvelope<CricApiMatch[]>(ALL_STALE_KEY);
      if (staleRedis) {
        inMemoryAll = staleRedis;
        return { data: staleRedis.data, lastUpdated: staleRedis.lastUpdated, stale: true };
      }
      if (inMemoryAll) {
        return { data: inMemoryAll.data, lastUpdated: inMemoryAll.lastUpdated, stale: true };
      }
      throw err;
    } finally {
      inFlightAllPromise = null;
    }
  })();

  return inFlightAllPromise;
}

export async function getMatchesByCategory(
  category: RealMatchCategory,
  forceRefresh = false,
): Promise<CachedResult<CricApiMatch[]>> {
  const all = await getAllCachedMatches(forceRefresh);
  const nowMs = Date.now();
  // Always re-classify against current wall-clock time so yesterday's matches never stay LIVE.
  const filtered = all.data
    .map((m) => ({ ...m, category: classifyMatch(m, nowMs) }))
    .filter((m) => m.category === category)
    .sort((a, b) => {
      // Prioritize Test & International matches above domestic fixtures when live
      if (category === 'live') {
        const score = (m: CricApiMatch) =>
          m.matchType === 'test' ? 0 : m.matchType === 'odi' ? 1 : m.matchType === 't20' ? 2 : 3;
        const diff = score(a) - score(b);
        if (diff !== 0) return diff;
      }
      const ta = new Date(a.dateTimeGMT || a.date).getTime() || 0;
      const tb = new Date(b.dateTimeGMT || b.date).getTime() || 0;
      // Recent matches newest-first; live & upcoming soonest-first.
      return category === 'recent' ? tb - ta : ta - tb;
    });

  return {
    data: filtered,
    lastUpdated: all.lastUpdated,
    stale: all.stale,
  };
}

export async function fetchCurrentMatches(): Promise<CricApiMatch[]> {
  const all = await fetchAllRawFromCricApi();
  return all
    .filter((m) => !m.matchEnded)
    .sort((a, b) => {
      if (a.matchStarted !== b.matchStarted) return a.matchStarted ? -1 : 1;
      return new Date(a.date).getTime() - new Date(b.date).getTime();
    });
}

export async function fetchMatchInfo(cricApiMatchId: string): Promise<CricApiMatch | null> {
  if (!env.CRICAPI_KEY) {
    throw new Error('CRICAPI_KEY is not configured in .env');
  }

  const res = await fetch(
    `${CRICAPI_BASE}/match_info?apikey=${encodeURIComponent(env.CRICAPI_KEY)}&id=${encodeURIComponent(cricApiMatchId)}`,
  );
  if (!res.ok) {
    throw new Error(`CricAPI match_info failed (${res.status})`);
  }

  const json = (await res.json()) as { status?: string; data?: CricApiMatch; reason?: string };
  if (json.status !== 'success') {
    throw new Error(json.reason || 'CricAPI match_info returned an error');
  }

  return json.data ?? null;
}

export async function getCachedMatchScorecard(
  cricApiMatchId: string,
): Promise<CachedResult<CricApiScorecard | null>> {
  const cacheKey = `cricapi:scorecard:${cricApiMatchId}`;
  const staleKey = `${cacheKey}:stale`;

  const fresh = await readEnvelope<CricApiScorecard>(cacheKey);
  if (fresh) {
    return { data: fresh.data, lastUpdated: fresh.lastUpdated, stale: false };
  }

  // Never request scorecards for unstarted upcoming matches or during quota cooldown.
  const all = await getAllCachedMatches().catch(() => null);
  const summary = all?.data.find((m) => m.id === cricApiMatchId);
  if (summary && !summary.matchStarted) {
    return {
      data: { ...summary, scorecard: [] },
      lastUpdated: all?.lastUpdated ?? new Date().toISOString(),
      stale: all?.stale ?? false,
    };
  }
  if (await isInQuotaCooldown()) {
    const stale = await readEnvelope<CricApiScorecard>(staleKey);
    if (stale) return { data: stale.data, lastUpdated: stale.lastUpdated, stale: true };
    if (summary && all) {
      return { data: { ...summary, scorecard: [] }, lastUpdated: all.lastUpdated, stale: true };
    }
    throw new Error('Cricket API daily quota reached; cooling down.');
  }

  if (!env.CRICAPI_KEY) {
    throw new Error('CRICAPI_KEY is not configured in .env');
  }

  try {
    const res = await fetch(
      `${CRICAPI_BASE}/match_scorecard?apikey=${encodeURIComponent(env.CRICAPI_KEY)}&id=${encodeURIComponent(cricApiMatchId)}`,
    );
    if (!res.ok) {
      throw new Error(`CricAPI match_scorecard failed (${res.status})`);
    }
    const json = (await res.json()) as {
      status?: string;
      data?: CricApiScorecard;
      reason?: string;
    };
    if (json.status !== 'success' || !json.data) {
      const reason = json.reason || 'Scorecard unavailable';
      if (isQuotaError(reason)) {
        await triggerQuotaCooldown(reason);
      } else if (/not found/i.test(reason) && summary) {
        // Negative-cache missing scorecards for 1 hour so repeated clicks consume 0 hits.
        await writeEnvelope<CricApiScorecard>(
          cacheKey,
          { data: { ...summary, scorecard: [] }, lastUpdated: new Date().toISOString() },
          SCORECARD_NOT_FOUND_TTL_SECONDS,
        );
      }
      throw new Error(reason);
    }
    const envelope: StoredEnvelope<CricApiScorecard> = {
      data: json.data,
      lastUpdated: new Date().toISOString(),
    };
    await Promise.all([
      writeEnvelope(cacheKey, envelope, SCORECARD_TTL_SECONDS),
      writeEnvelope(staleKey, envelope, STALE_TTL_SECONDS),
    ]);
    return { data: json.data, lastUpdated: envelope.lastUpdated, stale: false };
  } catch (err) {
    const stale = await readEnvelope<CricApiScorecard>(staleKey);
    if (stale) {
      return { data: stale.data, lastUpdated: stale.lastUpdated, stale: true };
    }
    // Fall back to match summary from the cached list
    const all = await getAllCachedMatches().catch(() => null);
    const summary = all?.data.find((m) => m.id === cricApiMatchId);
    if (summary && all) {
      return {
        data: { ...summary, scorecard: [] },
        lastUpdated: all.lastUpdated,
        stale: true,
      };
    }
    throw err;
  }
}

export async function refreshLiveMatchesCache(): Promise<CricApiMatch[]> {
  const result = await getAllCachedMatches();
  const active = result.data.filter((m) => !m.matchEnded);
  if (await ensureRedis()) {
    await redis.set(LEGACY_CACHE_KEY, JSON.stringify(active), 'EX', LIVE_TTL_SECONDS).catch(() => {});
  }
  return active;
}

export async function getCachedLiveMatches(): Promise<CricApiMatch[]> {
  const result = await getAllCachedMatches();
  return result.data
    .filter((m) => !m.matchEnded)
    .sort((a, b) => {
      if (a.matchStarted !== b.matchStarted) return a.matchStarted ? -1 : 1;
      return new Date(a.date).getTime() - new Date(b.date).getTime();
    });
}

const SERIES_LIST_CACHE_KEY = 'cricapi:seriesList:v1';
const SERIES_LIST_STALE_KEY = 'cricapi:seriesList:v1:stale';
const SERIES_TTL_SECONDS = 1800; // 30 minutes (schedules change rarely)

export async function getCachedSeriesList(
  forceRefresh = false,
): Promise<CachedResult<CricApiSeries[]>> {
  if (!forceRefresh) {
    const fresh = await readEnvelope<CricApiSeries[]>(SERIES_LIST_CACHE_KEY);
    if (fresh) {
      return { data: fresh.data, lastUpdated: fresh.lastUpdated, stale: false };
    }
  }

  if (!env.CRICAPI_KEY) {
    throw new Error('CRICAPI_KEY is not configured in .env');
  }

  try {
    const res = await fetch(
      `${CRICAPI_BASE}/series?apikey=${encodeURIComponent(env.CRICAPI_KEY)}&offset=0`,
    );
    if (!res.ok) {
      throw new Error(`CricAPI series request failed (${res.status})`);
    }
    const json = (await res.json()) as {
      status?: string;
      data?: CricApiSeries[];
      reason?: string;
    };
    if (json.status !== 'success') {
      throw new Error(json.reason || 'CricAPI series returned an error');
    }
    const list = (json.data ?? []).filter((s) => s?.id && s?.name);
    const envelope: StoredEnvelope<CricApiSeries[]> = {
      data: list,
      lastUpdated: new Date().toISOString(),
    };
    await Promise.all([
      writeEnvelope(SERIES_LIST_CACHE_KEY, envelope, SERIES_TTL_SECONDS),
      writeEnvelope(SERIES_LIST_STALE_KEY, envelope, STALE_TTL_SECONDS),
    ]);
    return { data: list, lastUpdated: envelope.lastUpdated, stale: false };
  } catch (err) {
    const stale = await readEnvelope<CricApiSeries[]>(SERIES_LIST_STALE_KEY);
    if (stale) {
      return { data: stale.data, lastUpdated: stale.lastUpdated, stale: true };
    }
    throw err;
  }
}

export async function getCachedSeriesInfo(
  seriesId: string,
  forceRefresh = false,
): Promise<CachedResult<CricApiSeriesInfo>> {
  const cacheKey = `cricapi:seriesInfo:${seriesId}`;
  const staleKey = `${cacheKey}:stale`;

  if (!forceRefresh) {
    const fresh = await readEnvelope<CricApiSeriesInfo>(cacheKey);
    if (fresh) {
      return { data: fresh.data, lastUpdated: fresh.lastUpdated, stale: false };
    }
  }

  if (!env.CRICAPI_KEY) {
    throw new Error('CRICAPI_KEY is not configured in .env');
  }

  try {
    const res = await fetch(
      `${CRICAPI_BASE}/series_info?apikey=${encodeURIComponent(env.CRICAPI_KEY)}&id=${encodeURIComponent(seriesId)}`,
    );
    if (!res.ok) {
      throw new Error(`CricAPI series_info failed (${res.status})`);
    }
    const json = (await res.json()) as {
      status?: string;
      data?: CricApiSeriesInfo;
      reason?: string;
    };
    if (json.status !== 'success' || !json.data) {
      throw new Error(json.reason || 'Series schedule unavailable');
    }
    const normalized: CricApiSeriesInfo = {
      info: json.data.info,
      matchList: dedupeMatches(json.data.matchList ?? []).sort((a, b) => {
        const ta = new Date(a.dateTimeGMT || a.date).getTime() || 0;
        const tb = new Date(b.dateTimeGMT || b.date).getTime() || 0;
        return ta - tb;
      }),
    };
    const envelope: StoredEnvelope<CricApiSeriesInfo> = {
      data: normalized,
      lastUpdated: new Date().toISOString(),
    };
    await Promise.all([
      writeEnvelope(cacheKey, envelope, SERIES_TTL_SECONDS),
      writeEnvelope(staleKey, envelope, STALE_TTL_SECONDS),
    ]);
    return { data: normalized, lastUpdated: envelope.lastUpdated, stale: false };
  } catch (err) {
    const stale = await readEnvelope<CricApiSeriesInfo>(staleKey);
    if (stale) {
      return { data: stale.data, lastUpdated: stale.lastUpdated, stale: true };
    }
    throw err;
  }
}

export async function getMatchRecordsFromCricApi(
  matchId: string,
): Promise<CachedResult<MatchRecords>> {
  const all = await getAllCachedMatches();
  const target = all.data.find((m) => m.id === matchId);

  // Prefer official series schedule (past + live + future) when series_id is present.
  if (target?.series_id) {
    try {
      const series = await getCachedSeriesInfo(target.series_id);
      const list = series.data.matchList;
      return {
        data: {
          seriesId: target.series_id,
          seriesName: series.data.info?.name ?? null,
          past: list.filter((m) => classifyMatch(m) === 'recent'),
          live: list.filter((m) => classifyMatch(m) === 'live'),
          upcoming: list.filter((m) => classifyMatch(m) === 'upcoming'),
        },
        lastUpdated: series.lastUpdated,
        stale: series.stale,
      };
    } catch {
      // Fall through to cached fixture matching below (still 100% real API data).
    }
  }

  const teamSet = new Set((target?.teams ?? []).map((t) => t.trim().toLowerCase()));
  const related = all.data.filter((m) => {
    if (target?.series_id && m.series_id === target.series_id) return true;
    if (teamSet.size >= 2) {
      const mTeams = (m.teams ?? []).map((t) => t.trim().toLowerCase());
      return mTeams.every((t) => teamSet.has(t)) && mTeams.length >= 2;
    }
    return false;
  });

  const byDateAsc = (a: CricApiMatch, b: CricApiMatch) =>
    (new Date(a.dateTimeGMT || a.date).getTime() || 0) -
    (new Date(b.dateTimeGMT || b.date).getTime() || 0);
  const byDateDesc = (a: CricApiMatch, b: CricApiMatch) => -byDateAsc(a, b);

  return {
    data: {
      seriesId: target?.series_id ?? null,
      seriesName: null,
      past: related.filter((m) => classifyMatch(m) === 'recent').sort(byDateDesc),
      live: related.filter((m) => classifyMatch(m) === 'live').sort(byDateAsc),
      upcoming: related.filter((m) => classifyMatch(m) === 'upcoming').sort(byDateAsc),
    },
    lastUpdated: all.lastUpdated,
    stale: all.stale,
  };
}

export interface ScheduleDayGroup {
  date: string; // YYYY-MM-DD
  matches: CricApiMatch[];
}

export interface FiveDaySchedule {
  daysAhead: number;
  rangeStart: string;
  rangeEnd: string;
  totalMatches: number;
  byDate: ScheduleDayGroup[];
}

const SCHEDULE_CACHE_KEY = 'cricapi:schedule:next5days:v1';
const SCHEDULE_STALE_KEY = 'cricapi:schedule:next5days:v1:stale';
const SCHEDULE_TTL_SECONDS = 6 * 60 * 60; // 6 hours (4 cycles/day)

let inMemorySchedule: StoredEnvelope<FiveDaySchedule> | null = null;

function toIsoDate(input: Date): string {
  return input.toISOString().slice(0, 10);
}

function buildScheduleGroups(
  matches: CricApiMatch[],
  daysAhead: number,
  now = new Date(),
): FiveDaySchedule {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const end = new Date(start.getTime() + daysAhead * 24 * 60 * 60 * 1000);
  const startMs = start.getTime();
  const endMs = end.getTime();

  const grouped = new Map<string, CricApiMatch[]>();
  // Pre-seed empty day buckets so the UI shows every day in the 5-day window cleanly.
  for (let d = 0; d < daysAhead; d++) {
    const dayKey = toIsoDate(new Date(startMs + d * 24 * 60 * 60 * 1000));
    grouped.set(dayKey, []);
  }

  for (const m of matches) {
    if (m.matchEnded) continue;
    const rawDate = m.dateTimeGMT || m.date;
    const ms = new Date(rawDate).getTime();
    if (!Number.isFinite(ms)) continue;
    if (ms < startMs || ms >= endMs) continue;
    const dayKey = toIsoDate(new Date(ms));
    const list = grouped.get(dayKey);
    if (list) {
      list.push(m);
    }
  }

  const byDate: ScheduleDayGroup[] = [];
  let totalMatches = 0;
  for (const [date, list] of grouped.entries()) {
    list.sort(
      (a, b) =>
        (new Date(a.dateTimeGMT || a.date).getTime() || 0) -
        (new Date(b.dateTimeGMT || b.date).getTime() || 0),
    );
    totalMatches += list.length;
    byDate.push({ date, matches: list });
  }

  return {
    daysAhead,
    rangeStart: toIsoDate(start),
    rangeEnd: toIsoDate(new Date(endMs - 1)),
    totalMatches,
    byDate,
  };
}

export async function refreshUpcomingScheduleCache(
  daysAhead = 5,
): Promise<CachedResult<FiveDaySchedule>> {
  if (!env.CRICAPI_KEY) {
    throw new Error('CRICAPI_KEY is not configured in .env');
  }

  if (await isInQuotaCooldown()) {
    const staleRedis = await readEnvelope<FiveDaySchedule>(SCHEDULE_STALE_KEY);
    if (staleRedis) {
      return { data: staleRedis.data, lastUpdated: staleRedis.lastUpdated, stale: true };
    }
    throw new Error('Cricket API daily quota reached; cooling down.');
  }

  try {
    // Fetch up to 2 pages of /matches (<=2 API hits per 6h cycle = <=8 hits/day total).
    const p0 = await fetchCricApiPage('matches', 0);
    let pages: CricApiMatch[] = [...p0.data];
    if (p0.ok && p0.data.length >= 25) {
      const p1 = await fetchCricApiPage('matches', 25).catch(() => null);
      if (p1?.ok) {
        pages = [...pages, ...p1.data];
      }
    }
    if (!p0.ok) {
      throw new Error(p0.reason || `CricAPI schedule failed (${p0.status})`);
    }

    const deduped = dedupeMatches(pages);
    const schedule = buildScheduleGroups(deduped, daysAhead);
    const envelope: StoredEnvelope<FiveDaySchedule> = {
      data: schedule,
      lastUpdated: new Date().toISOString(),
    };
    inMemorySchedule = envelope;
    await Promise.all([
      writeEnvelope(SCHEDULE_CACHE_KEY, envelope, SCHEDULE_TTL_SECONDS),
      writeEnvelope(SCHEDULE_STALE_KEY, envelope, STALE_TTL_SECONDS),
    ]);
    return { data: schedule, lastUpdated: envelope.lastUpdated, stale: false };
  } catch (err) {
    const staleRedis = await readEnvelope<FiveDaySchedule>(SCHEDULE_STALE_KEY);
    if (staleRedis) {
      inMemorySchedule = staleRedis;
      return { data: staleRedis.data, lastUpdated: staleRedis.lastUpdated, stale: true };
    }
    if (inMemorySchedule) {
      return { data: inMemorySchedule.data, lastUpdated: inMemorySchedule.lastUpdated, stale: true };
    }
    // Fallback to filtering the already-cached all-matches list (0 extra API hits).
    const all = await getAllCachedMatches().catch(() => null);
    if (all) {
      return {
        data: buildScheduleGroups(all.data, daysAhead),
        lastUpdated: all.lastUpdated,
        stale: true,
      };
    }
    throw err;
  }
}

export async function getCachedUpcomingSchedule(
  daysAhead = 5,
  forceRefresh = false,
): Promise<CachedResult<FiveDaySchedule>> {
  if (!forceRefresh) {
    const fresh = await readEnvelope<FiveDaySchedule>(SCHEDULE_CACHE_KEY);
    if (fresh && fresh.data.daysAhead === daysAhead) {
      inMemorySchedule = fresh;
      return { data: fresh.data, lastUpdated: fresh.lastUpdated, stale: false };
    }
  }
  return refreshUpcomingScheduleCache(daysAhead);
}
