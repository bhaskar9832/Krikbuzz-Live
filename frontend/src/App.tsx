

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import {
  api,
  ApiError,
  WS_BASE,
  type BallEvent,
  type ChatMessage,
  type CricApiMatch,
  type CricApiScorecard,
  type CricketScheduleResponse,
  type DemoMatchHistoryResponse,
  type DemoPastMatchDetailsResponse,
  type DemoScorecardResponse,
  type LeaderboardEntry,
  type MatchRecords,
  type MatchSummary,
  type Prediction,
  type User,
} from './lib/api'
import { getTeamEmblem, getTeamFlag, getTeamFlagSvgUrl } from './lib/teamFlags'

const icons = {
  pulse: 'M2 12h5l3-7 4 14 3-7h5',
  trophy:
    'M8 21h8m-4-4v4M7 4h10v8a5 5 0 0 1-10 0V4ZM7 6H3v3a4 4 0 0 0 4 4m10-7h4v3a4 4 0 0 1-4 4',
  chat: 'M20 11.5a8 8 0 0 1-8 8 9 9 0 0 1-3.5-.7L4 20l1.2-4.3A8 8 0 1 1 20 11.5ZM8 12h.01m4 0h.01m4 0h.01',
  spark: 'M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6L12 2Z',
  pin: 'M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0ZM12 10h.01',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  bolt: 'm13 2-9 12h7l-1 8 10-12h-7l1-8Z',
  target: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-4 0a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-5 0h.01',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2',
  send: 'm22 2-7 20-4-9-9-4 20-7Zm0 0L11 13',
  chevron: 'm9 18 6-6-6-6',
  pause: 'M9 5v14m6-14v14',
  play: 'm8 5 12 7-12 7V5Z',
}
type IconName = keyof typeof icons
function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d={icons[name]} />
    </svg>
  )
}

const TOKEN_KEY = 'krikbuzz_token'
const BUCKETS: Array<'0-5' | '6-10' | '11+'> = ['0-5', '6-10', '11+']
const nav = [
  { label: 'Match Centre', icon: 'pulse' },
  { label: 'Leaderboard', icon: 'trophy' },
  { label: 'Fan Chat', icon: 'chat' },
] as const
const prompts = ['Current run rate?', 'Last over recap', 'Match score?']

const MATCH_ENDED_RE =
  /\b(won\s+by|win\s+by|beat|defeated|match\s+drawn|match\s+tied|no\s+result|abandoned|cancelled|canceled|called\s+off|walkover|finished|completed|result\s+declared)\b/i
const MATCH_HOLD_RE =
  /\b(stumps|lunch|tea|drinks|dinner|rain|delayed|bad\s+light|wet\s+outfield|innings\s+break|suspended|postponed|interrupted|inspection|toss\s+delayed|no\s+play|play\s+stopped|halt|hold|cover)\b/i

function isMatchOnHold(status?: string | null): boolean {
  if (!status) return false
  return MATCH_HOLD_RE.test(status) && !MATCH_ENDED_RE.test(status)
}

function getRealMatchBadge(m: CricApiMatch): 'COMPLETED' | 'ON HOLD' | 'LIVE' | 'UPCOMING' {
  const status = (m.status || '').trim()
  if (m.matchEnded || MATCH_ENDED_RE.test(status)) return 'COMPLETED'

  // Check actual match timestamp before ever labeling LIVE (prevents yesterday's T20s showing LIVE).
  const raw = m.dateTimeGMT || m.date || ''
  if (raw) {
    const normalized = raw.includes('T') ? (raw.endsWith('Z') ? raw : `${raw}Z`) : `${raw}T00:00:00Z`
    const startMs = new Date(normalized).getTime()
    if (Number.isFinite(startMs)) {
      const t = (m.matchType || '').toLowerCase()
      const baseMax =
        t.includes('test') || t.includes('first')
          ? 6 * 24 * 60 * 60 * 1000
          : t.includes('odi') || t.includes('list')
            ? 14 * 60 * 60 * 1000
            : 8 * 60 * 60 * 1000
      const maxDuration = raw.includes('T') ? baseMax : baseMax + 24 * 60 * 60 * 1000
      const nowMs = Date.now()
      if (nowMs - startMs > maxDuration) return 'COMPLETED'
      if (raw.includes('T') && startMs - nowMs > 5 * 60 * 1000 && !(m.score && m.score.length > 0)) {
        return isMatchOnHold(status) ? 'ON HOLD' : 'UPCOMING'
      }
    }
  }

  if (isMatchOnHold(status)) return 'ON HOLD'
  if (m.matchStarted || (m.score && m.score.length > 0)) return 'LIVE'
  return 'UPCOMING'
}

function splitMatchTitle(m: CricApiMatch): { series: string; title: string } {
  const parts = (m.name || '').split(',').map((p) => p.trim()).filter(Boolean)
  if (parts.length >= 3) {
    return {
      series: parts.slice(2).join(', '),
      title: parts.slice(0, 2).join(', '),
    }
  }
  if (parts.length === 2) {
    return {
      series: parts[1],
      title: parts[0],
    }
  }
  return {
    series: (m.matchType || 'Match').toUpperCase(),
    title: m.name || m.teams?.join(' vs ') || 'Fixture',
  }
}

function formatDateHeading(rawDate: string): string {
  const d = new Date(rawDate)
  if (!Number.isFinite(d.getTime())) return rawDate.toUpperCase() || 'SCHEDULE'
  return d
    .toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    })
    .toUpperCase()
}

function formatMatchDateKey(m: CricApiMatch): string {
  const raw = m.dateTimeGMT || m.date || ''
  const d = new Date(raw)
  if (!Number.isFinite(d.getTime())) return raw || 'unknown'
  return d.toISOString().slice(0, 10)
}

function formatMatchRightColumn(m: CricApiMatch): { primary: string; secondary: string } {
  if (m.score?.length) {
    return {
      primary: m.score.map((s) => `${s.r}/${s.w} (${s.o} ov)`).join(' · '),
      secondary: m.status || '',
    }
  }
  const raw = m.dateTimeGMT || m.date
  const d = raw ? new Date(raw) : null
  if (d && Number.isFinite(d.getTime()) && raw.includes('T')) {
    const now = new Date()
    const todayKey = now.toISOString().slice(0, 10)
    const tomorrowKey = new Date(now.getTime() + 86400000).toISOString().slice(0, 10)
    const mKey = d.toISOString().slice(0, 10)
    const dayTag = mKey === todayKey ? ' (Today)' : mKey === tomorrowKey ? ' (Tomorrow)' : ''
    const localTime = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    const gmtTime = d.toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
    })
    return {
      primary: `${localTime}${dayTag}`,
      secondary: `${gmtTime} GMT / ${localTime} LOCAL`,
    }
  }
  return {
    primary: m.date || 'TBA',
    secondary: m.status || '',
  }
}

function groupMatchesByDate(list: CricApiMatch[]) {
  const map = new Map<string, CricApiMatch[]>()
  for (const m of list) {
    const key = formatMatchDateKey(m)
    const group = map.get(key)
    if (group) group.push(m)
    else map.set(key, [m])
  }
  return Array.from(map.entries()).map(([key, matches]) => ({
    key,
    heading: formatDateHeading(matches[0]?.dateTimeGMT || matches[0]?.date || key),
    matches,
  }))
}

const card = 'rounded-[18px] border border-line bg-[#0b1222] shadow-[0_2px_3px_#19251b05]'
const control = 'min-h-11 rounded-xl border border-line bg-[#0b1222] px-3 hover:bg-[#132038]'

const ballLabel = (b: BallEvent) =>
  b.isWicket ? 'W' : b.isWide ? 'Wd' : String(b.runs)

const highlight = (ball: string) =>
  ball === 'W'
    ? 'bg-[#ffebe8] text-[#9e322b]'
    : ball === '6'
      ? 'bg-[#176245] text-white'
      : ball === '4'
        ? 'bg-[#def3c5] text-[#315519]'
        : 'bg-[#132038] text-ink'

const initialsFor = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || 'KB'

const avatarColors = [
  'bg-[#e5f2d4] text-[#335319]',
  'bg-[#eae4fa] text-[#513689]',
  'bg-[#f7e8c9] text-[#704b0a]',
  'bg-[#dfedf2] text-[#285265]',
  'bg-[#f7e4e1] text-[#742c26]',
]
const colorFor = (name: string) => {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0
  return avatarColors[Math.abs(hash) % avatarColors.length]
}

function FieldArt() {
  return (
    <svg viewBox="0 0 470 305" className="h-auto w-full" fill="none" aria-hidden="true">
      <defs>
        <pattern id="field-grid" width="20" height="20" patternUnits="userSpaceOnUse">
          <path d="M20 0H0v20" stroke="#c3efaa" strokeOpacity=".11" />
        </pattern>
        <radialGradient id="field-glow">
          <stop stopColor="#86c960" stopOpacity=".29" />
          <stop offset="1" stopColor="#86c960" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="shot">
          <stop stopColor="#d1ff84" />
          <stop offset="1" stopColor="#d1ff84" stopOpacity=".08" />
        </linearGradient>
      </defs>
      <ellipse cx="270" cy="152" rx="198" ry="150" fill="url(#field-glow)" />
      <path
        d="M54 152a205 132 0 1 0 410 0 205 132 0 1 0-410 0"
        stroke="#8fb78c"
        strokeOpacity=".24"
        strokeDasharray="3 5"
      />
      <ellipse
        cx="259"
        cy="152"
        rx="186"
        ry="115"
        fill="url(#field-grid)"
        stroke="#a1c39c"
        strokeOpacity=".52"
      />
      <ellipse cx="259" cy="152" rx="171" ry="101" stroke="#a1c39c" strokeOpacity=".23" />
      <ellipse
        cx="259"
        cy="152"
        rx="111"
        ry="69"
        stroke="#c3efaa"
        strokeOpacity=".44"
        strokeDasharray="4 5"
      />
      <path
        d="M74 152h370M259 37v230"
        stroke="#c3efaa"
        strokeOpacity=".24"
        strokeDasharray="2 5"
      />
      <rect
        x="219"
        y="139"
        width="80"
        height="26"
        rx="2"
        stroke="#b9dca1"
        strokeOpacity=".7"
        fill="#aed584"
        fillOpacity=".13"
      />
      <path d="M228 138v28m62-28v28" stroke="#b9dca1" strokeOpacity=".6" />
      <path
        d="M232 152Q274 72 385 78"
        stroke="url(#shot)"
        strokeWidth="2"
        strokeDasharray="4 5"
      />
      {[
        [153, 109],
        [138, 194],
        [286, 224],
        [347, 165],
        [364, 206],
        [330, 110],
        [177, 225],
        [401, 130],
        [300, 67],
      ].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="3" fill="#a2c29a" fillOpacity=".63" />
      ))}
      <circle cx="232" cy="152" r="5" fill="#d1ff84" />
      <circle cx="385" cy="78" r="14" stroke="#d1ff84" strokeOpacity=".43" />
      <circle cx="385" cy="78" r="8" stroke="#d1ff84" strokeOpacity=".68" />
      <circle cx="385" cy="78" r="4" fill="#d1ff84" />
      <path
        d="M58 51v-9h9m369 0h9v9M58 254v9h9m369 0h9v-9"
        stroke="#c3efaa"
        strokeOpacity=".47"
      />
    </svg>
  )
}

function findTeamLogo(
  match: CricApiMatch | null,
  teamName: string,
): string | undefined {
  if (!match?.teamInfo?.length) return undefined
  const lower = teamName.trim().toLowerCase()
  return match.teamInfo.find(
    (t) =>
      t.name?.toLowerCase() === lower ||
      t.shortname?.toLowerCase() === lower,
  )?.img
}

function TeamFlagIcon({ name }: { name: string }) {
  const svgUrl = getTeamFlagSvgUrl(name)
  if (svgUrl) {
    return (
      <img
        src={svgUrl}
        alt=""
        aria-hidden="true"
        width={18}
        height={12}
        className="inline-block h-[12px] w-[18px] shrink-0 rounded-[2px] object-cover align-middle ring-1 ring-white/15"
      />
    )
  }
  const fallback = getTeamFlag(name) ?? getTeamEmblem(name)?.emoji
  if (!fallback) return null
  return <span aria-hidden="true">{fallback}</span>
}

function TeamBadge({
  code,
  secondary = false,
  imgUrl,
}: {
  code: string
  secondary?: boolean
  imgUrl?: string
}) {
  const [imgFailed, setImgFailed] = useState(false)
  const svgUrl = getTeamFlagSvgUrl(code)
  const flag = getTeamFlag(code)
  const emblem = getTeamEmblem(code)

  // Prefer crisp vector SVG flags for international teams (never blurry low-res PNGs).
  if (svgUrl) {
    return (
      <span
        className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full border border-white/25 bg-[#070e1c] shadow-sm"
        aria-hidden="true"
      >
        <img
          src={svgUrl}
          alt={code}
          className="size-full object-cover"
        />
      </span>
    )
  }

  // Use official team logo (with crisp contain framing) for franchise/domestic clubs.
  if (imgUrl && !imgFailed) {
    return (
      <span
        className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full border border-white/20 bg-white p-1"
        aria-hidden="true"
      >
        <img
          src={imgUrl}
          alt={code}
          className="size-full object-contain"
          onError={() => setImgFailed(true)}
        />
      </span>
    )
  }

  return (
    <span
      style={
        !flag && emblem
          ? { backgroundColor: emblem.bg, color: emblem.text }
          : undefined
      }
      className={`grid size-10 shrink-0 place-items-center rounded-full border border-white/20 font-display font-bold ${
        flag || emblem ? 'text-xl' : 'text-xs'
      } ${
        !flag && emblem
          ? ''
          : secondary
            ? 'bg-[#f5e9e8] text-[#852c34]'
            : 'bg-[#e1edff] text-[#234286]'
      }`}
      aria-hidden="true"
    >
      {flag || emblem?.emoji || code.slice(0, 3).toUpperCase()}
    </span>
  )
}

function SectionTitle({
  icon,
  children,
  aside,
}: {
  icon: IconName
  children: ReactNode
  aside?: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2.5 font-display text-[19px] font-bold tracking-[-0.015em]">
        <Icon name={icon} />
        {children}
      </h2>
      {aside}
    </div>
  )
}

export default function HomePage() {
  const [view, setView] = useState<string>('Match Centre')
  const [tab, setTab] = useState('Live Feed')

  // Auth state
  const [token, setToken] = useState<string | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [authModalOpen, setAuthModalOpen] = useState(false)
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login')
  const [authName, setAuthName] = useState('')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)

  // Match & Live state
  const [matchId, setMatchId] = useState<string>('demo')
  const [match, setMatch] = useState<MatchSummary | null>(null)
  const [feedMode, setFeedMode] = useState<'demo' | 'live' | 'upcoming' | 'recent'>('demo')
  const [realMatches, setRealMatches] = useState<Record<'live' | 'upcoming' | 'recent', CricApiMatch[]>>({
    live: [],
    upcoming: [],
    recent: [],
  })
  const [feedMeta, setFeedMeta] = useState<{ lastUpdated: string; stale: boolean } | null>(null)
  const [feedRefreshing, setFeedRefreshing] = useState(false)
  const [feedError, setFeedError] = useState('')
  const [selectedLiveMatch, setSelectedLiveMatch] = useState<CricApiMatch | null>(null)
  const [realScorecard, setRealScorecard] = useState<CricApiScorecard | null>(null)
  const [scorecardLoading, setScorecardLoading] = useState(false)
  const [realRecords, setRealRecords] = useState<MatchRecords | null>(null)
  const [recordsLoading, setRecordsLoading] = useState(false)
  const [schedule5d, setSchedule5d] = useState<CricketScheduleResponse | null>(null)
  const [demoHistory, setDemoHistory] = useState<DemoMatchHistoryResponse | null>(null)
  const [demoScorecard, setDemoScorecard] = useState<DemoScorecardResponse | null>(null)
  const [scorecardInningsIdx, setScorecardInningsIdx] = useState<number>(0)
  const [expandedPastId, setExpandedPastId] = useState<string | null>(null)
  const [pastDetails, setPastDetails] = useState<DemoPastMatchDetailsResponse | null>(null)
  const [pastDetailsLoading, setPastDetailsLoading] = useState(false)
  const [balls, setBalls] = useState<BallEvent[]>([])
  const [wsConnected, setWsConnected] = useState(false)
  const [backendError, setBackendError] = useState('')
  const lastSeqRef = useRef<number>(0)
  const matchDetailsRef = useRef<HTMLDivElement>(null)

  const selectRealMatch = useCallback((m: CricApiMatch) => {
    setSelectedLiveMatch(m)
    window.setTimeout(() => {
      matchDetailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 60)
  }, [])

  // Predictions & Leaderboard
  const [bucket, setBucket] = useState<'0-5' | '6-10' | '11+'>('6-10')
  const [myPredictions, setMyPredictions] = useState<Prediction[]>([])
  const [predictionNotice, setPredictionNotice] = useState('')
  const [predictionLoading, setPredictionLoading] = useState(false)
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])

  // Fan Chat
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [msg, setMsg] = useState('')
  const [chatNotice, setChatNotice] = useState('')
  const [chatSending, setChatSending] = useState(false)

  // Ask the Match
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [asked, setAsked] = useState('')
  const [assistantOpen, setAssistantOpen] = useState(false)

  // Hydrate auth token
  useEffect(() => {
    const saved = window.localStorage.getItem(TOKEN_KEY)
    if (!saved) return
    setToken(saved)
    api
      .me(saved)
      .then((res) => setUser(res.user))
      .catch(() => {
        window.localStorage.removeItem(TOKEN_KEY)
        setToken(null)
        setUser(null)
      })
  }, [])

  // Load initial match list & match details
  const loadMatchData = useCallback(async (id: string) => {
    try {
      setBackendError('')
      const [{ match: m }, { leaderboard: lb }, { messages: chatMsgs }] = await Promise.all([
        api.getMatch(id),
        api.getLeaderboard(id),
        api.getChat(id),
      ])
      setMatch(m)
      setLeaderboard(lb)
      setMessages(chatMsgs)

      const recent = m.recentDeliveries ?? []
      if (recent.length > 0) {
        setBalls(recent)
        lastSeqRef.current = Math.max(...recent.map((b) => b.seq))
      } else {
        const { balls: recovered } = await api.getBallsSince(id, 0)
        setBalls(recovered)
        if (recovered.length > 0) {
          lastSeqRef.current = Math.max(...recovered.map((b) => b.seq))
        }
      }
    } catch (err) {
      setBackendError(
        err instanceof Error ? err.message : 'Unable to connect to backend at localhost:5001',
      )
    }
  }, [])

  const loadRealFeeds = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setFeedRefreshing(true)
    try {
      const liveRes = await api.getCricketLive(forceRefresh)
      const [upcomingRes, recentRes, scheduleRes] = await Promise.all([
        api.getCricketUpcoming(false),
        api.getCricketRecent(false),
        api.getCricketSchedule(5, forceRefresh).catch(() => null),
      ])
      if (scheduleRes) {
        setSchedule5d(scheduleRes)
      }
      setRealMatches({
        live: liveRes.matches,
        upcoming: upcomingRes.matches,
        recent: recentRes.matches,
      })
      setFeedMeta({
        lastUpdated: liveRes.lastUpdated || upcomingRes.lastUpdated || recentRes.lastUpdated,
        stale: liveRes.stale || upcomingRes.stale || recentRes.stale,
      })
      setFeedError('')
      setSelectedLiveMatch((curr) => {
        if (!curr) return curr
        const pool = [...liveRes.matches, ...upcomingRes.matches, ...recentRes.matches]
        return pool.find((m) => m.id === curr.id) ?? curr
      })
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load real cricket matches')
    } finally {
      if (forceRefresh) setFeedRefreshing(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    void loadRealFeeds(false)
    // Auto-sync from backend cache every 15s (keeps clock-based LIVE/COMPLETED accurate with 0 extra API quota hits).
    const syncTimer = window.setInterval(() => {
      if (active) void loadRealFeeds(false)
    }, 15_000)
    api
      .getMatches()
      .then(({ matches }) => {
        if (!active) return
        const targetId = matches[0]?.id || 'demo'
        setMatchId(targetId)
        loadMatchData(targetId)
      })
      .catch(() => {
        if (active) loadMatchData('demo')
      })
    return () => {
      active = false
      window.clearInterval(syncTimer)
    }
  }, [loadMatchData, loadRealFeeds])

  // Fetch real match scorecard + series/fixture past & upcoming records when a real match is selected
  useEffect(() => {
    if (!selectedLiveMatch?.id) {
      setRealScorecard(null)
      setRealRecords(null)
      return
    }
    let active = true
    setScorecardLoading(true)
    setRecordsLoading(true)
    // Skip scorecard API call for unstarted matches (avoids "Scorecard not found" quota errors).
    if (selectedLiveMatch.matchStarted) {
      api
        .getCricketScorecard(selectedLiveMatch.id)
        .then((res) => {
          if (!active) return
          setRealScorecard(res.scorecard)
          if (res.lastUpdated) {
            setFeedMeta({ lastUpdated: res.lastUpdated, stale: res.stale })
          }
        })
        .catch(() => {
          if (!active) return
          setRealScorecard(null)
        })
        .finally(() => {
          if (active) setScorecardLoading(false)
        })
    } else {
      setRealScorecard(null)
      setScorecardLoading(false)
    }
    api
      .getCricketMatchRecords(selectedLiveMatch.id)
      .then((res) => {
        if (!active) return
        setRealRecords(res.records)
      })
      .catch(() => {
        if (!active) return
        setRealRecords(null)
      })
      .finally(() => {
        if (active) setRecordsLoading(false)
      })
    return () => {
      active = false
    }
  }, [selectedLiveMatch?.id])

  // Load real persisted history, past chat messages & upcoming stage for Demo match
  useEffect(() => {
    if (!matchId) return
    let active = true
    const loadHistory = () => {
      api
        .getMatchHistory(matchId)
        .then((res) => {
          if (active) setDemoHistory(res)
        })
        .catch(() => {
          if (active) setDemoHistory(null)
        })
    }
    loadHistory()
    const historyTimer = window.setInterval(() => {
      if (active && tab === 'Records') loadHistory()
    }, 5000)
    return () => {
      active = false
      window.clearInterval(historyTimer)
    }
  }, [matchId, match?.innings, match?.status, tab])

  // Load full Demo Scorecard (batting, bowling, extras, FOW) derived from PostgreSQL balls
  useEffect(() => {
    if (!matchId || feedMode !== 'demo') return
    let active = true
    const loadScorecard = () => {
      api
        .getMatchScorecard(matchId)
        .then((res) => {
          if (!active) return
          setDemoScorecard(res)
          setScorecardInningsIdx((curr) =>
            curr < res.innings.length ? curr : Math.max(0, res.innings.length - 1),
          )
        })
        .catch(() => {})
    }
    loadScorecard()
    const scTimer = window.setInterval(() => {
      if (active) loadScorecard()
    }, 3000)
    return () => {
      active = false
      window.clearInterval(scTimer)
    }
  }, [matchId, feedMode, match?.innings])

  // Load user's predictions when authenticated
  useEffect(() => {
    if (!token || !matchId) {
      setMyPredictions([])
      return
    }
    api
      .getMyPredictions(matchId, token)
      .then((res) => setMyPredictions(res.predictions))
      .catch(() => {})
  }, [token, matchId])

  // WebSocket connection with ?since=${lastSeq} and auto-reconnect
  useEffect(() => {
    if (!matchId) return
    let ws: WebSocket | null = null
    let reconnectTimer: number | null = null
    let leaderboardTimer: number | null = null
    let closed = false

    const scheduleLeaderboardRefresh = () => {
      if (leaderboardTimer) return
      leaderboardTimer = window.setTimeout(() => {
        leaderboardTimer = null
        api
          .getLeaderboard(matchId)
          .then((res) => {
            if (!closed) setLeaderboard(res.leaderboard)
          })
          .catch(() => {})
      }, 2000)
    }

    const connect = () => {
      if (closed) return
      const url = `${WS_BASE}?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`
      ws = new WebSocket(url)

      ws.onopen = () => {
        setWsConnected(true)
      }

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data)
          if (payload.type === 'ball') {
            const seq = Number(payload.seq)
            if (seq <= lastSeqRef.current) return
            lastSeqRef.current = seq

            const newBall: BallEvent = {
              seq,
              matchId: payload.matchId,
              innings: payload.innings ?? 1,
              over: payload.over ?? 0,
              ball: payload.ball ?? 0,
              runs: payload.runs ?? 0,
              isWicket: Boolean(payload.isWicket),
              isWide: Boolean(payload.isWide),
              batter: payload.batter,
              bowler: payload.bowler,
              commentary: payload.commentary,
              timestamp: payload.timestamp,
            }

            setBalls((prev) =>
              prev.some((b) => b.seq === newBall.seq)
                ? prev
                : [...prev, newBall].slice(-100),
            )
            setMatch((prev) => {
              if (!prev) return prev
              const isNewInnings =
                typeof payload.innings === 'number' &&
                prev.innings !== undefined &&
                payload.innings !== prev.innings
              const totalRuns = isNewInnings ? newBall.runs : (prev.totalRuns ?? 0) + newBall.runs
              const wickets = isNewInnings
                ? newBall.isWicket
                  ? 1
                  : 0
                : (prev.wickets ?? 0) + (newBall.isWicket ? 1 : 0)
              const legalBalls = newBall.over * 6 + newBall.ball
              const oversStr = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
              const crr = legalBalls > 0 ? ((totalRuns * 6) / legalBalls).toFixed(2) : '0.00'
              return {
                ...prev,
                innings: payload.innings ?? prev.innings,
                battingTeam: payload.battingTeam ?? (isNewInnings ? prev.bowlingTeam : prev.battingTeam),
                bowlingTeam: payload.bowlingTeam ?? (isNewInnings ? prev.battingTeam : prev.bowlingTeam),
                totalRuns,
                wickets,
                overs: oversStr,
                currentRunRate: crr,
              }
            })

            // Debounced leaderboard refresh at end of over (prevents replay fetch storms)
            if (newBall.ball === 6) {
              scheduleLeaderboardRefresh()
            }
          } else if (payload.type === 'innings_change') {
            setBalls([])
            setMatch((prev) =>
              prev
                ? {
                    ...prev,
                    status: 'LIVE',
                    innings: payload.innings ?? prev.innings,
                    battingTeam: payload.battingTeam ?? prev.bowlingTeam,
                    bowlingTeam: payload.bowlingTeam ?? prev.battingTeam,
                    totalRuns: 0,
                    wickets: 0,
                    overs: '0.0',
                    currentRunRate: '0.00',
                  }
                : prev,
            )
          } else if (payload.type === 'match_completed') {
            setMatch((prev) => (prev ? { ...prev, status: 'COMPLETED' } : prev))
          } else if (payload.type === 'commentary') {
            const seq = Number(payload.seq)
            if (typeof payload.text === 'string' && payload.text) {
              setBalls((prev) =>
                prev.map((b) => (b.seq === seq ? { ...b, commentary: payload.text } : b)),
              )
            }
          } else if (payload.type === 'chat') {
            const incoming: ChatMessage = {
              id: payload.id,
              matchId: payload.matchId,
              userId: payload.userId,
              userName: payload.userName,
              text: payload.text,
              timestamp: payload.timestamp,
              createdAt: payload.timestamp,
            }
            setMessages((prev) =>
              prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming],
            )
          }
        } catch {
          // Ignore malformed WS frames
        }
      }

      ws.onclose = () => {
        setWsConnected(false)
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 2000)
        }
      }

      ws.onerror = () => {
        ws?.close()
      }
    }

    connect()

    return () => {
      closed = true
      if (reconnectTimer) window.clearTimeout(reconnectTimer)
      if (leaderboardTimer) window.clearTimeout(leaderboardTimer)
      if (ws) {
        if (ws.readyState === WebSocket.CONNECTING) {
          ws.onopen = () => ws?.close()
        } else if (ws.readyState === WebSocket.OPEN) {
          ws.close()
        }
      }
    }
  }, [matchId])

  const parsedOvers = useMemo(() => {
    const [ovStr, ballStr] = (match?.overs || '0.0').split('.')
    const completedOvers = Number(ovStr) || 0
    const ballsInOver = Number(ballStr) || 0
    return { completedOvers, ballsInOver }
  }, [match?.overs])

  const currentOverNumber = parsedOvers.completedOvers + 1
  const nextOverIndex = parsedOvers.completedOvers + 1 // 0-indexed for backend API
  const nextOverNumber = nextOverIndex + 1 // 1-indexed display label
  const finished =
    match?.status?.toUpperCase() === 'COMPLETED' ||
    match?.status?.toUpperCase() === 'FINISHED'

  const currentOverBalls = useMemo(() => {
    const targetInnings = match?.innings ?? 1
    const targetOver = parsedOvers.completedOvers
    // Walk backwards from the most recent ball so old demo loops never leak into "This Over".
    const result: BallEvent[] = []
    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i]
      if (b.innings === targetInnings && b.over === targetOver) {
        result.push(b)
      } else if (result.length > 0) {
        break
      }
    }
    return result.reverse()
  }, [balls, match?.innings, parsedOvers.completedOvers])
  const lastBall = balls[balls.length - 1]

  const realTeamScores = useMemo(() => {
    if (!selectedLiveMatch) return { primary: null, secondary: null }
    const scores = selectedLiveMatch.score ?? []
    const t0 = (selectedLiveMatch.teams?.[0] ?? '').toLowerCase()
    const t1 = (selectedLiveMatch.teams?.[1] ?? '').toLowerCase()
    const t0Matches = scores.filter((s) => t0 && s.inning.toLowerCase().startsWith(t0))
    const t1Matches = scores.filter((s) => t1 && s.inning.toLowerCase().startsWith(t1))
    const primary = t0Matches[t0Matches.length - 1] ?? scores[0] ?? null
    const secondary = t1Matches[t1Matches.length - 1] ?? (primary === scores[0] ? scores[1] ?? null : scores[0] ?? null)
    return { primary, secondary }
  }, [selectedLiveMatch])

  const predictionForNextOver = useMemo(
    () =>
      myPredictions.find(
        (p) =>
          p.innings === (match?.innings ?? 1) &&
          (p.over ?? p.overNumber) === nextOverIndex,
      ),
    [myPredictions, match?.innings, nextOverIndex],
  )

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault()
    setAuthError('')
    setAuthLoading(true)
    try {
      const res =
        authMode === 'signup'
          ? await api.signup({ name: authName.trim(), email: authEmail.trim(), password: authPassword })
          : await api.login({ email: authEmail.trim(), password: authPassword })

      window.localStorage.setItem(TOKEN_KEY, res.token)
      setToken(res.token)
      setUser(res.user)
      setAuthModalOpen(false)
      setAuthPassword('')
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed')
    } finally {
      setAuthLoading(false)
    }
  }

  function handleLogout() {
    window.localStorage.removeItem(TOKEN_KEY)
    setToken(null)
    setUser(null)
    setMyPredictions([])
  }

  async function handleTogglePastRecord(eventId: string) {
    if (expandedPastId === eventId) {
      setExpandedPastId(null)
      setPastDetails(null)
      return
    }
    setExpandedPastId(eventId)
    setPastDetails(null)
    setPastDetailsLoading(true)
    try {
      const data = await api.getPastMatchDetails(matchId, eventId)
      setPastDetails(data)
    } catch {
      setPastDetails(null)
    } finally {
      setPastDetailsLoading(false)
    }
  }

  async function handlePredict() {
    if (!token) {
      setAuthModalOpen(true)
      return
    }
    setPredictionNotice('')
    setPredictionLoading(true)
    try {
      const { prediction } = await api.createPrediction(
        matchId,
        { innings: match?.innings ?? 1, over: nextOverIndex, bucket },
        token,
      )
      setMyPredictions((prev) => [...prev, prediction])
      setPredictionNotice(`Locked ${bucket} runs for Over ${nextOverNumber}.`)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setPredictionNotice(err.message || 'Over already started or already predicted.')
      } else {
        setPredictionNotice(err instanceof Error ? err.message : 'Could not save prediction.')
      }
    } finally {
      setPredictionLoading(false)
    }
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault()
    const text = msg.trim()
    if (!text) return
    if (!token) {
      setAuthModalOpen(true)
      return
    }
    setChatSending(true)
    setChatNotice('')
    try {
      const { message } = await api.sendChat(matchId, text, token)
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]))
      setMsg('')
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) setChatNotice('Slow down — max 5 messages per 10 seconds.')
        else if (err.status === 422) setChatNotice('Message rejected by AI moderation.')
        else if (err.status === 503) setChatNotice('Chat moderation is temporarily unavailable.')
        else setChatNotice(err.message)
      } else {
        setChatNotice('Failed to send message.')
      }
    } finally {
      setChatSending(false)
    }
  }

  async function handleSimulate(action: 'start' | 'stop' | 'step') {
    if (!token || user?.role !== 'admin') return
    try {
      await api.simulate(matchId, action, token)
      await loadMatchData(matchId)
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : 'Simulator action failed')
    }
  }

  async function ask(value: string) {
    const text = value.trim()
    if (!text) return
    setAsked(text)
    setQuestion('')
    setAssistantOpen(true)
    setAnswer('Thinking…')
    try {
      const res = await api.askMatch(matchId, text)
      setAnswer(res.answer)
    } catch (err) {
      setAnswer(err instanceof Error ? err.message : 'Unable to answer right now.')
    }
  }

  function chat(full = false) {
    return (
      <section className={`${card} p-5`}>
        <SectionTitle
          icon="chat"
          aside={
            <span className="rounded-full bg-[#132038] px-2.5 py-1 text-xs font-bold text-[#fbbf24]">
              {wsConnected ? 'LIVE ROOM' : 'CONNECTING'}
            </span>
          }
        >
          Fan Chat
        </SectionTitle>
        <div
          className={`mt-3 space-y-3 overflow-y-auto ${
            full ? 'max-h-[420px] min-h-[190px]' : 'max-h-[180px]'
          }`}
          aria-live="polite"
        >
          {(full ? messages : messages.slice(-4)).map((message) => (
            <div key={message.id} className="flex items-start gap-2.5">
              <span
                className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold ${colorFor(
                  message.userName,
                )}`}
              >
                {initialsFor(message.userName)}
              </span>
              <div className="min-w-0 text-sm">
                <span className="font-bold">{message.userName}</span>
                <p className="break-words text-muted">{message.text}</p>
              </div>
            </div>
          ))}
          {messages.length === 0 && (
            <p className="text-sm text-muted">No messages yet. Start the conversation!</p>
          )}
        </div>
        <form onSubmit={handleSendChat} className="mt-4 flex gap-2">
          <input
            aria-label="Chat message"
            value={msg}
            onChange={(e) => setMsg(e.target.value)}
            maxLength={180}
            placeholder={user ? 'Say something…' : 'Sign in to chat…'}
            className={`${control} min-w-0 flex-1 text-sm`}
          />
          <button
            type="submit"
            disabled={chatSending}
            aria-label="Send chat message"
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#f59e0b] text-[#050914] hover:bg-[#fbbf24] disabled:opacity-50"
          >
            <Icon name="send" size={16} />
          </button>
        </form>
        {chatNotice && (
          <p role="status" className="mt-2 text-sm text-[#9e322b]">
            {chatNotice}
          </p>
        )}
      </section>
    )
  }

  function rankings(full = false) {
    return (
      <section className={`${card} p-5`}>
        <SectionTitle
          icon="trophy"
          aside={
            !full && (
              <button
                onClick={() => setView('Leaderboard')}
                className="flex min-h-11 items-center gap-1 text-sm font-bold text-[#fbbf24] hover:underline"
              >
                View all <Icon name="chevron" size={15} />
              </button>
            )
          }
        >
          {full ? 'Match Leaderboard' : 'Leaderboard'}
        </SectionTitle>
        <div className="mt-2 divide-y divide-line">
          {(full ? leaderboard : leaderboard.slice(0, 4)).map((player) => (
            <div
              key={player.userId}
              className="grid min-h-11 grid-cols-[28px_30px_minmax(0,1fr)_auto] items-center gap-2.5 text-sm"
            >
              <span
                className={`font-display font-bold ${
                  player.rank === 1 ? 'text-[#8a5e17]' : 'text-muted'
                }`}
              >
                {String(player.rank).padStart(2, '0')}
              </span>
              <span
                className={`grid size-7 place-items-center rounded-full text-xs font-bold ${colorFor(
                  player.name,
                )}`}
              >
                {initialsFor(player.name)}
              </span>
              <span className="truncate font-bold">{player.name}</span>
              <span className="font-display font-bold">
                {player.totalPoints}{' '}
                <span className="font-sans font-medium text-muted">pts</span>
              </span>
            </div>
          ))}
          {leaderboard.length === 0 && (
            <p className="py-3 text-sm text-muted">No leaderboard entries yet.</p>
          )}
        </div>
      </section>
    )
  }

  return (
    <div className="min-h-screen bg-[#050914] text-ink">
      <header className="border-b border-line bg-[#0b1222]">
        <div className="mx-auto flex max-w-[1370px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 sm:px-8 lg:px-10">
          <button
            onClick={() => setView('Match Centre')}
            className="flex min-h-[70px] shrink-0 items-center py-1.5"
            aria-label="Krickbazz home"
          >
            <img
              src="/krickbazz-logo.png"
              alt="Krickbazz"
              width={1024}
              height={341}
              className="h-12 w-[162px] object-fill drop-shadow-[0_2px_12px_rgba(14,165,233,0.35)] sm:h-14 sm:w-[196px] lg:h-[60px] lg:w-[214px]"
            />
          </button>

          <nav
            aria-label="Main navigation"
            className="order-3 flex w-full self-stretch gap-5 overflow-x-auto border-t border-line/60 md:order-none md:w-auto md:gap-7 md:border-t-0"
          >
            {nav.map((item) => (
              <button
                key={item.label}
                aria-current={view === item.label ? 'page' : undefined}
                onClick={() => setView(item.label)}
                className={`flex min-h-11 shrink-0 items-center gap-1.5 border-b-2 px-0.5 text-sm font-bold whitespace-nowrap transition sm:gap-2 ${
                  view === item.label
                    ? 'border-[#38bdf8] text-ink'
                    : 'border-transparent text-muted hover:text-ink'
                }`}
              >
                <Icon name={item.icon} size={16} />
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={() => {
                setView('Match Centre')
                setAssistantOpen(true)
                window.setTimeout(() => document.getElementById('ask-question')?.focus(), 0)
              }}
              className="hidden min-h-10 items-center gap-2 rounded-[10px] border border-line px-3.5 text-sm font-bold whitespace-nowrap hover:bg-[#132038] lg:flex"
            >
              <Icon name="spark" size={16} /> Ask the Match
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[#132038] px-3 py-1.5 text-xs font-bold text-[#fbbf24]">
                  {user.name}
                  {user.role === 'admin' ? ' · ADMIN' : ''}
                </span>
                <button
                  onClick={handleLogout}
                  className="min-h-10 rounded-[10px] border border-line px-3 text-xs font-bold text-muted hover:bg-[#132038] hover:text-ink"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <button
                onClick={() => {
                  setAuthMode('login')
                  setAuthModalOpen(true)
                }}
                className="min-h-11 rounded-[10px] bg-[#f59e0b] px-4 text-sm font-extrabold text-[#050914] hover:bg-[#fbbf24]"
              >
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1370px] px-4 pt-6 pb-10 sm:px-8 sm:pt-8 lg:px-10">
        {backendError && (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ef4444]/40 bg-[#ef4444]/10 px-4 py-3 text-sm font-medium text-[#fca5a5]"
          >
            <span>
              {backendError === 'Failed to fetch'
                ? 'Cannot reach the backend server. Start it on port 5001 and click Retry.'
                : backendError}
            </span>
            <button
              onClick={() => {
                void loadMatchData(matchId)
                void loadRealFeeds(false)
              }}
              className="rounded-lg border border-[#ef4444]/50 bg-[#0b1222] px-3 py-1.5 text-xs font-bold text-[#f8fafc] hover:bg-[#132038]"
            >
              Retry
            </button>
          </div>
        )}

        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="mb-1.5 flex items-center gap-2 text-xs font-bold tracking-[.17em] text-[#fbbf24]">
              <span className="size-1.5 rounded-full bg-[#f59e0b]" /> THE LIVE EXPERIENCE
            </p>
            <h1 className="font-display text-[36px] leading-[1.08] font-bold tracking-[-0.025em] sm:text-[46px]">
              {view}
            </h1>
            <p className="mt-2 text-sm text-muted sm:text-[15px]">
              {view === 'Match Centre'
                ? 'Ball-by-ball action, predictions, and a front-row seat.'
                : view === 'Leaderboard'
                  ? 'See how your over predictions stack up live.'
                  : 'Follow the action and join the moderated fan conversation.'}
            </p>
          </div>
        </div>

        <div className="mb-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Match source">
              <button
                role="tab"
                aria-selected={feedMode === 'demo'}
                onClick={() => {
                  setFeedMode('demo')
                  setSelectedLiveMatch(null)
                }}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                  feedMode === 'demo'
                    ? 'border-[#38bdf8] bg-[#0ea5e9]/20 text-[#fbbf24]'
                    : 'border-line bg-[#0b1222] text-muted hover:text-ink'
                }`}
              >
                Demo Simulator
              </button>
              <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
              {(['live', 'upcoming', 'recent'] as const).map((cat) => (
                <button
                  key={cat}
                  role="tab"
                  aria-selected={feedMode === cat}
                  onClick={() => {
                    setFeedMode(cat)
                    const list = realMatches[cat]
                    setSelectedLiveMatch(list[0] ?? null)
                  }}
                  className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold capitalize transition ${
                    feedMode === cat
                      ? 'border-[#38bdf8] bg-[#0ea5e9]/15 text-[#fbbf24]'
                      : 'border-line bg-[#0b1222] text-muted hover:text-ink'
                  }`}
                >
                  {cat === 'live' && <span className="size-1.5 rounded-full bg-[#f59e0b]" />}
                  {cat} ({realMatches[cat].length})
                </button>
              ))}
            </div>

            {feedMode !== 'demo' && (
              <div className="flex items-center gap-2 text-xs text-muted">
                {feedMeta?.lastUpdated && (
                  <span>
                    Updated{' '}
                    {new Date(feedMeta.lastUpdated).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
                <button
                  onClick={() => void loadRealFeeds(true)}
                  disabled={feedRefreshing}
                  className="rounded-lg border border-line bg-[#0b1222] px-2.5 py-1 text-xs font-bold text-ink hover:border-[#38bdf8] disabled:opacity-50"
                >
                  {feedRefreshing ? 'Refreshing…' : 'Refresh'}
                </button>
              </div>
            )}
          </div>

          {feedMode !== 'demo' && (
            <div className={`${card} overflow-hidden`} aria-label={`${feedMode} matches list`}>
              {feedError && (
                <p className="p-4 text-xs font-semibold text-[#f87171]">{feedError}</p>
              )}
              {!feedError && realMatches[feedMode].length === 0 && (
                <p className="p-5 text-sm text-muted">
                  No {feedMode} matches available right now.
                </p>
              )}
              {!feedError && realMatches[feedMode].length > 0 && (
                <div className="max-h-[420px] overflow-y-auto">
                  {groupMatchesByDate(realMatches[feedMode]).map((group) => (
                    <div key={group.key}>
                      <div className="sticky top-0 z-10 border-y border-line bg-[#132038] px-5 py-2.5 text-xs font-extrabold tracking-[0.08em] text-[#f8fafc] uppercase first:border-t-0">
                        {group.heading}
                      </div>
                      <div className="divide-y divide-line">
                        {group.matches.map((m) => {
                          const { series, title } = splitMatchTitle(m)
                          const right = formatMatchRightColumn(m)
                          const isSelected = selectedLiveMatch?.id === m.id
                          const badge = getRealMatchBadge(m)
                          return (
                            <button
                              key={m.id}
                              onClick={() => selectRealMatch(m)}
                              className={`grid w-full grid-cols-1 items-start gap-2 px-5 py-3.5 text-left transition hover:bg-[#132038]/60 md:grid-cols-[minmax(0,230px)_minmax(0,1fr)_minmax(0,210px)] md:gap-4 ${
                                isSelected
                                  ? 'bg-[#0ea5e9]/12 ring-1 ring-inset ring-[#38bdf8]/40'
                                  : ''
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="truncate font-display text-sm font-bold text-[#f8fafc]">
                                  {series}
                                </p>
                                <span
                                  className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${
                                    badge === 'LIVE'
                                      ? 'bg-[#f59e0b]/20 text-[#fbbf24]'
                                      : badge === 'ON HOLD'
                                        ? 'border-l-2 border-[#ef4444] bg-[#ef4444]/20 text-[#f87171]'
                                        : badge === 'UPCOMING'
                                          ? 'bg-[#0ea5e9]/15 text-[#38bdf8]'
                                          : 'bg-[#132038] text-muted'
                                  }`}
                                >
                                  {badge}
                                </span>
                              </div>
                              <div className="min-w-0">
                                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-[#f8fafc]">
                                  {m.teams?.length >= 2 &&
                                    !m.teams.every((t) => /^(tbc|tbd)$/i.test(t.trim())) && (
                                      <span className="inline-flex items-center gap-1">
                                        <TeamFlagIcon name={m.teams[0]} />
                                        <TeamFlagIcon name={m.teams[1]} />
                                      </span>
                                    )}
                                  <span className="truncate">{title}</span>
                                </p>
                                <p className="mt-0.5 truncate text-xs text-muted">
                                  {m.venue || 'Venue TBA'}
                                </p>
                              </div>
                              <div className="min-w-0 md:text-right">
                                <p className="font-display text-sm font-semibold text-[#f8fafc]">
                                  {right.primary}
                                </p>
                                <p className="mt-0.5 truncate text-xs text-muted">
                                  {right.secondary}
                                </p>
                                <p className="mt-1 text-[11px] font-bold text-[#38bdf8]">
                                  {isSelected ? 'Viewing details ↓' : 'View details →'}
                                </p>
                              </div>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {view === 'Match Centre' ? (
          <div className="grid items-start gap-5 min-[840px]:grid-cols-[minmax(0,1fr)_310px] lg:grid-cols-[minmax(0,1fr)_345px] xl:grid-cols-[minmax(0,1fr)_370px]">
            <div ref={matchDetailsRef} className="min-w-0 scroll-mt-6 space-y-4">
              {feedMode !== 'demo' && !selectedLiveMatch ? (
                <section className={`${card} p-8 text-center`}>
                  <p className="font-display text-lg font-bold capitalize">
                    No {feedMode} real matches found
                  </p>
                  <p className="mt-2 text-sm text-muted">
                    {feedError ||
                      'Real match data is kept completely separate from the Demo Simulator.'}
                  </p>
                  <button
                    onClick={() => {
                      setFeedMode('demo')
                      setSelectedLiveMatch(null)
                    }}
                    className="mt-4 min-h-10 rounded-[10px] bg-lime px-4 text-sm font-extrabold text-[#050914] hover:bg-[#fbbf24]"
                  >
                    Open Demo Simulator
                  </button>
                </section>
              ) : (
              <>
              <section
                className="relative isolate overflow-hidden rounded-[20px] bg-[#0a1628] text-white shadow-[0_4px_12px_#142e2120]"
                aria-label="Match score"
              >
                <div className="pointer-events-none absolute top-0 right-0 -z-10 hidden h-full w-[59%] items-center sm:flex">
                  <FieldArt />
                </div>
                <div className="bg-linear-to-r from-[#0a1628] via-[#0a1628]/95 to-transparent px-5 pt-5 pb-5 sm:px-7 sm:pt-6">
                  <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span
                      className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-extrabold tracking-wider ${
                        selectedLiveMatch
                          ? getRealMatchBadge(selectedLiveMatch) === 'ON HOLD'
                            ? 'bg-[#ef4444] text-white'
                            : getRealMatchBadge(selectedLiveMatch) === 'COMPLETED'
                              ? 'bg-[#64748b] text-white'
                              : getRealMatchBadge(selectedLiveMatch) === 'UPCOMING'
                                ? 'bg-[#38bdf8] text-[#050914]'
                                : 'bg-lime text-[#050914]'
                          : finished
                            ? 'bg-[#64748b] text-white'
                            : match?.status?.toUpperCase() === 'INNINGS_BREAK'
                              ? 'bg-[#ef4444] text-white'
                              : 'bg-lime text-[#050914]'
                      }`}
                    >
                      <span
                        className={`size-1.5 rounded-full ${
                          (selectedLiveMatch &&
                            (getRealMatchBadge(selectedLiveMatch) === 'COMPLETED' ||
                              getRealMatchBadge(selectedLiveMatch) === 'ON HOLD')) ||
                          (!selectedLiveMatch && match?.status?.toUpperCase() === 'INNINGS_BREAK')
                            ? 'bg-white'
                            : 'bg-[#050914]'
                        }`}
                      />
                      {selectedLiveMatch
                        ? getRealMatchBadge(selectedLiveMatch)
                        : match?.status?.toUpperCase() === 'INNINGS_BREAK'
                          ? 'ON HOLD'
                          : finished
                            ? 'COMPLETE'
                            : 'LIVE'}
                    </span>
                    <span className="text-xs font-bold tracking-[.12em] text-[#d0e1d2]">
                      {(selectedLiveMatch?.matchType || 'T20 INTERNATIONAL').toUpperCase()}{' '}
                      <span className="mx-1 text-[#9cc191]">/</span>{' '}
                      {selectedLiveMatch ? selectedLiveMatch.name : matchId.toUpperCase()}
                    </span>
                    {selectedLiveMatch && (
                      <span className="ml-auto rounded border border-white/20 px-2 py-0.5 text-[10px] font-bold tracking-wider text-[#d0e1d2]">
                        READ-ONLY REAL FEED
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <TeamBadge
                      code={selectedLiveMatch?.teams?.[0] || match?.battingTeam || 'IND'}
                      imgUrl={
                        selectedLiveMatch
                          ? findTeamLogo(selectedLiveMatch, selectedLiveMatch.teams?.[0] || '')
                          : undefined
                      }
                    />
                    <div>
                      <div className="font-display text-[18px] leading-tight font-bold">
                        {selectedLiveMatch?.teams?.[0] || match?.battingTeam || 'India'}
                      </div>
                      <div className="text-sm text-[#d2e2d4]">
                        {selectedLiveMatch
                          ? selectedLiveMatch.status
                          : match?.innings
                            ? `Innings ${match.innings}`
                            : '1st innings'}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="font-display text-[56px] leading-[1.05] font-bold tracking-[-0.025em] tabular-nums sm:text-[68px]">
                      {selectedLiveMatch ? (
                        realTeamScores.primary ? (
                          <>
                            {realTeamScores.primary.r}
                            <span className="px-0.5 text-[#fbbf24]">/</span>
                            <span className="text-[#fbbf24]">{realTeamScores.primary.w}</span>
                          </>
                        ) : (
                          <span className="text-[34px] tracking-normal sm:text-[40px]">
                            {selectedLiveMatch.matchStarted ? 'In Progress' : 'Scheduled'}
                          </span>
                        )
                      ) : (
                        <>
                          {match?.totalRuns ?? 0}
                          <span className="px-0.5 text-[#fbbf24]">/</span>
                          <span className="text-[#fbbf24]">{match?.wickets ?? 0}</span>
                        </>
                      )}
                    </span>
                    {(!selectedLiveMatch || realTeamScores.primary) && (
                      <span className="font-display text-[17px] font-medium text-[#d2e2d4]">
                        ({realTeamScores.primary?.o ?? match?.overs ?? '0.0'} ov)
                      </span>
                    )}
                  </div>
                  <div className="mt-4 flex items-center gap-3">
                    <TeamBadge
                      code={selectedLiveMatch?.teams?.[1] || match?.bowlingTeam || 'ENG'}
                      secondary
                      imgUrl={
                        selectedLiveMatch
                          ? findTeamLogo(selectedLiveMatch, selectedLiveMatch.teams?.[1] || '')
                          : undefined
                      }
                    />
                    <div>
                      <div className="font-display text-[17px] leading-tight font-bold">
                        {selectedLiveMatch?.teams?.[1] || match?.bowlingTeam || 'England'}
                      </div>
                      <p className="text-sm text-[#d2e2d4]">
                        {selectedLiveMatch
                          ? realTeamScores.secondary
                            ? `${realTeamScores.secondary.r}/${realTeamScores.secondary.w} (${realTeamScores.secondary.o} ov)`
                            : selectedLiveMatch.matchStarted
                              ? 'Yet to bat'
                              : selectedLiveMatch.date
                          : 'Bowling'}
                      </p>
                    </div>
                  </div>
                </div>
                {((selectedLiveMatch && getRealMatchBadge(selectedLiveMatch) === 'ON HOLD') ||
                  (!selectedLiveMatch && match?.status?.toUpperCase() === 'INNINGS_BREAK')) && (
                  <div
                    role="status"
                    className="flex items-center gap-2 border-t border-l-4 border-t-[#ef4444]/40 border-l-[#ef4444] bg-[#ef4444]/15 px-5 py-2.5 text-sm font-semibold text-[#fca5a5] sm:px-7"
                  >
                    <Icon name="clock" size={16} />
                    <span>
                      Match on hold:{' '}
                      <span className="font-bold text-white">
                        {selectedLiveMatch ? selectedLiveMatch.status : 'Innings break'}
                      </span>
                    </span>
                  </div>
                )}
                <div className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/15 bg-[#070e1c]/90 px-5 py-2 text-sm sm:px-7">
                  <span className="flex items-center gap-2 text-[#e2ede3]">
                    <Icon name="pin" size={16} />{' '}
                    {selectedLiveMatch?.venue || match?.venue || 'Wankhede Stadium, Mumbai'}
                  </span>
                  <div className="flex items-center gap-3">
                    {selectedLiveMatch ? (
                      realTeamScores.primary && realTeamScores.primary.o > 0 && (
                        <span className="text-[#d2e2d4]">
                          CRR{' '}
                          <strong className="ml-1 font-display text-lime">
                            {(() => {
                              const o = realTeamScores.primary.o
                              const legalBalls = Math.floor(o) * 6 + Math.round((o % 1) * 10)
                              return legalBalls > 0
                                ? ((realTeamScores.primary.r * 6) / legalBalls).toFixed(2)
                                : '0.00'
                            })()}
                          </strong>
                        </span>
                      )
                    ) : (
                      <>
                        <span className="text-[#d2e2d4]">
                          CRR{' '}
                          <strong className="ml-1 font-display text-lime">
                            {match?.currentRunRate ?? '0.00'}
                          </strong>
                        </span>
                        {user?.role === 'admin' && (
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => handleSimulate('start')}
                              title="Start simulator"
                              className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-[#0b1222]/10"
                            >
                              Start
                            </button>
                            <button
                              onClick={() => handleSimulate('stop')}
                              title="Stop simulator"
                              className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-[#0b1222]/10"
                            >
                              Stop
                            </button>
                            <button
                              onClick={() => handleSimulate('step')}
                              title="Step one ball"
                              className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-[#0b1222]/10"
                            >
                              Step
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </section>

              {!selectedLiveMatch && (
              <section
                className={`${card} flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3`}
                aria-label="Current over"
              >
                <div className="flex items-center gap-2.5">
                  <span className="grid size-9 place-items-center rounded-lg bg-[#0ea5e9]/15 text-[#fbbf24]">
                    <Icon name="bolt" size={17} />
                  </span>
                  <div>
                    <p className="font-display text-sm leading-tight font-bold">This Over</p>
                    <p className="text-xs font-semibold text-muted">
                      OVER {currentOverNumber}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {currentOverBalls.map((b) => {
                    const label = ballLabel(b)
                    return (
                      <span
                        key={b.seq}
                        className={`grid size-8 place-items-center rounded-full text-sm font-bold ${highlight(
                          label,
                        )}`}
                      >
                        {label === '0' ? '•' : label}
                      </span>
                    )
                  })}
                  {Array.from(
                    { length: Math.max(0, 6 - currentOverBalls.length) },
                    (_, i) => (
                      <span
                        key={`empty${i}`}
                        className="grid size-8 place-items-center rounded-full border border-dashed border-[#c5d1c3] text-sm text-muted"
                        aria-label="Delivery pending"
                      >
                        –
                      </span>
                    ),
                  )}
                </div>
                {lastBall && (
                  <span className="ml-auto text-sm font-bold text-[#fbbf24]">
                    {lastBall.isWicket
                      ? 'WICKET!'
                      : lastBall.runs === 4
                        ? 'FOUR!'
                        : lastBall.runs === 6
                          ? 'SIX!'
                          : `${lastBall.over}.${lastBall.ball}`}
                  </span>
                )}
              </section>
              )}

              {selectedLiveMatch ? (
                <>
                <section className={`${card} overflow-hidden`} aria-label="Real match details">
                  <div className="flex flex-wrap items-center gap-x-5 border-b border-line px-5 py-3.5">
                    <h2 className="font-display text-sm font-bold">Real Match Scorecard</h2>
                    <span className="ml-auto text-xs font-semibold text-muted">
                      {selectedLiveMatch.status}
                    </span>
                  </div>
                  <div className="space-y-5 p-5">
                    {scorecardLoading && (
                      <p className="text-sm text-muted">Loading scorecard…</p>
                    )}
                    {!scorecardLoading &&
                      (realScorecard?.scorecard?.length ? (
                        realScorecard.scorecard.map((inn, idx) => (
                          <div key={`${inn.inning}-${idx}`} className="space-y-3">
                            <h3 className="font-display text-base font-bold text-[#fbbf24]">
                              {inn.inning}
                            </h3>
                            {inn.batting && inn.batting.length > 0 && (
                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                  <thead className="border-b border-line text-muted">
                                    <tr>
                                      <th className="py-2 pr-2">Batter</th>
                                      <th className="px-2 py-2">R</th>
                                      <th className="px-2 py-2">B</th>
                                      <th className="px-2 py-2">4s</th>
                                      <th className="px-2 py-2">6s</th>
                                      <th className="py-2 pl-2">SR</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-line">
                                    {inn.batting.map((row, rIdx) => (
                                      <tr key={`${row.batsman?.id ?? rIdx}`}>
                                        <td className="py-2 pr-2">
                                          <div className="font-semibold text-ink">
                                            {row.batsman?.name || 'Batter'}
                                          </div>
                                          {row['dismissal-text'] && (
                                            <div className="text-[11px] text-muted">
                                              {row['dismissal-text']}
                                            </div>
                                          )}
                                        </td>
                                        <td className="px-2 py-2 font-bold">{row.r ?? 0}</td>
                                        <td className="px-2 py-2 text-muted">{row.b ?? 0}</td>
                                        <td className="px-2 py-2 text-muted">{row['4s'] ?? 0}</td>
                                        <td className="px-2 py-2 text-muted">{row['6s'] ?? 0}</td>
                                        <td className="py-2 pl-2 text-muted">{row.sr ?? 0}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                            {inn.bowling && inn.bowling.length > 0 && (
                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                  <thead className="border-b border-line text-muted">
                                    <tr>
                                      <th className="py-2 pr-2">Bowler</th>
                                      <th className="px-2 py-2">O</th>
                                      <th className="px-2 py-2">M</th>
                                      <th className="px-2 py-2">R</th>
                                      <th className="px-2 py-2">W</th>
                                      <th className="py-2 pl-2">ECO</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-line">
                                    {inn.bowling.map((row, rIdx) => (
                                      <tr key={`${row.bowler?.id ?? rIdx}`}>
                                        <td className="py-2 pr-2 font-semibold text-ink">
                                          {row.bowler?.name || 'Bowler'}
                                        </td>
                                        <td className="px-2 py-2 text-muted">{row.o ?? 0}</td>
                                        <td className="px-2 py-2 text-muted">{row.m ?? 0}</td>
                                        <td className="px-2 py-2 text-muted">{row.r ?? 0}</td>
                                        <td className="px-2 py-2 font-bold text-[#fbbf24]">
                                          {row.w ?? 0}
                                        </td>
                                        <td className="py-2 pl-2 text-muted">{row.eco ?? 0}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        ))
                      ) : (
                        <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                          {[
                            ['Fixture', selectedLiveMatch.name],
                            ['Format', selectedLiveMatch.matchType?.toUpperCase() || '—'],
                            ['Venue', selectedLiveMatch.venue || '—'],
                            ['Date', selectedLiveMatch.date || '—'],
                            ['Status', selectedLiveMatch.status || '—'],
                            [
                              'Source',
                              'CricketData.org',
                            ],
                          ].map(([label, value]) => (
                            <div key={label}>
                              <dt className="font-bold text-muted">{label}</dt>
                              <dd className="mt-1">{value}</dd>
                            </div>
                          ))}
                        </dl>
                      ))}
                  </div>
                </section>

                {feedMode === 'upcoming' && schedule5d && (
                  <section
                    className={`${card} overflow-hidden`}
                    aria-label="Next 5 days upcoming schedule"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
                      <div>
                        <h2 className="font-display text-sm font-bold">
                          Next 5 Days Schedule ({schedule5d.totalMatches})
                        </h2>
                        <p className="text-xs text-muted">
                          {schedule5d.rangeStart} → {schedule5d.rangeEnd}
                          {schedule5d.scheduler?.intervalHours
                            ? ` · Auto-syncs every ${schedule5d.scheduler.intervalHours}h`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <div className="space-y-4 p-5 text-sm">
                      {schedule5d.byDate.map((group) => (
                        <div key={group.date} className="space-y-2">
                          <h3 className="text-xs font-bold tracking-wider text-[#fbbf24] uppercase">
                            {new Date(`${group.date}T00:00:00Z`).toLocaleDateString(undefined, {
                              weekday: 'short',
                              month: 'short',
                              day: 'numeric',
                              timeZone: 'UTC',
                            })}{' '}
                            ({group.matches.length})
                          </h3>
                          {group.matches.length === 0 ? (
                            <p className="text-xs text-muted">No scheduled fixtures listed.</p>
                          ) : (
                            <div className="divide-y divide-line rounded-xl border border-line bg-[#070e1c]/50">
                              {group.matches.map((m) => (
                                <button
                                  key={m.id}
                                  onClick={() => selectRealMatch(m)}
                                  className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-[#132038]/60"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold text-ink">
                                        {m.teams?.length >= 2 &&
                                          !m.teams.every((t) => /^(tbc|tbd)$/i.test(t.trim())) && (
                                            <span className="mr-1.5 inline-flex items-center gap-1 align-middle">
                                              <TeamFlagIcon name={m.teams[0]} />
                                              <TeamFlagIcon name={m.teams[1]} />
                                            </span>
                                          )}
                                      {m.name}
                                    </p>
                                    <p className="text-xs text-muted">
                                      {m.matchType?.toUpperCase() || 'MATCH'} ·{' '}
                                      {m.venue || 'Venue TBA'}
                                    </p>
                                  </div>
                                  <span className="rounded bg-[#0ea5e9]/15 px-2 py-0.5 text-[10px] font-bold text-[#38bdf8]">
                                    {m.status || 'Scheduled'}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                <section className={`${card} overflow-hidden`} aria-label="Series and fixture records">
                  <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3.5">
                    <h2 className="font-display text-sm font-bold">
                      {realRecords?.seriesName || 'Series & Fixture Records'}
                    </h2>
                    <span className="ml-auto text-xs text-muted">
                      Past · Live · Upcoming
                    </span>
                  </div>
                  <div className="space-y-5 p-5 text-sm">
                    {recordsLoading && (
                      <p className="text-muted">Loading real series records…</p>
                    )}
                    {!recordsLoading && realRecords && (
                      <>
                        {(
                          [
                            ['Upcoming Schedule', realRecords.upcoming, 'UPCOMING'],
                            ['Live in Series', realRecords.live, 'LIVE'],
                            ['Past Results', realRecords.past, 'PAST'],
                          ] as const
                        ).map(([heading, list, badge]) => (
                          <div key={heading} className="space-y-2">
                            <h3 className="text-xs font-bold tracking-wider text-muted uppercase">
                              {heading} ({list.length})
                            </h3>
                            {list.length === 0 ? (
                              <p className="text-xs text-muted">
                                No {badge.toLowerCase()} matches returned for this series.
                              </p>
                            ) : (
                              <div className="divide-y divide-line rounded-xl border border-line bg-[#070e1c]/40">
                                {list.map((m) => (
                                  <button
                                    key={m.id}
                                    onClick={() => selectRealMatch(m)}
                                    className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-[#132038]/60"
                                  >
                                    <div className="min-w-0">
                                      <p className="truncate font-semibold text-ink">
                                        {m.teams?.length >= 2 && (
                                          <span className="mr-1.5 inline-flex items-center gap-1 align-middle">
                                            <TeamFlagIcon name={m.teams[0]} />
                                            <TeamFlagIcon name={m.teams[1]} />
                                          </span>
                                        )}
                                        {m.name}
                                      </p>
                                      <p className="text-xs text-muted">
                                        {m.date} · {m.venue || 'Venue TBA'}
                                      </p>
                                    </div>
                                    <div className="text-right">
                                      <span
                                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                          badge === 'LIVE'
                                            ? 'bg-[#0ea5e9]/20 text-[#fbbf24]'
                                            : 'bg-[#132038] text-muted'
                                        }`}
                                      >
                                        {badge}
                                      </span>
                                      <p className="mt-0.5 text-xs text-muted">
                                        {m.score?.length
                                          ? m.score
                                              .map((s) => `${s.r}/${s.w} (${s.o})`)
                                              .join(' · ')
                                          : m.status}
                                      </p>
                                    </div>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </>
                    )}
                    {!recordsLoading && !realRecords && (
                      <p className="text-xs text-muted">
                        No series or head-to-head records returned from CricketData.org.
                      </p>
                    )}
                  </div>
                </section>
                </>
              ) : (
              <section className={`${card} overflow-hidden`}>
                <div
                  className="flex flex-wrap items-center gap-x-5 border-b border-line px-5"
                  aria-label="Match details"
                >
                  {['Live Feed', 'Scorecard', 'Records', 'Match Info'].map((t) => (
                    <button
                      key={t}
                      onClick={() => setTab(t)}
                      aria-pressed={tab === t}
                      className={`min-h-[51px] border-b-2 px-0.5 text-sm font-bold ${
                        tab === t
                          ? 'border-[#38bdf8] text-ink'
                          : 'border-transparent text-muted hover:text-ink'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                  <span className="ml-auto flex items-center gap-1.5 text-xs font-bold tracking-wider text-[#fbbf24]">
                    <span className="size-1.5 rounded-full bg-[#f59e0b]" />{' '}
                    {wsConnected ? 'LIVE UPDATES' : 'BALL LOG'}
                  </span>
                </div>
                {tab === 'Live Feed' ? (
                  <div className="divide-y divide-line px-5">
                    {[...balls]
                      .reverse()
                      .slice(0, 10)
                      .map((b, i) => {
                        const label = ballLabel(b)
                        return (
                          <article
                            key={b.seq}
                            className="grid grid-cols-[50px_38px_minmax(0,1fr)] items-start gap-2.5 py-3.5 sm:grid-cols-[56px_40px_minmax(0,1fr)] sm:gap-3"
                          >
                            <span className="pt-1.5 font-display text-sm font-bold whitespace-nowrap tabular-nums text-muted">
                              {b.over}.{b.ball}
                            </span>
                            <span
                              className={`grid size-8 place-items-center rounded-lg text-sm font-bold ${highlight(
                                label,
                              )}`}
                            >
                              {label === '0' ? '•' : label}
                            </span>
                            <div>
                              <p className="font-display text-sm leading-5 font-bold">
                                {b.isWicket
                                  ? 'WICKET!'
                                  : b.runs === 4
                                    ? 'FOUR!'
                                    : b.runs === 6
                                      ? 'SIX!'
                                      : b.isWide
                                        ? 'Wide'
                                        : b.runs === 0
                                          ? 'Dot ball'
                                          : `${b.runs} ${b.runs === 1 ? 'run' : 'runs'}`}
                                {i === 0 && (
                                  <span className="ml-1.5 rounded bg-[#0ea5e9]/15 px-1.5 py-0.5 font-sans text-xs font-bold tracking-wide text-[#fbbf24]">
                                    LATEST
                                  </span>
                                )}
                              </p>
                              <p className="mt-0.5 text-sm text-muted">
                                {(b.bowler || b.batter) && (
                                  <span className="mr-1.5 font-semibold text-[#f8fafc]">
                                    {b.bowler ? `${b.bowler} to ` : ''}
                                    {b.batter || ''}:
                                  </span>
                                )}
                                {b.commentary || `Ball #${b.seq}`}
                              </p>
                            </div>
                          </article>
                        )
                      })}
                    {balls.length === 0 && (
                      <p className="py-6 text-sm text-muted">
                        Waiting for deliveries from the live stream…
                      </p>
                    )}
                  </div>
                ) : tab === 'Scorecard' ? (
                  <div className="space-y-5 p-5 text-sm">
                    {!demoScorecard?.innings?.length ? (
                      <p className="text-muted">Loading scorecard…</p>
                    ) : (
                      (() => {
                        const activeInnings =
                          demoScorecard.innings[scorecardInningsIdx] ??
                          demoScorecard.innings[demoScorecard.innings.length - 1]
                        return (
                          <div className="space-y-5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex gap-2">
                                {demoScorecard.innings.map((inn, idx) => (
                                  <button
                                    key={inn.inningsNumber}
                                    onClick={() => setScorecardInningsIdx(idx)}
                                    className={`rounded-full border px-3 py-1 text-xs font-bold transition ${
                                      idx === scorecardInningsIdx
                                        ? 'border-[#38bdf8] bg-[#0ea5e9]/20 text-[#fbbf24]'
                                        : 'border-line bg-[#070e1c] text-muted hover:text-ink'
                                    }`}
                                  >
                                    {inn.battingTeam} {inn.totalRuns}/{inn.wickets} ({inn.overs})
                                  </button>
                                ))}
                              </div>
                              {demoScorecard.target !== null && (
                                <span className="rounded bg-[#f59e0b]/20 px-2.5 py-1 text-xs font-bold text-[#fbbf24]">
                                  Target: {demoScorecard.target}
                                </span>
                              )}
                            </div>

                            {(activeInnings.currentStriker ||
                              activeInnings.currentNonStriker ||
                              activeInnings.currentBowler) && (
                              <div className="grid grid-cols-1 gap-2 rounded-xl border border-line bg-[#070e1c]/60 p-3.5 text-xs sm:grid-cols-3">
                                <div>
                                  <p className="font-bold tracking-wider text-muted uppercase">
                                    Striker
                                  </p>
                                  <p className="mt-0.5 font-semibold text-[#fbbf24]">
                                    {activeInnings.currentStriker || '—'} *
                                  </p>
                                </div>
                                <div>
                                  <p className="font-bold tracking-wider text-muted uppercase">
                                    Non-Striker
                                  </p>
                                  <p className="mt-0.5 font-semibold text-[#f8fafc]">
                                    {activeInnings.currentNonStriker || '—'}
                                  </p>
                                </div>
                                <div>
                                  <p className="font-bold tracking-wider text-muted uppercase">
                                    Current Bowler
                                  </p>
                                  <p className="mt-0.5 font-semibold text-[#38bdf8]">
                                    {activeInnings.currentBowler || '—'}
                                  </p>
                                </div>
                              </div>
                            )}

                            <div>
                              <h3 className="mb-2 font-display text-sm font-bold text-[#fbbf24]">
                                {activeInnings.battingTeam} Batting · {activeInnings.totalRuns}/
                                {activeInnings.wickets} ({activeInnings.overs} ov, RR{' '}
                                {activeInnings.runRate})
                              </h3>
                              <div className="overflow-x-auto rounded-xl border border-line">
                                <table className="w-full text-left text-xs">
                                  <thead className="bg-[#132038] text-muted">
                                    <tr>
                                      <th className="py-2 pr-2 pl-3">Batter</th>
                                      <th className="px-2 py-2">Dismissal</th>
                                      <th className="px-2 py-2 text-right">R</th>
                                      <th className="px-2 py-2 text-right">B</th>
                                      <th className="px-2 py-2 text-right">4s</th>
                                      <th className="px-2 py-2 text-right">6s</th>
                                      <th className="py-2 pr-3 pl-2 text-right">SR</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-line">
                                    {activeInnings.batters.map((bat) => (
                                      <tr
                                        key={bat.name}
                                        className={bat.onStrike ? 'bg-[#0ea5e9]/10' : ''}
                                      >
                                        <td className="py-2 pr-2 pl-3 font-semibold whitespace-nowrap text-[#f8fafc]">
                                          {bat.name}
                                          {bat.onStrike ? ' *' : ''}
                                        </td>
                                        <td className="px-2 py-2 text-muted">{bat.dismissal}</td>
                                        <td className="px-2 py-2 text-right font-bold tabular-nums">
                                          {bat.runs}
                                        </td>
                                        <td className="px-2 py-2 text-right tabular-nums text-muted">
                                          {bat.balls}
                                        </td>
                                        <td className="px-2 py-2 text-right tabular-nums text-muted">
                                          {bat.fours}
                                        </td>
                                        <td className="px-2 py-2 text-right tabular-nums text-muted">
                                          {bat.sixes}
                                        </td>
                                        <td className="py-2 pr-3 pl-2 text-right tabular-nums text-muted">
                                          {bat.sr}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                  <tfoot className="border-t border-line bg-[#070e1c]/60 text-xs">
                                    <tr>
                                      <td colSpan={2} className="py-2 pr-2 pl-3 font-bold">
                                        Extras
                                      </td>
                                      <td colSpan={5} className="py-2 pr-3 pl-2 text-right text-muted">
                                        <strong className="text-[#f8fafc]">
                                          {activeInnings.extras.total}
                                        </strong>{' '}
                                        (wd {activeInnings.extras.wides}, nb{' '}
                                        {activeInnings.extras.noBalls}, b{' '}
                                        {activeInnings.extras.byes}, lb{' '}
                                        {activeInnings.extras.legByes})
                                      </td>
                                    </tr>
                                  </tfoot>
                                </table>
                              </div>
                              {activeInnings.yetToBat.length > 0 && (
                                <p className="mt-2 text-xs text-muted">
                                  <strong className="text-[#f8fafc]">Yet to bat:</strong>{' '}
                                  {activeInnings.yetToBat.join(', ')}
                                </p>
                              )}
                            </div>

                            <div>
                              <h3 className="mb-2 font-display text-sm font-bold text-[#38bdf8]">
                                {activeInnings.bowlingTeam} Bowling
                              </h3>
                              <div className="overflow-x-auto rounded-xl border border-line">
                                <table className="w-full text-left text-xs">
                                  <thead className="bg-[#132038] text-muted">
                                    <tr>
                                      <th className="py-2 pr-2 pl-3">Bowler</th>
                                      <th className="px-2 py-2 text-right">O</th>
                                      <th className="px-2 py-2 text-right">M</th>
                                      <th className="px-2 py-2 text-right">R</th>
                                      <th className="px-2 py-2 text-right">W</th>
                                      <th className="px-2 py-2 text-right">ECO</th>
                                      <th className="px-2 py-2 text-right">WD</th>
                                      <th className="py-2 pr-3 pl-2 text-right">NB</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-line">
                                    {activeInnings.bowlers.map((bowl) => (
                                      <tr
                                        key={bowl.name}
                                        className={bowl.isCurrent ? 'bg-[#0ea5e9]/10' : ''}
                                      >
                                        <td className="py-2 pr-2 pl-3 font-semibold whitespace-nowrap text-[#f8fafc]">
                                          {bowl.name}
                                          {bowl.isCurrent ? ' *' : ''}
                                        </td>
                                        <td className="px-2 py-2 text-right tabular-nums text-muted">
                                          {bowl.overs}
                                        </td>
                                        <td className="px-2 py-2 text-right tabular-nums text-muted">
                                          {bowl.maidens}
                                        </td>
                                        <td className="px-2 py-2 text-right tabular-nums text-muted">
                                          {bowl.runs}
                                        </td>
                                        <td className="px-2 py-2 text-right font-bold tabular-nums text-[#fbbf24]">
                                          {bowl.wickets}
                                        </td>
                                        <td className="px-2 py-2 text-right tabular-nums text-muted">
                                          {bowl.economy}
                                        </td>
                                        <td className="px-2 py-2 text-right tabular-nums text-muted">
                                          {bowl.wides}
                                        </td>
                                        <td className="py-2 pr-3 pl-2 text-right tabular-nums text-muted">
                                          {bowl.noBalls}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>

                            {activeInnings.fallOfWickets.length > 0 && (
                              <div>
                                <h3 className="mb-2 text-xs font-bold tracking-wider text-muted uppercase">
                                  Fall of Wickets
                                </h3>
                                <div className="flex flex-wrap gap-1.5">
                                  {activeInnings.fallOfWickets.map((f) => (
                                    <span
                                      key={`${f.wicket}-${f.over}`}
                                      className="rounded-lg border border-line bg-[#070e1c]/60 px-2.5 py-1 text-xs"
                                    >
                                      <strong className="text-[#f87171]">
                                        {f.wicket}-{f.runs}
                                      </strong>{' '}
                                      ({f.batter}, {f.over} ov)
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      })()
                    )}
                  </div>
                ) : tab === 'Records' ? (
                  <div className="space-y-5 p-5 text-sm">
                    <div className="space-y-2">
                      <h3 className="text-xs font-bold tracking-wider text-muted uppercase">
                        Upcoming Stage
                      </h3>
                      {demoHistory?.upcoming?.length ? (
                        <div className="divide-y divide-line rounded-xl border border-line bg-[#070e1c]/40">
                          {demoHistory.upcoming.map((item, i) => (
                            <div key={i} className="px-3.5 py-2.5">
                              <p className="font-semibold text-ink">
                                {item.label}: {item.battingTeam} vs {item.bowlingTeam}
                              </p>
                              <p className="text-xs text-muted">{item.note}</p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted">No upcoming stage queued.</p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <h3 className="text-xs font-bold tracking-wider text-muted uppercase">
                        Persisted Past Records ({demoHistory?.pastRecords?.length ?? 0})
                      </h3>
                      {demoHistory?.pastRecords?.length ? (
                        <div className="divide-y divide-line rounded-xl border border-line bg-[#070e1c]/40">
                          {demoHistory.pastRecords.map((rec) => {
                            const isOpen = expandedPastId === rec.id
                            return (
                              <div key={rec.id}>
                                <button
                                  type="button"
                                  onClick={() => void handleTogglePastRecord(rec.id)}
                                  className="flex w-full flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-[#132038]/60"
                                >
                                  <div>
                                    <p className="font-semibold text-ink">
                                      {rec.eventType === 'match_completed'
                                        ? 'Match Completed'
                                        : rec.reset
                                          ? 'Demo Match Restarted'
                                          : `Innings 1 Completed → Target ${rec.target ?? '—'}`}
                                    </p>
                                    <p className="text-xs text-muted">
                                      {rec.eventType === 'match_completed'
                                        ? `Final chase: ${rec.finalRuns ?? 0}/${rec.finalWickets ?? 0} (Target ${rec.target ?? '—'})`
                                        : rec.reset
                                          ? `Next: ${rec.battingTeam ?? '—'} vs ${rec.bowlingTeam ?? '—'}`
                                          : `${rec.firstInningsScore ?? 0}/${rec.firstInningsWickets ?? 0} · Next: ${rec.battingTeam ?? '—'} batting`}
                                    </p>
                                  </div>
                                  <div className="text-right">
                                    <span className="block text-xs text-muted">
                                      {new Date(rec.timestamp).toLocaleString()}
                                    </span>
                                    {!rec.reset && (
                                      <span className="text-[11px] font-bold text-[#38bdf8]">
                                        {isOpen ? 'Hide details ↑' : 'View details →'}
                                      </span>
                                    )}
                                  </div>
                                </button>

                                {isOpen && !rec.reset && (
                                  <div className="space-y-4 border-t border-line bg-[#050914]/70 p-4 text-xs">
                                    {pastDetailsLoading && (
                                      <p className="text-muted">Loading match details…</p>
                                    )}
                                    {!pastDetailsLoading && pastDetails && (
                                      <>
                                        {pastDetails.resultText && (
                                          <div className="rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/15 px-3 py-2 font-bold text-[#fbbf24]">
                                            Result: {pastDetails.resultText}
                                            {pastDetails.target !== null
                                              ? ` · Target ${pastDetails.target}`
                                              : ''}
                                          </div>
                                        )}
                                        {pastDetails.innings.length === 0 ? (
                                          <p className="text-muted">
                                            No per-ball records found for this match snapshot.
                                          </p>
                                        ) : (
                                          pastDetails.innings.map((inn) => (
                                            <div key={inn.inningsNumber} className="space-y-2.5">
                                              <p className="font-display text-sm font-bold text-[#fbbf24]">
                                                Innings {inn.inningsNumber}: {inn.battingTeam}{' '}
                                                {inn.totalRuns}/{inn.wickets} ({inn.overs} ov, RR{' '}
                                                {inn.runRate})
                                              </p>
                                              <div className="overflow-x-auto rounded-lg border border-line">
                                                <table className="w-full text-left text-[11px]">
                                                  <thead className="bg-[#132038] text-muted">
                                                    <tr>
                                                      <th className="py-1.5 pr-2 pl-2.5">Batter</th>
                                                      <th className="px-2 py-1.5">Dismissal</th>
                                                      <th className="px-1.5 py-1.5 text-right">R</th>
                                                      <th className="px-1.5 py-1.5 text-right">B</th>
                                                      <th className="px-1.5 py-1.5 text-right">4s</th>
                                                      <th className="px-1.5 py-1.5 text-right">6s</th>
                                                      <th className="py-1.5 pr-2.5 pl-1.5 text-right">
                                                        SR
                                                      </th>
                                                    </tr>
                                                  </thead>
                                                  <tbody className="divide-y divide-line">
                                                    {inn.batters.map((bat) => (
                                                      <tr key={bat.name}>
                                                        <td className="py-1.5 pr-2 pl-2.5 font-semibold whitespace-nowrap text-[#f8fafc]">
                                                          {bat.name}
                                                        </td>
                                                        <td className="px-2 py-1.5 text-muted">
                                                          {bat.dismissal}
                                                        </td>
                                                        <td className="px-1.5 py-1.5 text-right font-bold tabular-nums">
                                                          {bat.runs}
                                                        </td>
                                                        <td className="px-1.5 py-1.5 text-right tabular-nums text-muted">
                                                          {bat.balls}
                                                        </td>
                                                        <td className="px-1.5 py-1.5 text-right tabular-nums text-muted">
                                                          {bat.fours}
                                                        </td>
                                                        <td className="px-1.5 py-1.5 text-right tabular-nums text-muted">
                                                          {bat.sixes}
                                                        </td>
                                                        <td className="py-1.5 pr-2.5 pl-1.5 text-right tabular-nums text-muted">
                                                          {bat.sr}
                                                        </td>
                                                      </tr>
                                                    ))}
                                                  </tbody>
                                                </table>
                                              </div>
                                              <p className="text-[11px] text-muted">
                                                Extras: {inn.extras.total} (wd {inn.extras.wides}, nb{' '}
                                                {inn.extras.noBalls}, b {inn.extras.byes}, lb{' '}
                                                {inn.extras.legByes})
                                              </p>
                                              <div className="overflow-x-auto rounded-lg border border-line">
                                                <table className="w-full text-left text-[11px]">
                                                  <thead className="bg-[#132038] text-muted">
                                                    <tr>
                                                      <th className="py-1.5 pr-2 pl-2.5">Bowler</th>
                                                      <th className="px-1.5 py-1.5 text-right">O</th>
                                                      <th className="px-1.5 py-1.5 text-right">M</th>
                                                      <th className="px-1.5 py-1.5 text-right">R</th>
                                                      <th className="px-1.5 py-1.5 text-right">W</th>
                                                      <th className="py-1.5 pr-2.5 pl-1.5 text-right">
                                                        ECO
                                                      </th>
                                                    </tr>
                                                  </thead>
                                                  <tbody className="divide-y divide-line">
                                                    {inn.bowlers.map((bowl) => (
                                                      <tr key={bowl.name}>
                                                        <td className="py-1.5 pr-2 pl-2.5 font-semibold whitespace-nowrap text-[#f8fafc]">
                                                          {bowl.name}
                                                        </td>
                                                        <td className="px-1.5 py-1.5 text-right tabular-nums text-muted">
                                                          {bowl.overs}
                                                        </td>
                                                        <td className="px-1.5 py-1.5 text-right tabular-nums text-muted">
                                                          {bowl.maidens}
                                                        </td>
                                                        <td className="px-1.5 py-1.5 text-right tabular-nums text-muted">
                                                          {bowl.runs}
                                                        </td>
                                                        <td className="px-1.5 py-1.5 text-right font-bold tabular-nums text-[#fbbf24]">
                                                          {bowl.wickets}
                                                        </td>
                                                        <td className="py-1.5 pr-2.5 pl-1.5 text-right tabular-nums text-muted">
                                                          {bowl.economy}
                                                        </td>
                                                      </tr>
                                                    ))}
                                                  </tbody>
                                                </table>
                                              </div>
                                              {inn.fallOfWickets.length > 0 && (
                                                <p className="text-[11px] text-muted">
                                                  <strong className="text-[#f8fafc]">FOW:</strong>{' '}
                                                  {inn.fallOfWickets
                                                    .map(
                                                      (f) =>
                                                        `${f.wicket}-${f.runs} (${f.batter}, ${f.over})`,
                                                    )
                                                    .join(', ')}
                                                </p>
                                              )}
                                            </div>
                                          ))
                                        )}
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      ) : (
                        <p className="text-xs text-muted">
                          No completed innings or matches recorded in PostgreSQL yet.
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      <h3 className="text-xs font-bold tracking-wider text-muted uppercase">
                        Past Fan Chat Messages ({demoHistory?.pastMessages?.length ?? 0})
                      </h3>
                      {demoHistory?.pastMessages?.length ? (
                        <div className="max-h-[260px] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-[#070e1c]/40">
                          {demoHistory.pastMessages.map((pm) => (
                            <div key={pm.id} className="flex items-start justify-between gap-2 px-3.5 py-2.5">
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-[#fbbf24]">{pm.userName}</p>
                                <p className="break-words text-xs text-[#f8fafc]">{pm.text}</p>
                              </div>
                              <span className="shrink-0 text-[11px] text-muted">
                                {new Date(pm.createdAt).toLocaleString()}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted">
                          No approved fan chat messages recorded yet.
                        </p>
                      )}
                    </div>
                  </div>
                ) : (
                  <dl className="grid grid-cols-1 gap-4 p-5 text-sm sm:grid-cols-2">
                    {[
                      [
                        'Fixture',
                        `${match?.battingTeam || 'India'} vs ${match?.bowlingTeam || 'England'}`,
                      ],
                      ['Match ID', matchId],
                      ['Venue', match?.venue || 'Wankhede Stadium, Mumbai'],
                      ['Status', match?.status || 'live'],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <dt className="font-bold text-muted">{label}</dt>
                        <dd className="mt-1">{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </section>
              )}
              </>
              )}
            </div>

            <aside className="min-w-0 space-y-4" aria-label="Fan features">
              {feedMode === 'demo' && (
              <section className={`${card} overflow-hidden`}>
                <div className="border-b border-[#1e2d4a] bg-[#0ea5e9]/15 px-5 py-3.5">
                  <SectionTitle
                    icon="target"
                    aside={
                      <span className="rounded-md bg-[#0b1222] px-2 py-1 text-xs font-bold tracking-wider text-[#fbbf24]">
                        {finished ? 'CLOSED' : `OVER ${nextOverNumber}`}
                      </span>
                    }
                  >
                    Predict the Over
                  </SectionTitle>
                </div>
                <div className="px-5 pt-4 pb-4">
                  <p className="text-sm text-muted">
                    How many runs will {match?.battingTeam || 'the batting team'} score in Over{' '}
                    {nextOverNumber}?
                  </p>
                  <div className="my-3 grid grid-cols-3 gap-2">
                    {BUCKETS.map((b) => {
                      const selected = (predictionForNextOver?.bucket ?? bucket) === b
                      return (
                        <button
                          key={b}
                          type="button"
                          disabled={finished || Boolean(predictionForNextOver)}
                          onClick={() => setBucket(b)}
                          className={`min-h-11 rounded-xl border text-sm font-bold transition ${
                            selected
                              ? 'border-[#38bdf8] bg-[#0ea5e9]/15 text-[#fbbf24]'
                              : 'border-line bg-[#1a2233] text-ink hover:bg-[#132038]'
                          }`}
                        >
                          {b} runs
                        </button>
                      )
                    })}
                  </div>
                  <button
                    disabled={finished || Boolean(predictionForNextOver) || predictionLoading}
                    onClick={handlePredict}
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-lime px-3 text-sm font-extrabold text-[#050914] hover:bg-[#fbbf24] disabled:bg-[#132038] disabled:text-[#9ca3af]"
                  >
                    {finished
                      ? 'Innings complete'
                      : predictionForNextOver
                        ? `Locked: ${predictionForNextOver.bucket} runs`
                        : predictionLoading
                          ? 'Locking…'
                          : 'Lock prediction'}
                    <Icon
                      name={predictionForNextOver || finished ? 'target' : 'arrow'}
                      size={16}
                    />
                  </button>
                  {predictionNotice && (
                    <p role="status" className="mt-2 text-xs font-semibold text-[#fbbf24]">
                      {predictionNotice}
                    </p>
                  )}
                  <p className="mt-3 flex items-center gap-1.5 text-sm text-muted">
                    <Icon name="clock" size={15} /> Exact bucket: 10 pts · Close: 3 pts
                  </p>
                </div>
              </section>
              )}

              <section className={`${card} p-5`}>
                <SectionTitle
                  icon="spark"
                  aside={
                    <span className="rounded-md bg-[#f0ebfa] px-2 py-1 text-xs font-bold tracking-wide text-[#593d83]">
                      AI
                    </span>
                  }
                >
                  Ask the Match
                </SectionTitle>
                <p className="mt-1.5 text-sm text-muted">
                  Get quick answers from the live match data.
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {prompts.map((p) => (
                    <button
                      key={p}
                      onClick={() => ask(p)}
                      className="min-h-11 rounded-full border border-line px-2.5 text-sm font-semibold text-[#d1d5db] hover:bg-[#132038]"
                    >
                      {p}
                    </button>
                  ))}
                </div>
                {assistantOpen && (
                  <div className="mt-3 space-y-2">
                    {answer && (
                      <div aria-live="polite" className="rounded-xl bg-[#132038] p-3 text-sm">
                        <p className="font-bold">{asked}</p>
                        <p className="mt-1 text-muted">{answer}</p>
                      </div>
                    )}
                    <form
                      className="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault()
                        ask(question)
                      }}
                    >
                      <input
                        id="ask-question"
                        aria-label="Ask a match question"
                        className={`${control} min-w-0 flex-1 text-sm`}
                        value={question}
                        onChange={(e) => setQuestion(e.target.value)}
                        placeholder="Ask about this match…"
                        maxLength={160}
                      />
                      <button
                        aria-label="Send question"
                        className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#f59e0b] text-[#050914] hover:bg-[#fbbf24]"
                      >
                        <Icon name="send" size={16} />
                      </button>
                    </form>
                  </div>
                )}
              </section>

              {rankings()}
              {chat()}
            </aside>
          </div>
        ) : (
          <div className="max-w-3xl">
            {view === 'Leaderboard' ? rankings(true) : chat(true)}
          </div>
        )}

        <footer className="mt-7 flex flex-wrap justify-between gap-2 border-t border-line pt-4 text-sm text-muted">
          <span className="font-display font-bold text-[#f8fafc]">Krickbazz</span>
          <span>
            {selectedLiveMatch
              ? 'Live Cricket · Real-time Scores'
              : `Demo Simulator (${matchId}) · Real-time`}
          </span>
        </footer>
      </main>

      {authModalOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={authMode === 'login' ? 'Sign in' : 'Create account'}
        >
          <div className={`${card} w-full max-w-md p-6`}>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold">
                {authMode === 'login' ? 'Sign in to Krickbazz' : 'Create your account'}
              </h2>
              <button
                onClick={() => setAuthModalOpen(false)}
                className="rounded-lg px-2 py-1 text-sm font-bold text-muted hover:bg-[#132038]"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleAuthSubmit} className="mt-4 space-y-3">
              {authMode === 'signup' && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-muted">Name</label>
                  <input
                    required
                    minLength={2}
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    placeholder="Cricket Fan"
                    className={`${control} w-full text-sm`}
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-bold text-muted">Email</label>
                <input
                  type="email"
                  required
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="fan@example.com"
                  className={`${control} w-full text-sm`}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-muted">Password</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className={`${control} w-full text-sm`}
                />
              </div>
              {authError && <p className="text-sm font-medium text-[#f87171]">{authError}</p>}
              <button
                type="submit"
                disabled={authLoading}
                className="min-h-11 w-full rounded-[10px] bg-lime text-sm font-extrabold text-ink hover:bg-[#fbbf24] disabled:opacity-50"
              >
                {authLoading
                  ? 'Please wait…'
                  : authMode === 'login'
                    ? 'Sign in'
                    : 'Create account'}
              </button>
            </form>
            <p className="mt-4 text-center text-sm text-muted">
              {authMode === 'login' ? 'New here?' : 'Already have an account?'}{' '}
              <button
                type="button"
                onClick={() => {
                  setAuthMode(authMode === 'login' ? 'signup' : 'login')
                  setAuthError('')
                }}
                className="font-bold text-[#fbbf24] hover:underline"
              >
                {authMode === 'login' ? 'Sign up' : 'Sign in'}
              </button>
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
