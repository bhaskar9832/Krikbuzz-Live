const isBrowser = typeof window !== 'undefined'

const API_BASE =
  import.meta.env.VITE_API_URL !== undefined
    ? import.meta.env.VITE_API_URL
    : import.meta.env.DEV
      ? 'http://localhost:5001'
      : ''

export const WS_BASE =
  import.meta.env.VITE_WS_URL ||
  (import.meta.env.DEV
    ? 'ws://localhost:5001/ws'
    : isBrowser
      ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`
      : 'ws://localhost:5001/ws')

export interface User {
  id: string
  name: string
  email: string
  role: 'user' | 'admin' | string
  createdAt?: string
}

export interface BallEvent {
  seq: number
  matchId?: string
  innings: number
  over: number
  ball: number
  runs: number
  isWicket?: boolean
  isWide?: boolean
  batter?: string
  bowler?: string
  commentary?: string
  timestamp?: string
}

export interface MatchSummary {
  id: string
  status: string
  battingTeam: string
  bowlingTeam: string
  totalRuns: number
  wickets: number
  overs: string
  currentRunRate: number | string
  innings?: number
  venue?: string
  recentDeliveries?: BallEvent[]
}

export interface Prediction {
  id?: string
  innings: number
  over: number
  overNumber?: number
  bucket: '0-5' | '6-10' | '11+'
  points?: number
  pointsAwarded?: number
}

export interface LeaderboardEntry {
  rank: number
  userId: string
  name: string
  totalPoints: number
  correctPredictions: number
  totalPredictions: number
}

export interface ChatMessage {
  id: string
  matchId?: string
  userId: string
  userName: string
  text: string
  createdAt?: string
  timestamp?: string
}

export interface CricApiMatch {
  id: string
  name: string
  matchType: string
  status: string
  venue: string
  date: string
  dateTimeGMT?: string
  teams: string[]
  teamInfo?: Array<{
    name: string
    shortname?: string
    img?: string
  }>
  score?: Array<{
    r: number
    w: number
    o: number
    inning: string
  }>
  matchStarted: boolean
  matchEnded: boolean
  category?: 'live' | 'upcoming' | 'recent'
}

export interface CricApiBattingRow {
  batsman?: { id?: string; name?: string }
  'dismissal-text'?: string
  r?: number
  b?: number
  '4s'?: number
  '6s'?: number
  sr?: number
}

export interface CricApiBowlingRow {
  bowler?: { id?: string; name?: string }
  o?: number
  m?: number
  r?: number
  w?: number
  eco?: number
  wd?: number
  nb?: number
}

export interface CricApiInningsScorecard {
  inning: string
  batting?: CricApiBattingRow[]
  bowling?: CricApiBowlingRow[]
  extras?: { r?: number; b?: number; lb?: number; w?: number; nb?: number; p?: number }
}

export interface CricApiScorecard extends CricApiMatch {
  scorecard?: CricApiInningsScorecard[]
}

export interface CricketFeedResponse {
  matches: CricApiMatch[]
  lastUpdated: string
  stale: boolean
  source?: string
}

export interface CricketScorecardResponse {
  scorecard: CricApiScorecard | null
  lastUpdated: string
  stale: boolean
}

export interface CricApiSeries {
  id: string
  name: string
  startDate: string
  endDate: string
  odi?: number
  t20?: number
  test?: number
  matches?: number
}

export interface CricApiSeriesInfo {
  info: CricApiSeries
  matchList: CricApiMatch[]
}

export interface MatchRecords {
  seriesId: string | null
  seriesName: string | null
  past: CricApiMatch[]
  live: CricApiMatch[]
  upcoming: CricApiMatch[]
}

export interface ScheduleDayGroup {
  date: string
  matches: CricApiMatch[]
}

export interface CricketScheduleResponse {
  daysAhead: number
  rangeStart: string
  rangeEnd: string
  totalMatches: number
  byDate: ScheduleDayGroup[]
  lastUpdated: string
  stale: boolean
  scheduler?: {
    running: boolean
    daysAhead: number
    intervalHours: number
    lastRunAt: string | null
    nextRunAt: string | null
    lastError: string | null
  }
}

export interface DemoHistoryRecord {
  id: string
  eventType: string
  innings: number | null
  battingTeam: string | null
  bowlingTeam: string | null
  firstInningsScore: number | null
  firstInningsWickets: number | null
  target: number | null
  finalRuns: number | null
  finalWickets: number | null
  reset: boolean
  timestamp: string
}

export interface DemoPastChatMessage {
  id: string
  userId: string
  userName: string
  text: string
  createdAt: string
}

export interface DemoMatchHistoryResponse {
  matchId: string
  status: string
  currentInnings: number
  pastRecords: DemoHistoryRecord[]
  pastMessages?: DemoPastChatMessage[]
  upcoming: Array<{
    label: string
    battingTeam: string
    bowlingTeam: string
    note: string
  }>
}

export interface DemoBatterRow {
  name: string
  runs: number
  balls: number
  fours: number
  sixes: number
  sr: string
  dismissal: string
  dismissedBy: string | null
  isOut: boolean
  onStrike: boolean
}

export interface DemoBowlerRow {
  name: string
  overs: string
  legalBalls: number
  maidens: number
  runs: number
  wickets: number
  economy: string
  dots: number
  wides: number
  noBalls: number
  isCurrent: boolean
}

export interface DemoInningsScorecard {
  inningsNumber: number
  battingTeam: string
  bowlingTeam: string
  totalRuns: number
  wickets: number
  legalBalls: number
  overs: string
  runRate: string
  extras: {
    total: number
    wides: number
    noBalls: number
    byes: number
    legByes: number
  }
  currentStriker: string | null
  currentNonStriker: string | null
  currentBowler: string | null
  batters: DemoBatterRow[]
  yetToBat: string[]
  bowlers: DemoBowlerRow[]
  fallOfWickets: Array<{
    wicket: number
    runs: number
    over: string
    batter: string
    dismissal: string
  }>
}

export interface DemoScorecardResponse {
  matchId: string
  status: string
  currentInnings: number
  teamA: string
  teamB: string
  target: number | null
  innings: DemoInningsScorecard[]
}

export interface DemoPastMatchDetailsResponse {
  eventId: string
  eventType: string
  timestamp: string
  target: number | null
  resultText: string | null
  totalBalls: number
  innings: DemoInningsScorecard[]
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || data?.message || `Request failed (${res.status})`)
  }
  return data as T
}

export const api = {
  signup: (body: { email: string; password: string; name: string }) =>
    request<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  me: (token: string) => request<{ user: User }>('/api/auth/me', {}, token),

  getMatches: () => request<{ matches: MatchSummary[] }>('/api/matches'),

  getLiveFeed: () => request<{ matches: CricApiMatch[] }>('/api/matches/live-feed'),

  getCricketLive: (refresh = false) =>
    request<CricketFeedResponse>(`/api/cricket/live${refresh ? '?refresh=true' : ''}`),

  getCricketUpcoming: (refresh = false) =>
    request<CricketFeedResponse>(`/api/cricket/upcoming${refresh ? '?refresh=true' : ''}`),

  getCricketSchedule: (days = 5, refresh = false) =>
    request<CricketScheduleResponse>(
      `/api/cricket/schedule?days=${days}${refresh ? '&refresh=true' : ''}`,
    ),

  getCricketRecent: (refresh = false) =>
    request<CricketFeedResponse>(`/api/cricket/recent${refresh ? '?refresh=true' : ''}`),

  getCricketScorecard: (matchId: string) =>
    request<CricketScorecardResponse>(`/api/cricket/${encodeURIComponent(matchId)}/scorecard`),

  getCricketSeries: (refresh = false) =>
    request<{ series: CricApiSeries[]; lastUpdated: string; stale: boolean }>(
      `/api/cricket/series${refresh ? '?refresh=true' : ''}`,
    ),

  getCricketSeriesInfo: (seriesId: string, refresh = false) =>
    request<{ series: CricApiSeriesInfo; lastUpdated: string; stale: boolean }>(
      `/api/cricket/series/${encodeURIComponent(seriesId)}${refresh ? '?refresh=true' : ''}`,
    ),

  getCricketMatchRecords: (matchId: string) =>
    request<{ records: MatchRecords; lastUpdated: string; stale: boolean }>(
      `/api/cricket/${encodeURIComponent(matchId)}/records`,
    ),

  getMatchHistory: (matchId: string) =>
    request<DemoMatchHistoryResponse>(`/api/matches/${encodeURIComponent(matchId)}/history`),

  getMatchScorecard: (matchId: string) =>
    request<DemoScorecardResponse>(`/api/matches/${encodeURIComponent(matchId)}/scorecard`),

  getPastMatchDetails: (matchId: string, eventId: string) =>
    request<DemoPastMatchDetailsResponse>(
      `/api/matches/${encodeURIComponent(matchId)}/history/${encodeURIComponent(eventId)}/scorecard`,
    ),

  getMatch: (id: string) => request<{ match: MatchSummary }>(`/api/matches/${id}`),

  getBallsSince: (id: string, since: number) =>
    request<{ balls: BallEvent[] }>(`/api/matches/${id}/balls?since=${since}`),

  createPrediction: (
    id: string,
    body: { innings: number; over: number; bucket: '0-5' | '6-10' | '11+' },
    token: string,
  ) =>
    request<{ prediction: Prediction }>(
      `/api/matches/${id}/predictions`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    ),

  getMyPredictions: (id: string, token: string) =>
    request<{ predictions: Prediction[] }>(`/api/matches/${id}/predictions/me`, {}, token),

  getLeaderboard: (id: string) =>
    request<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${id}/leaderboard`),

  getChat: (id: string) => request<{ messages: ChatMessage[] }>(`/api/matches/${id}/chat`),

  sendChat: (id: string, text: string, token: string) =>
    request<{ message: ChatMessage }>(
      `/api/matches/${id}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) },
      token,
    ),

  simulate: (id: string, action: 'start' | 'stop' | 'step' | 'status', token: string) =>
    request<{ status?: string; running?: boolean }>(
      `/api/matches/${id}/simulate`,
      { method: 'POST', body: JSON.stringify({ action }) },
      token,
    ),

  askMatch: (id: string, question: string) =>
    request<{ answer: string }>(`/api/matches/${id}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),
}
