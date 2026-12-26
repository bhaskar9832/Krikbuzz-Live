# Krickbazz Live — Complete Project Documentation

Full from-scratch documentation for **Krickbazz Live**: a real-time, AI-powered cricket match centre combining an always-live simulated match pipeline, read-only real international/domestic match feeds, an automatic 5-day schedule worker, over predictions, a live leaderboard, moderated fan chat, grounded AI Q&A, and a production NGINX + Docker deployment stack.

> **Related Docs:** [README.md](README.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [ERRORS.md](ERRORS.md)

---

## Table of Contents

1. [Project Overview & Goals](#1-project-overview--goals)
2. [Tech Stack](#2-tech-stack)
3. [Repository Structure](#3-repository-structure)
4. [System Architecture](#4-system-architecture)
5. [Database Schema & Constraints](#5-database-schema--constraints)
6. [Cricket Rules & Simulation Engine](#6-cricket-rules--simulation-engine)
7. [Real-Time Pipeline & Reconnection](#7-real-time-pipeline--reconnection)
8. [Real Match Feeds & 5-Day Auto-Scheduler](#8-real-match-feeds--5-day-auto-scheduler)
9. [API & WebSocket Reference](#9-api--websocket-reference)
10. [AI Features & Production Guardrails](#10-ai-features--production-guardrails)
11. [Frontend Guide](#11-frontend-guide)
12. [Local Development Setup](#12-local-development-setup)
13. [Production Deployment (NGINX + Docker)](#13-production-deployment-nginx--docker)
14. [Testing & Verification](#14-testing--verification)
15. [Troubleshooting & Known Limitations](#15-troubleshooting--known-limitations)
16. [AI Usage Log](#16-ai-usage-log)

---

## 1. Project Overview & Goals

Cricket fans watch matches on phones where millions open the same screen at once:
- Scores must update in **under a second** for every connected fan.
- Fans who temporarily lose network connectivity must **catch up without missing or duplicating a ball**.
- The app must feel alive with **ball-by-ball commentary, over predictions, a live leaderboard, moderated fan chat, and grounded match Q&A**.
- Real cricket data and demo simulations must remain **strictly separated** so simulated events never corrupt real match scores.

### Two Operating Modes
| Mode | Purpose | Data Source | Update Model |
| --- | --- | --- | --- |
| **Demo Simulator (`demo`)** | Always-live demonstration match (`India vs Australia`, T20I) | PostgreSQL + Rules Engine Simulator (`3s` tick, loops forever) | Transactional Outbox → Redis Pub/Sub → Native WebSocket (`/ws`) |
| **Real Match Mode** | Read-only **Live / Upcoming / Recent** fixtures, scorecards & series records | CricketData.org (`CRICAPI_KEY`, server-side only) | 6h Auto-Scheduler + Redis fresh/stale cache + NGINX 60s edge cache |

---

## 2. Tech Stack

- **Frontend:** React 18, TypeScript, Vite 6, Tailwind CSS v4, custom dark stadium-navy/electric-blue/amber theme
- **Backend:** Node.js 22, Express 4, TypeScript (`NodeNext`), native WebSockets (`ws`), Zod validation, Pino logging, Helmet, CORS, bcryptjs, JWT
- **Database:** PostgreSQL 16 with Prisma ORM (`backend/prisma/schema.prisma`)
- **Cache, Locks & Pub/Sub:** Redis 7 (`ioredis`)
- **AI:** Google Gemini 2.5 Flash (server-side REST calls with strict guardrails and fallbacks)
- **External Cricket Data:** CricketData.org API (`/v1/currentMatches`, `/v1/matches`, `/v1/match_scorecard`, `/v1/series`, `/v1/series_info`)
- **Edge Proxy & Deployment:** NGINX 1.27 Alpine, Docker multi-stage builds, Docker Compose
- **Note:** Pure Node.js/TypeScript stack — **no Python** anywhere.

---

## 3. Repository Structure

```text
Krickbuzz/
├── .env.example                                  # Complete environment variable template
├── .gitignore                                    # Ignores node_modules, .env*, dist, .DS_Store (tracks !.env.example)
├── .dockerignore                                 # Excludes dev/build artifacts from Docker context
├── docker-compose.yml                            # Local dev: PostgreSQL 16 (5432) & Redis 7 (6379)
├── docker-compose.prod.yml                       # Full production stack: postgres, redis, backend, nginx
├── README.md                                     # Concise setup, HLD/LLD, endpoints & submission checklist
├── ARCHITECTURE.md                               # Diagrams, Prisma ERD & engineering trade-offs
├── DOCUMENTATION.md                              # This complete project documentation
├── ERRORS.md                                     # Full error, root-cause & troubleshooting log
├── nginx/
│   └── nginx.conf                                # Load balancer, edge cache, WS upgrade & SPA server
├── backend/
│   ├── Dockerfile                                # Multi-stage Node 22 build (non-root `node` user)
│   ├── .dockerignore
│   ├── package.json                              # dev, build, start, typecheck, db:* scripts
│   ├── tsconfig.json                             # Strict TypeScript config
│   ├── prisma/
│   │   ├── schema.prisma                         # 8 PostgreSQL models + unique/index constraints
│   │   └── seed.ts                               # Seeds the `demo` match (India vs Australia)
│   └── src/
│       ├── server.ts                             # Boots Express, WS hub, workers, demo auto-seed & graceful shutdown
│       ├── app.ts                                # Middleware, /api/health, /api/auth, /api/cricket, /api/matches
│       ├── config/
│       │   ├── env.ts                            # Zod-validated env vars
│       │   ├── database.ts                       # Prisma client
│       │   └── redis.ts                          # Redis client + Pub/Sub subscriber factory
│       ├── middleware/
│       │   └── auth.middleware.ts                # JWT verification & role guard (`requireAuth`, `requireRole`)
│       ├── modules/
│       │   ├── auth/                             # signup, login, me (bcrypt + 7d JWT)
│       │   ├── matches/                          # match list/detail, balls recovery, ask, history, cricket.engine.ts
│       │   ├── cricket/cricket.routes.ts         # /api/cricket/{live,upcoming,recent,schedule,series,scorecard,records}
│       │   ├── predictions/                      # over prediction locking, scoring (10/3/0) & idempotent settlement
│       │   ├── leaderboard/                      # match rankings derived from settled predictions
│       │   ├── chat/                             # Redis 5/10s rate limit, moderation & outbox persistence
│       │   ├── simulator/simulator.service.ts    # 3s demo loop, Redis lock, innings transitions, async commentary
│       │   └── simulation/
│       │       ├── formats.config.ts             # TEST, FIRST_CLASS, ODI, LIST_A, T20, T20I, T10, THE_HUNDRED
│       │       ├── rules.engine.ts               # Pure delivery/scoring/dismissal/result state machine
│       │       ├── delivery.generator.ts         # Seeded, normalized, phase- & chase-aware delivery + commentary generator
│       │       └── simulation.test.ts            # 7 automated unit tests (`node:test`)
│       ├── services/
│       │   ├── cricapi.service.ts                # Paginated CricAPI client, Redis fresh+stale cache, series & 5-day schedule
│       │   └── gemini.service.ts                 # Chat moderation, grounded Ask the Match Q&A, async demo commentary
│       ├── websocket/server.ts                   # Native `ws` hub with buffer-replay-flush reconnection
│       └── workers/
│           ├── outbox.worker.ts                  # 250ms poller publishing OutboxEvent rows to Redis `match:<id>`
│           └── schedule.worker.ts                # 6h background worker syncing upcoming 5-day schedule (Redis-locked)
├── frontend/
│   ├── Dockerfile                                # Builds Vite SPA into nginx:1.27-alpine
│   ├── .dockerignore
│   ├── postcss.config.js                         # Isolates Vite from root Next.js PostCSS config
│   ├── index.html                                # Krickbazz title, favicon, theme-color, meta description
│   ├── package.json
│   ├── public/
│   │   └── krickbazz-logo.png                    # Transparent Krickbazz logo (1024×341)
│   └── src/
│       ├── main.tsx
│       ├── vite-env.d.ts                         # Vite `ImportMeta.env` types
│       ├── index.css                             # Tailwind v4 theme tokens (navy, electric blue, amber-gold)
│       ├── lib/
│       │   ├── api.ts                            # Typed REST client (same-origin in prod, localhost:5001 in dev)
│       │   └── teamFlags.ts                      # 100+ ICC SVG flags + IPL/BBL/PSL/domestic crests & colors
│       └── App.tsx                               # Match Centre, Demo vs Real tabs, schedule list, predictions, chat, Q&A
└── src/                                          # Legacy Figma Make Next.js export (kept intact; Vite is canonical)
```

---

## 4. System Architecture

```mermaid
flowchart TD
    User["Fan Browser / Mobile Web App"] -->|"HTTP / WebSocket"| Nginx["NGINX Edge Proxy & Load Balancer"]

    subgraph Edge["NGINX Edge Layer"]
        Nginx -->|"Static /assets/*"| Static["Built React + Vite SPA"]
        Nginx -->|"60s Edge Cache + Use Stale"| CricketCache["cricket_cache (/api/cricket/*)"]
        Nginx -->|"Uncached REST"| ApiProxy["/api/* Proxy (least_conn)"]
        Nginx -->|"WS Upgrade (1h timeout)"| WsProxy["/ws Proxy"]
    end

    CricketCache --> Express["Node.js + Express Backend"]
    ApiProxy --> Express
    WsProxy --> WsHub["WebSocket Hub (/ws?matchId&since)"]

    subgraph Data["Persistence & Messaging"]
        PG[("PostgreSQL (Prisma)")]
        Redis[("Redis (Cache, Locks, Rate Limits, Pub/Sub)")]
    end

    subgraph External["External APIs (Server-Side Only)"]
        CricAPI["CricketData.org API"]
        Gemini["Google Gemini 2.5 Flash"]
    end

    Express --> PG
    Express --> Redis
    Express --> Gemini
    Express --> CricAPI
    Redis -->|"PSUBSCRIBE match:*"| WsHub
    WsHub -->|"Replay missed balls"| PG
```

### Core Architectural Pillars
1. **Stateless horizontal scaling:** Any backend container can serve any REST request or WebSocket connection; Redis Pub/Sub fans out events to all instances.
2. **PostgreSQL as source of truth:** All authoritative match scores, sequences, predictions, settlements, chat messages, commentary, and outbox events live in PostgreSQL.
3. **Non-blocking real-time pipeline:** Ball delivery never waits on AI calls. Fallback commentary commits immediately inside `prisma.$transaction()`, and Gemini upgrades it asynchronously after commit.
4. **Multi-layer quota protection:** Real cricket endpoints pass through NGINX edge cache (`60s`) → Redis fresh cache (`15m` live / `6h` schedule) → Redis stale fallback (`24h`), preserving free-tier API quotas.
5. **Redis distributed locks:** `lock:simulator:<matchId>` and `lock:scheduler:schedule5d` ensure only one replica ticks or syncs external schedules when horizontally scaled.

---

## 5. Database Schema & Constraints

Defined in [`backend/prisma/schema.prisma`](backend/prisma/schema.prisma):

| Table (`@@map`) | Key Fields | Constraints & Indexes |
| --- | --- | --- |
| `users` | `id`, `name`, `email`, `passwordHash`, `role` (`fan \| admin`) | `UNIQUE(email)` |
| `matches` | `id` (e.g. `demo`), `teamA`, `teamB`, `status`, `currentInnings`, `battingTeam`, `bowlingTeam`, `totalRuns`, `wickets`, `legalBalls`, `currentOver`, `currentRunRate` | PK `id` |
| `balls` | `matchId`, `seq`, `innings`, `overNumber` (0-indexed), `ballInOver`, `batsmanRuns`, `extras`, `extraType`, `totalRuns`, `isLegal`, `isWicket`, `dismissalType` | `UNIQUE(matchId, seq)`, index `(matchId, innings, overNumber)` |
| `commentaries` | `ballId`, `text`, `status` (`PENDING \| COMPLETED \| FAILED`) | `UNIQUE(ballId)` |
| `predictions` | `userId`, `matchId`, `innings`, `overNumber` (0-indexed), `bucket` (`0-5 \| 6-10 \| 11+`), `status` (`OPEN \| LOCKED \| SETTLED`), `pointsAwarded` | `UNIQUE(userId, matchId, innings, overNumber)` |
| `over_settlements` | `matchId`, `innings`, `overNumber`, `totalRuns`, `actualBucket`, `settledAt` | `UNIQUE(matchId, innings, overNumber)` |
| `chat_messages` | `matchId`, `userId`, `text`, `moderationStatus` (`APPROVED \| REJECTED`) | index `(matchId, createdAt)` |
| `outbox_events` | `aggregateId` (`matchId`), `eventType`, `payload` (JSON), `createdAt`, `publishedAt` | index `(publishedAt, createdAt)` |

### Cricket Math Invariants
- **Overs:** Always calculated from integer `legalBalls`: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}` (never decimal arithmetic like `11.6`).
- **CRR:** `(totalRuns * 6) / legalBalls` (returns `0` when `legalBalls === 0`).
- **SR:** `(runs * 100) / ballsFaced`.
- **ECO:** `(runsConceded * ballsPerOver) / legalBalls`.
- **Wides & no-balls:** Do **not** increment `legalBalls`; **byes** and **leg-byes** do.

---

## 6. Cricket Rules & Simulation Engine

Located in `backend/src/modules/simulation/` and `backend/src/modules/simulator/simulator.service.ts`:

### Supported Formats (`formats.config.ts`)
| Format | Balls/Over | Max Overs/Innings | Innings/Team | Max Overs/Bowler | Special Rules |
| --- | --- | --- | --- | --- | --- |
| `TEST` | 6 | Unlimited | 2 | Unlimited | Red ball, declarations, follow-on |
| `FIRST_CLASS` | 6 | Unlimited | 2 | Unlimited | Red ball, declarations, follow-on |
| `ODI` | 6 | 50 | 1 | 10 | 3 powerplay phases, free hit, Super Over |
| `LIST_A` | 6 | 50 | 1 | 10 | 3 powerplay phases, free hit |
| `T20` / `T20I` | 6 | 20 | 1 | 4 | Powerplay 1–6, free hit, Super Over |
| `T10` | 6 | 10 | 1 | 2 | Powerplay 1–2, free hit, Super Over |
| `THE_HUNDRED` | 5 | 20 sets (100 balls) | 1 | 4 sets (20 balls) | 5-ball sets, powerplay 1–5 |

### Rules Engine (`rules.engine.ts`)
- Enforces legal vs illegal deliveries, free-hit protection after no-balls, strike rotation on odd runs and end-of-over, bowler change, and dismissal attribution (bowled/caught/caught_and_bowled/lbw/stumped/hit_wicket credit the bowler; run_out/obstructing_the_field/hit_the_ball_twice/timed_out do not).
- Tracks batter stats (`runs`, `ballsFaced`, `fours`, `sixes`, `strikeRate`, dismissal), bowler stats (`overs`, `maidens`, `runsConceded`, `wickets`, `economy`, `dots`, `wides`, `noBalls`), fall of wickets, and result calculation (`won by runs`, `won by wickets`, `Match tied`).

### Situation-Aware Delivery Generator (`delivery.generator.ts`)
- Supports deterministic seeded PRNG (`createSeededRng(seed)`).
- Adjusts outcome probabilities by match phase (`powerplay`, `middle`, `death`), chase required run rate (`RRR`), and wickets remaining (`>= 7` down).
- Uses **normalized outcome weights** so wicket probability is never clamped out during high-scoring powerplay/death overs.

### Simulator Lifecycle (`simulator.service.ts`)
- Auto-starts for `matchId === 'demo'` on server boot (after `ensureDemoMatchExists()`).
- Ticks every `3000ms` (`TICK_INTERVAL_MS = 3000`).
- Transitions `UPCOMING → LIVE`, handles **Innings 1 → Innings 2** swap (preserving each ball's own `innings` and emitting a dedicated `innings_change` outbox event with `target = firstInningsRuns + 1`), and persists the target across **memory → Redis → PostgreSQL** so restarts and scaled replicas never lose it.
- Emits `match_completed` when Innings 2 ends. Non-demo matches stop permanently; `demo` resets back to Innings 1 (`LIVE`) on the next tick so it loops forever.

---

## 7. Real-Time Pipeline & Reconnection

1. **Outbox Worker (`backend/src/workers/outbox.worker.ts`)**: Polls `outbox_events` where `published_at IS NULL` every `250ms`, publishes JSON payloads to Redis channel `match:<matchId>`, and stamps `published_at`.
2. **WebSocket Hub (`backend/src/websocket/server.ts`)**:
   - Client connects to `ws://<host>/ws?matchId=<id>&since=<lastSeq>`.
   - Server places client in **`buffering`** mode and listens on Redis `match:<id>`.
   - Server reads `highWaterMark = max(seq)` from PostgreSQL and replays missed balls (`seq > since && seq <= highWaterMark`), including `commentary`, `battingTeam`, `bowlingTeam`, `isWide`, and `extraType`.
   - Server flushes buffered live events with `seq > highWaterMark` and switches client to **`live`** mode.
3. **Frontend (`frontend/src/App.tsx`)**:
   - Tracks `lastSeqRef`, ignores any `seq <= lastSeqRef`, deduplicates balls by `seq`, handles `ball`, `chat`, `innings_change`, `match_completed`, and async `commentary` events.
   - Auto-reconnects after `2000ms` with `?since=${lastSeqRef.current}` and defers `ws.close()` during `CONNECTING` to avoid React 18 StrictMode warnings.

---

## 8. Real Match Feeds & 5-Day Auto-Scheduler

Implemented in `backend/src/services/cricapi.service.ts`, `backend/src/modules/cricket/cricket.routes.ts`, and `backend/src/workers/schedule.worker.ts`:

- **Pagination & Classification:** Fetches page 1 of `/currentMatches` and `/matches` (plus page 2 `offset=25` when page 1 is full so major Test matches are not pushed out by domestic games). Deduplicates by `id` and normalized fixture key. Classifies matches as `live`, `upcoming`, or `recent` using both booleans and status keywords (`stumps`, `lunch`, `tea`, `day X`, `innings break`, `need X`, `won by`, etc.).
- **5-Day Automatic Scheduler (`schedule.worker.ts`):** Runs on startup and every **6 hours** (≤4 cycles / ≤8 API hits per day) under Redis lock `lock:scheduler:schedule5d`, grouping upcoming matches day-by-day (`byDate`) for the next 5 days.
- **Caching & Resilience:** Fresh Redis keys (`15m` matches, `30m` series, `5m` scorecards, `6h` 5-day schedule) + `24h` stale fallback keys + in-memory fallback ensure upstream failures or quota limits never blank out valid cached data.
- **Real Series & Match Records:** Uses `/v1/series` and `/v1/series_info` (or team-pair matching on cached real fixtures) to display real **Upcoming Schedule**, **Live in Series**, and **Past Results** with zero dummy data.

---

## 9. API & WebSocket Reference

### Auth (`/api/auth`)
| Method | Path | Auth | Request / Response |
| --- | --- | --- | --- |
| `POST` | `/api/auth/signup` | Public | `{ name (min 2), email, password (min 8) }` → `201 { token, user }` (`role: 'fan'`) |
| `POST` | `/api/auth/login` | Public | `{ email, password }` → `200 { token, user }` (`401` on invalid credentials) |
| `GET` | `/api/auth/me` | Bearer JWT | `200 { user }` |

### Matches, Demo Simulator, Predictions, Chat & Ask (`/api/matches`)
| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/matches` | Public | Lists DB matches with `innings` and `overs` |
| `GET` | `/api/matches/:id` | Public | Match details + normalized `recentDeliveries` |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Ascending deliveries with `seq > since` |
| `GET` | `/api/matches/:id/history` | Public | Real persisted `innings_change` / `match_completed` records + upcoming stage |
| `POST` | `/api/matches/:id/ask` | Public | `{ question }` → `{ answer }` grounded in PG match + last 6 balls |
| `POST` | `/api/matches/:id/predictions` | Bearer JWT | `{ innings, over (0-indexed), bucket: "0-5" \| "6-10" \| "11+" }` → `201` (`409` if started/already predicted) |
| `GET` | `/api/matches/:id/predictions/me` | Bearer JWT | Authenticated user's predictions (`over` and `overNumber` included) |
| `GET` | `/api/matches/:id/leaderboard` | Public | Rankings (`rank, userId, name, totalPoints, correctPredictions, totalPredictions`) |
| `GET` | `/api/matches/:id/chat` | Public | Last 50 approved chat messages |
| `POST` | `/api/matches/:id/chat` | Bearer JWT | `{ text }` → `201` (`429` >5/10s, `422` rejected, `503` moderation unavailable in prod) |
| `POST` | `/api/matches/:id/simulate` | Admin JWT | `{ action: "start" \| "stop" \| "step" \| "status" }` |
| `GET` | `/api/matches/live-feed` | Public | Legacy alias for cached active real matches (`Cache-Control: public, max-age=60`) |

### Real Cricket Feeds (`/api/cricket`)
| Method | Path | Cache Header | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/cricket/live` | `max-age=60` | Live real matches (supports `?refresh=true`) |
| `GET` | `/api/cricket/upcoming` | `max-age=300` | Upcoming real fixtures (supports `?refresh=true`) |
| `GET` | `/api/cricket/recent` | `max-age=300` | Completed real matches (supports `?refresh=true`) |
| `GET` | `/api/cricket/schedule?days=5` | `max-age=300` | Day-grouped upcoming schedule (`days` 1–14, `?refresh=true`, includes `scheduler` status) |
| `GET` | `/api/cricket/series` | `max-age=300` | Current & upcoming real series list |
| `GET` | `/api/cricket/series/:seriesId` | `max-age=300` | Full real series schedule (past + live + upcoming) |
| `GET` | `/api/cricket/:matchId/info` | `max-age=60` | Single match summary from cache |
| `GET` | `/api/cricket/:matchId/scorecard` | `max-age=60` | Full batting & bowling scorecard (cached 5m with summary fallback) |
| `GET` | `/api/cricket/:matchId/records` | `max-age=120` | Real past/live/upcoming records for that match's series or team pair |

### Health & WebSocket
- `GET /api/health` → `200 { status: "ok" }`
- `WS /ws?matchId=<id>&since=<seq>` → emits `ball`, `chat`, `commentary`, `innings_change`, and `match_completed` JSON frames.

---

## 10. AI Features & Production Guardrails

All AI calls live exclusively on the backend in [`backend/src/services/gemini.service.ts`](backend/src/services/gemini.service.ts) using **`gemini-2.5-flash`**:

1. **Chat Moderation (`moderateChatMessage`)**
   - Redis rate limit (`5 msgs / 10s`) runs **before** calling Gemini.
   - Requests strict JSON `{ "allowed": boolean, "reason": string | null }`, stripping markdown code fences before `JSON.parse`.
   - **Production:** Fails closed (`503`) if Gemini is unavailable or unconfigured.
   - **Development:** Falls back to `devFallbackModeration()` (blocks spam links and profanity) so local testing isn't blocked by free-tier quota limits.
2. **Ask the Match (`answerMatchQuestion`)**
   - Reads verified PostgreSQL match state and last 6 balls first, instructing Gemini to answer **only** from those facts.
   - Falls back to a deterministic factual summary if Gemini is unavailable.
3. **Async Demo Commentary (`generateBallCommentaryWithGemini`)**
   - Runs **outside** `prisma.$transaction()` with a `1500ms` abort timeout.
   - Updates `commentaries` row to `COMPLETED` (or `FAILED`) and broadcasts `{ type: 'commentary', seq, text }` over Redis/WS without ever slowing down live scores.

---

## 11. Frontend Guide

Primary production frontend: `frontend/src/App.tsx` (Vite + React + Tailwind CSS v4).

- **Branding & Theme:** Transparent **Krickbazz** logo (`frontend/public/krickbazz-logo.png`, `1024×341`) paired with night-stadium navy (`#050914`, `#0b1222`, `#0a1628`), electric stadium blue (`#0ea5e9` / `#38bdf8`), and fiery gold-amber (`#f59e0b` / `#fbbf24`).
- **Mode Isolation:** Clean top switcher between **Demo Simulator** and **Live / Upcoming / Recent** real match tabs. Real matches are strictly read-only (no `This Over`, `Predict the Over`, or Admin simulator controls).
- **Date-Grouped Schedule List:** Sticky date headers (`SAT, DEC 26 2026`, etc.) with 3-column rows (series + status badge | match title with SVG flags + venue | score or local/GMT time).
- **Crisp Flags & Logos (`frontend/src/lib/teamFlags.ts`):** Uses vector SVG flags (`flagcdn.com`) for 100+ ICC Full & Associate nations (with `Women`/`A`/`U19`/`XI` suffix handling), official `teamInfo[].img` logos for franchise/domestic clubs (`object-contain`), and branded emblems/3-letter codes as fallback.
- **Hold & Delay Banner:** Automatically detects breaks/delays (`stumps`, `lunch`, `tea`, `rain`, `bad light`, `wet outfield`, `innings break`, `suspended`, `postponed`, etc.) and renders an amber **`ON HOLD`** badge plus a prominent reason banner.
- **Clean Fan UX:** Internal debug labels (`WS CONNECTED`, `STALE CACHE`, provider names in the footer) are kept out of the user-facing UI.

---

## 12. Local Development Setup

### Prerequisites
- Node.js 22+ & npm
- Docker Desktop (for PostgreSQL 16 and Redis 7)

### Steps
1. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   Fill in `JWT_SECRET` (min 16 chars), `CRICAPI_KEY`, and optionally `GEMINI_API_KEY`.
2. **Start PostgreSQL and Redis:**
   ```bash
   docker compose up -d
   ```
3. **Install dependencies, migrate & start backend (`localhost:5001`):**
   ```bash
   cd backend
   npm install
   npx prisma generate
   npx prisma migrate dev
   npm run db:seed
   npm run dev
   ```
4. **Install dependencies & start frontend (`localhost:5173`):**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

### Test Logins & Admin Access
- No hardcoded passwords or default admin accounts exist in `seed.ts`.
- **Fan account:** Sign up via the UI **Sign up** modal or `POST /api/auth/signup`.
- **Admin account** (for `Start` / `Stop` / `Step` simulator buttons): Sign up normally, then promote in PostgreSQL:
  ```sql
  UPDATE users SET role = 'admin' WHERE email = 'your-email@example.com';
  ```

---

## 13. Production Deployment (NGINX + Docker)

The production stack in [`docker-compose.prod.yml`](docker-compose.prod.yml) runs `postgres`, `redis` (AOF), `backend` (internal port `5001`), and `nginx` (public `${HTTP_PORT:-80}:80`):

- **NGINX (`nginx/nginx.conf`):** `worker_processes auto`, `worker_rlimit_nofile 65535`, `worker_connections 16384`, `least_conn` upstream, 60s edge cache (`cricket_cache`) on `/api/cricket/*` & `/api/matches/live-feed` with `proxy_cache_use_stale`, WebSocket upgrades on `/ws` (`3600s` timeouts, buffering off), gzip, security headers, `/healthz`, immutable `/assets/` cache, and SPA fallback.
- **Same-origin SPA:** Production builds automatically use `''` for `API_BASE` and `ws(s)://<host>/ws` for `WS_BASE`.
- **Graceful shutdown:** `server.ts` handles `SIGTERM` / `SIGINT`, stopping workers/simulator and disconnecting Prisma cleanly.

### Deploy Commands
```bash
# Validate Compose config
docker compose -f docker-compose.prod.yml config

# Build and start
docker compose -f docker-compose.prod.yml up -d --build

# Scale backend horizontally behind NGINX
docker compose -f docker-compose.prod.yml up -d --build --scale backend=2
```

### Pre-Launch Security Checklist
- [ ] Set a strong random `JWT_SECRET` (≥16 chars) and `POSTGRES_PASSWORD`.
- [ ] Rotate any API key that was ever shared outside `.env`.
- [ ] Confirm `.env` is ignored (`git status`) and never committed.
- [ ] Set `FRONTEND_URL` to your exact HTTPS origin.
- [ ] Verify the live URL in an incognito window.

---

## 14. Testing & Verification

Run from project root:

```bash
# Backend TypeScript build
cd backend && npm run build

# Simulation & Cricket Rules unit tests (7/7 passing)
cd backend && npx tsx --test src/modules/simulation/simulation.test.ts

# Frontend TypeScript check & production build
cd frontend && npm run typecheck && npm run build
```

### Unit Test Coverage (`simulation.test.ts`)
- Six legal deliveries complete an over and rotate strike at end of over
- Wides and no-balls do not increment `legalBalls`; byes do
- Run-outs do not credit the bowler; bowled wickets do
- Innings end on all-out (10 wickets) and successful chase
- `THE_HUNDRED` uses 5-ball sets; `TEST` has unlimited overs and declarations
- Limited-overs results compute wins by runs, wins by wickets, and ties
- Situation-aware generator produces realistic wickets in both powerplay and death overs

---

## 15. Troubleshooting & Known Limitations

See **[ERRORS.md](ERRORS.md)** for the full log of every bug encountered and fixed. Key known limitations:
- **CricketData.org free-tier coverage:** The free tier (100 hits/day) may occasionally omit or delay certain Test matches compared to Cricbuzz. Swap in a paid provider behind `backend/src/modules/cricket/cricket.routes.ts` without touching the frontend.
- **Integration tests:** Rules engine unit tests pass (`7/7`); automated integration tests for WebSocket replay, outbox publishing, prediction settlements, and chat moderation/rate limiting are planned next.
- **Dual frontend note:** Root Next.js `src/app/(frontend)/page.tsx` is a legacy Figma Make export; `frontend/` (Vite) is the canonical production application.

---

## 16. AI Usage Log

| Area | Tool / Model | Purpose & Guardrails |
| --- | --- | --- |
| **Chat Moderation** | Google Gemini 2.5 Flash | Strict JSON classification (`{ allowed, reason }`), fence stripping, Redis 5/10s rate limit first, fail-closed (`503`) in prod, dev fallback locally. |
| **Ask the Match** | Google Gemini 2.5 Flash | Grounded strictly in verified PostgreSQL match state + last 6 balls; deterministic fallback when unavailable. |
| **Demo Commentary** | Google Gemini 2.5 Flash | Post-commit async commentary (1.5s timeout) updating `commentaries` and broadcasting over Redis/WS without blocking scoring. |
| **Development** | Figma Make & Antigravity AI | Initial UI export, API/WS wiring, rules engine upgrade, bug fixes, architecture/project docs, and NGINX/Docker deployment setup. Verified with `tsc`, `vite build`, and `node --test`. |
