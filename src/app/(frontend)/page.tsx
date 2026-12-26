'use client'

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
  type LeaderboardEntry,
  type MatchSummary,
  type Prediction,
  type User,
} from '@/lib/api'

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

const card = 'rounded-[18px] border border-line bg-white shadow-[0_2px_3px_#19251b05]'
const control = 'min-h-11 rounded-xl border border-line bg-white px-3 hover:bg-[#f1f5ed]'

const ballLabel = (b: BallEvent) =>
  b.isWicket ? 'W' : b.isWide ? 'Wd' : String(b.runs)

const highlight = (ball: string) =>
  ball === 'W'
    ? 'bg-[#ffebe8] text-[#9e322b]'
    : ball === '6'
      ? 'bg-[#176245] text-white'
      : ball === '4'
        ? 'bg-[#def3c5] text-[#315519]'
        : 'bg-[#edf1ec] text-ink'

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

function TeamBadge({ code, secondary = false }: { code: string; secondary?: boolean }) {
  return (
    <span
      className={`grid size-10 shrink-0 place-items-center rounded-full border border-white/20 font-display text-xs font-bold ${
        secondary ? 'bg-[#f5e9e8] text-[#852c34]' : 'bg-[#e1edff] text-[#234286]'
      }`}
      aria-hidden="true"
    >
      {code.slice(0, 3).toUpperCase()}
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
      <h2 className="flex items-center gap-2.5 font-display text-[19px] font-bold tracking-[-.035em]">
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
  const [balls, setBalls] = useState<BallEvent[]>([])
  const [wsConnected, setWsConnected] = useState(false)
  const [backendError, setBackendError] = useState('')
  const lastSeqRef = useRef<number>(0)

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

  useEffect(() => {
    let active = true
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
    }
  }, [loadMatchData])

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
    let closed = false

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
              commentary: payload.commentary,
              timestamp: payload.timestamp,
            }

            setBalls((prev) => [...prev, newBall])
            setMatch((prev) => {
              if (!prev) return prev
              const totalRuns = (prev.totalRuns ?? 0) + newBall.runs
              const wickets = (prev.wickets ?? 0) + (newBall.isWicket ? 1 : 0)
              const legalBalls = newBall.over * 6 + newBall.ball
              const oversStr = `${newBall.over}.${newBall.ball}`
              const crr = legalBalls > 0 ? ((totalRuns * 6) / legalBalls).toFixed(2) : '0.00'
              return {
                ...prev,
                totalRuns,
                wickets,
                overs: oversStr,
                currentRunRate: crr,
              }
            })

            // Refresh leaderboard at end of over
            if (newBall.ball === 6) {
              api
                .getLeaderboard(matchId)
                .then((res) => setLeaderboard(res.leaderboard))
                .catch(() => {})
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
  const nextOverNumber = currentOverNumber + 1
  const finished = match?.status === 'completed' || match?.status === 'finished'

  const currentOverBalls = useMemo(
    () => balls.filter((b) => b.over === parsedOvers.completedOvers),
    [balls, parsedOvers.completedOvers],
  )
  const lastBall = balls[balls.length - 1]

  const predictionForNextOver = useMemo(
    () => myPredictions.find((p) => p.over === nextOverNumber),
    [myPredictions, nextOverNumber],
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
        { innings: match?.innings ?? 1, over: nextOverNumber, bucket },
        token,
      )
      setMyPredictions((prev) => [...prev, prediction])
      setPredictionNotice(`Locked ${bucket} runs for Over ${nextOverNumber}.`)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setPredictionNotice('Over already started or already predicted.')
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

  function ask(value: string) {
    const text = value.trim()
    if (!text) return
    setAsked(text)
    setQuestion('')
    setAssistantOpen(true)
    const q = text.toLowerCase()
    if (!match) {
      setAnswer('Match data is still loading.')
      return
    }
    if (/run rate|pace|crr/.test(q)) {
      setAnswer(
        `${match.battingTeam} are scoring at ${match.currentRunRate} runs per over after ${match.overs} overs.`,
      )
    } else if (/over|recap|ball/.test(q)) {
      setAnswer(
        currentOverBalls.length
          ? `Over ${currentOverNumber}: ${currentOverBalls.map(ballLabel).join(', ')}.`
          : 'No deliveries recorded for this over yet.',
      )
    } else if (/score|runs|wicket/.test(q)) {
      setAnswer(
        `${match.battingTeam} are ${match.totalRuns}/${match.wickets} after ${match.overs} overs.`,
      )
    } else {
      setAnswer(
        `${match.battingTeam} ${match.totalRuns}/${match.wickets} (${match.overs} ov, CRR ${match.currentRunRate}).`,
      )
    }
  }

  function chat(full = false) {
    return (
      <section className={`${card} p-5`}>
        <SectionTitle
          icon="chat"
          aside={
            <span className="rounded-full bg-[#edf4e8] px-2.5 py-1 text-xs font-bold text-[#355728]">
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
            className="grid size-11 shrink-0 place-items-center rounded-xl bg-ink text-white hover:bg-[#304538] disabled:opacity-50"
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
                className="flex min-h-11 items-center gap-1 text-sm font-bold text-[#345b2a] hover:underline"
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
              className="grid min-h-11 grid-cols-[24px_30px_1fr_auto] items-center gap-2.5 text-sm"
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
    <div className="min-h-screen bg-[#f4f6f0] text-ink">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-[1370px] flex-wrap items-center justify-between gap-x-6 px-4 sm:px-8 lg:px-10">
          <button
            onClick={() => setView('Match Centre')}
            className="flex min-h-[68px] items-center gap-2.5"
            aria-label="Krikbuzz Live home"
          >
            <span className="grid size-9 place-items-center rounded-[10px] bg-lime text-ink">
              <Icon name="pulse" size={23} />
            </span>
            <span className="font-display text-[23px] font-bold tracking-[-.075em]">
              Krikbuzz
              <span className="ml-1.5 align-middle font-sans text-xs font-bold tracking-[.1em] text-[#3f682f]">
                LIVE
              </span>
            </span>
          </button>

          <nav
            aria-label="Main navigation"
            className="order-3 flex w-full self-stretch gap-4 sm:order-none sm:w-auto sm:gap-7"
          >
            {nav.map((item) => (
              <button
                key={item.label}
                aria-current={view === item.label ? 'page' : undefined}
                onClick={() => setView(item.label)}
                className={`flex min-h-11 items-center gap-1.5 border-b-2 px-0.5 text-sm font-bold sm:gap-2 ${
                  view === item.label
                    ? 'border-[#528e33] text-ink'
                    : 'border-transparent text-muted hover:text-ink'
                }`}
              >
                <Icon name={item.icon} size={16} />
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setView('Match Centre')
                setAssistantOpen(true)
                window.setTimeout(() => document.getElementById('ask-question')?.focus(), 0)
              }}
              className="hidden min-h-11 items-center gap-2 rounded-[10px] border border-line px-3.5 text-sm font-bold hover:bg-[#f1f5ed] md:flex"
            >
              <Icon name="spark" size={16} /> Ask the Match
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[#edf4e8] px-3 py-1.5 text-xs font-bold text-[#355728]">
                  {user.name}
                  {user.role === 'admin' ? ' · ADMIN' : ''}
                </span>
                <button
                  onClick={handleLogout}
                  className="min-h-10 rounded-[10px] border border-line px-3 text-xs font-bold text-muted hover:bg-[#f1f5ed] hover:text-ink"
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
                className="min-h-11 rounded-[10px] bg-ink px-4 text-sm font-bold text-white hover:bg-[#304538]"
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
            className="mb-4 rounded-xl border border-[#e8b4ae] bg-[#ffebe8] px-4 py-3 text-sm font-medium text-[#9e322b]"
          >
            {backendError}
          </div>
        )}

        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="mb-1.5 flex items-center gap-2 text-xs font-bold tracking-[.17em] text-[#3f682f]">
              <span className="size-1.5 rounded-full bg-[#4f8b32]" /> THE LIVE EXPERIENCE
            </p>
            <h1 className="font-display text-[36px] leading-none font-bold tracking-[-.065em] sm:text-[46px]">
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
          <div className="flex items-center gap-2 rounded-full border border-[#d9e3d4] bg-white px-3 py-1.5 text-xs font-bold tracking-[.08em] text-[#375831]">
            <span
              className={`size-2 rounded-full ${
                wsConnected ? 'bg-[#62a740]' : 'bg-[#a18c55]'
              }`}
            />
            {wsConnected ? 'WS CONNECTED' : 'WS RECONNECTING'}
          </div>
        </div>

        {view === 'Match Centre' ? (
          <div className="grid items-start gap-5 min-[840px]:grid-cols-[minmax(0,1fr)_310px] lg:grid-cols-[minmax(0,1fr)_345px] xl:grid-cols-[minmax(0,1fr)_370px]">
            <div className="min-w-0 space-y-4">
              <section
                className="relative isolate overflow-hidden rounded-[20px] bg-[#112c21] text-white shadow-[0_4px_12px_#142e2120]"
                aria-label="Match score"
              >
                <div className="pointer-events-none absolute top-0 right-0 -z-10 hidden h-full w-[59%] items-center sm:flex">
                  <FieldArt />
                </div>
                <div className="bg-linear-to-r from-[#112c21] via-[#112c21]/94 to-transparent px-5 pt-5 pb-5 sm:px-7 sm:pt-6">
                  <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="flex items-center gap-1.5 rounded-md bg-lime px-2 py-1 text-xs font-extrabold tracking-wider text-ink">
                      <span className="size-1.5 rounded-full bg-[#234020]" />
                      {finished ? 'COMPLETE' : 'LIVE'}
                    </span>
                    <span className="text-xs font-bold tracking-[.12em] text-[#d0e1d2]">
                      T20 INTERNATIONAL <span className="mx-1 text-[#9cc191]">/</span>{' '}
                      {matchId.toUpperCase()}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <TeamBadge code={match?.battingTeam || 'IND'} />
                    <div>
                      <div className="font-display text-[18px] leading-tight font-bold">
                        {match?.battingTeam || 'India'}
                      </div>
                      <div className="text-sm text-[#d2e2d4]">
                        {match?.innings ? `Innings ${match.innings}` : '1st innings'}
                      </div>
                    </div>
                  </div>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
                    <span className="font-display text-[62px] leading-none font-bold tracking-[-.085em] tabular-nums sm:text-[74px]">
                      {match?.totalRuns ?? 0}
                      <span className="text-[#b8ee67]">/{match?.wickets ?? 0}</span>
                    </span>
                    <span className="font-display text-[17px] font-medium text-[#d2e2d4]">
                      ({match?.overs ?? '0.0'} ov)
                    </span>
                  </div>
                  <div className="mt-4 flex items-center gap-3">
                    <TeamBadge code={match?.bowlingTeam || 'ENG'} secondary />
                    <div>
                      <div className="font-display text-[17px] leading-tight font-bold">
                        {match?.bowlingTeam || 'England'}
                      </div>
                      <p className="text-sm text-[#d2e2d4]">Bowling</p>
                    </div>
                  </div>
                </div>
                <div className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/15 bg-[#10291e]/90 px-5 py-2 text-sm sm:px-7">
                  <span className="flex items-center gap-2 text-[#e2ede3]">
                    <Icon name="pin" size={16} />{' '}
                    {match?.venue || 'Wankhede Stadium, Mumbai'}
                  </span>
                  <div className="flex items-center gap-3">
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
                          className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-white/10"
                        >
                          Start
                        </button>
                        <button
                          onClick={() => handleSimulate('stop')}
                          title="Stop simulator"
                          className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-white/10"
                        >
                          Stop
                        </button>
                        <button
                          onClick={() => handleSimulate('step')}
                          title="Step one ball"
                          className="rounded-lg border border-white/20 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-white/10"
                        >
                          Step
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </section>

              <section
                className={`${card} flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3`}
                aria-label="Current over"
              >
                <div className="flex items-center gap-2.5">
                  <span className="grid size-9 place-items-center rounded-lg bg-[#ebf3e5] text-[#3a642a]">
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
                  <span className="ml-auto text-sm font-bold text-[#426332]">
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

              <section className={`${card} overflow-hidden`}>
                <div
                  className="flex flex-wrap items-center gap-x-5 border-b border-line px-5"
                  aria-label="Match details"
                >
                  {['Live Feed', 'Match Info'].map((t) => (
                    <button
                      key={t}
                      onClick={() => setTab(t)}
                      aria-pressed={tab === t}
                      className={`min-h-[51px] border-b-2 px-0.5 text-sm font-bold ${
                        tab === t
                          ? 'border-[#5d9d3d] text-ink'
                          : 'border-transparent text-muted hover:text-ink'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                  <span className="ml-auto flex items-center gap-1.5 text-xs font-bold tracking-wider text-[#486340]">
                    <span className="size-1.5 rounded-full bg-[#79ac55]" />{' '}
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
                            className="grid grid-cols-[38px_35px_minmax(0,1fr)] items-start gap-2 py-3.5 sm:grid-cols-[45px_38px_minmax(0,1fr)] sm:gap-3"
                          >
                            <span className="pt-1.5 font-display text-sm font-bold text-muted">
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
                                  <span className="ml-1.5 rounded bg-[#eef3e9] px-1.5 py-0.5 font-sans text-xs font-bold tracking-wide text-[#41613b]">
                                    LATEST
                                  </span>
                                )}
                              </p>
                              <p className="mt-0.5 text-sm text-muted">
                                {b.commentary ||
                                  `${b.batter ? `${b.batter}: ` : ''}Ball #${b.seq}`}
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
            </div>

            <aside className="min-w-0 space-y-4" aria-label="Fan features">
              <section className={`${card} overflow-hidden`}>
                <div className="border-b border-[#dce8d2] bg-[#ebf4e1] px-5 py-3.5">
                  <SectionTitle
                    icon="target"
                    aside={
                      <span className="rounded-md bg-white px-2 py-1 text-xs font-bold tracking-wider text-[#42632e]">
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
                              ? 'border-[#4f8b32] bg-[#ebf4e1] text-[#2b4c1f]'
                              : 'border-line bg-[#f7f9f5] text-ink hover:bg-[#edf3e7]'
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
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-lime px-3 text-sm font-extrabold hover:bg-[#b7ef51] disabled:bg-[#e9f1e0] disabled:text-[#48603d]"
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
                    <p role="status" className="mt-2 text-xs font-semibold text-[#355728]">
                      {predictionNotice}
                    </p>
                  )}
                  <p className="mt-3 flex items-center gap-1.5 text-sm text-muted">
                    <Icon name="clock" size={15} /> Exact bucket: 10 pts · Close: 3 pts
                  </p>
                </div>
              </section>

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
                      className="min-h-11 rounded-full border border-line px-2.5 text-sm font-semibold text-[#3b5140] hover:bg-[#edf4e8]"
                    >
                      {p}
                    </button>
                  ))}
                </div>
                {assistantOpen && (
                  <div className="mt-3 space-y-2">
                    {answer && (
                      <div aria-live="polite" className="rounded-xl bg-[#f1f5ed] p-3 text-sm">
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
                        className="grid size-11 shrink-0 place-items-center rounded-xl bg-ink text-white hover:bg-[#304538]"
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
          <span className="font-display font-bold">Krikbuzz Live</span>
          <span>Connected to {matchId} · Real-time WebSocket + REST</span>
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
                {authMode === 'login' ? 'Sign in to Krikbuzz' : 'Create your account'}
              </h2>
              <button
                onClick={() => setAuthModalOpen(false)}
                className="rounded-lg px-2 py-1 text-sm font-bold text-muted hover:bg-[#f1f5ed]"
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
              {authError && <p className="text-sm text-[#9e322b]">{authError}</p>}
              <button
                type="submit"
                disabled={authLoading}
                className="min-h-11 w-full rounded-[10px] bg-lime text-sm font-extrabold text-ink hover:bg-[#b7ef51] disabled:opacity-50"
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
                className="font-bold text-[#345b2a] hover:underline"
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
