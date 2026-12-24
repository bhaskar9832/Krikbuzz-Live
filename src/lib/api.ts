const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.VITE_API_URL ||
  'http://localhost:5001'

export const WS_BASE =
  process.env.NEXT_PUBLIC_WS_URL ||
  process.env.VITE_WS_URL ||
  'ws://localhost:5001/ws'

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
  bucket: '0-5' | '6-10' | '11+'
  points?: number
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
}
