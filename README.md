# Krickbazz Live

A full-stack, real-time, AI-powered cricket match centre featuring live ball-by-ball updates, read-only real international/domestic match feeds, an automatic 5-day upcoming schedule worker, over predictions, a live leaderboard, moderated fan chat, and grounded AI match Q&A.

> **Protocol Note:** Real-time updates use **native WebSockets (`ws`)** on `/ws?matchId=<id>&since=<seq>` for minimal framing overhead and strict sequence-based reconnection recovery.

## Live Demo

| Service | Host | URL |
| --- | --- | --- |
| **Frontend (SPA)** | Vercel | https://krikbuzz-live-jet-alpha.vercel.app |
| **Backend API** | Render | https://krikbuzz-backend-f06a.onrender.com |
| **Health Check** | Render | https://krikbuzz-backend-f06a.onrender.com/api/health |
| **WebSocket Hub** | Render | `wss://krikbuzz-backend-f06a.onrender.com/ws?matchId=demo&since=0` |

> **Cold-start note:** The backend runs on Render's free tier, so it spins down after ~15 minutes of inactivity. The first request after idle may take ~50 seconds to wake up, after which live ball updates resume automatically.

---

## 1. Project Overview

Krickbazz Live separates two independent match modes behind one unified backend and NGINX edge proxy:

| Mode | Purpose | Data Source | Update Model |
| --- | --- | --- | --- |
| **Demo Simulator (`demo`)** | Always-live demonstration match (`India vs Australia`, T20I) | PostgreSQL + Rules Engine Simulator (`3s` tick, loops continuously) | Transactional Outbox → Redis Pub/Sub → Native WebSocket (`/ws`) |
| **Real Match Mode** | Read-only **Live / Upcoming / Recent** fixtures, scorecards & series records | CricketData.org API (`CRICAPI_KEY`, server-side only) | 6h Auto-Scheduler + Redis cache + NGINX 60s edge cache |

### Core Features
- **Live Match Centre:** Real-time scoreboard, current over tracker, ball-by-ball commentary, innings transitions, and match status badges (`LIVE`, `ON HOLD` with reason banner, `UPCOMING`, `COMPLETED`).
- **Zero-Missed-Ball Reconnection:** Clients track `lastSeq` and reconnect to `/ws?matchId=<id>&since=<lastSeq>`; the server buffers live events while replaying missed deliveries from PostgreSQL.
- **Over Predictions & Leaderboard:** Users predict `0-5`, `6-10`, or `11+` runs per over (locked once the over begins), with idempotent settlement (`10 / 3 / 0` pts) and live rankings.
- **Moderated Fan Chat:** Redis rate limiting (`5 msgs / 10s`) plus Gemini 3.5 Flash-Lite moderation (`429` / `422` / `503`), persisted to PostgreSQL and broadcast over WebSockets.
- **Grounded AI Match Assistant (*Ask the Match*):** Fetches verified PostgreSQL match state and recent deliveries before calling Gemini 3.5 Flash-Lite so answers stay strictly grounded.
- **Async AI Commentary:** Demo match deliveries commit immediately with fallback commentary; Gemini upgrades commentary asynchronously post-commit without blocking live scores.
- **Real Match Feeds & 5-Day Auto-Scheduler:** Date-grouped 3-column schedule lists for **Live**, **Upcoming**, and **Recent** fixtures, full batting/bowling scorecards, real series/fixture records, and an automatic 6-hour background scheduler for the next 5 days.
- **Flags, Official Logos & Emblems:** Crisp vector SVG flags (`flagcdn.com`) for 100+ ICC Full & Associate nations, official API team logos for franchise/domestic clubs, and branded team emblems.
- **Production Deployment:** Containerized PostgreSQL 16, Redis 7, Node.js/Express backend, and NGINX 1.27 edge proxy with load balancing, edge caching, and WebSocket upgrades.

---

## 2. Tech Stack

- **Frontend:** React 18, TypeScript, Vite 6, Tailwind CSS v4
- **Backend:** Node.js 22, Express 4, TypeScript (`NodeNext`), `ws`, Zod, Pino, Helmet, CORS, bcryptjs, JWT
- **Database:** PostgreSQL 16 with Prisma ORM (`backend/prisma/schema.prisma`)
- **Cache, Locks & Pub/Sub:** Redis 7 (`ioredis`)
- **AI:** Google Gemini 3.5 Flash-Lite (server-side REST)
- **External Cricket Data:** CricketData.org API (server-side only)
- **Infrastructure:** Docker, Docker Compose, NGINX 1.27 Alpine

---

## 3. Repository Structure

```text
Krickbuzz/
├── .env.example                               # Environment variable template
├── .gitignore
├── .dockerignore
├── docker-compose.yml                         # Local dev: PostgreSQL 16 & Redis 7
├── docker-compose.prod.yml                    # Production stack: postgres, redis, backend, nginx
├── ARCHITECTURE.md                            # System diagrams, Prisma ERD & engineering trade-offs
├── DOCUMENTATION.md                           # Full extended project reference
├── nginx/
│   └── nginx.conf                             # Load balancing, edge cache, WS upgrade & SPA hosting
├── backend/
│   ├── Dockerfile                             # Multi-stage Node 22 build (non-root `node` user)
│   ├── package.json
│   ├── tsconfig.json
│   ├── prisma/
│   │   ├── schema.prisma                      # 8 PostgreSQL tables + unique/index constraints
│   │   └── seed.ts                            # Seeds the `demo` match (India vs Australia)
│   └── src/
│       ├── server.ts                          # Boots Express, WS hub, workers, demo seed & graceful shutdown
│       ├── app.ts                             # Middleware & routers (/api/health, /auth, /cricket, /matches)
│       ├── config/                            # env.ts (Zod), database.ts (Prisma), redis.ts (ioredis)
│       ├── middleware/auth.middleware.ts      # JWT auth & role guards
│       ├── modules/
│       │   ├── auth/                          # signup, login, me
│       │   ├── matches/                       # matches, balls recovery, history, ask, cricket.engine.ts
│       │   ├── cricket/cricket.routes.ts      # live, upcoming, recent, schedule, series, scorecard, records
│       │   ├── predictions/                   # over prediction locking & idempotent settlement
│       │   ├── leaderboard/                   # match rankings
│       │   ├── chat/                          # Redis 5/10s rate limit, moderation & outbox persistence
│       │   ├── simulator/simulator.service.ts # 3s demo loop, Redis lock, innings transitions, async AI
│       │   └── simulation/                    # formats.config.ts, rules.engine.ts, delivery.generator.ts, tests
│       ├── services/
│       │   ├── cricapi.service.ts             # Paginated CricAPI client, Redis cache, series & 5-day schedule
│       │   └── gemini.service.ts              # Moderation, grounded Q&A & async demo commentary
│       ├── websocket/server.ts                # Native `ws` hub with buffer-replay-flush reconnection
│       └── workers/
│           ├── outbox.worker.ts               # 250ms Outbox → Redis Pub/Sub publisher
│           └── schedule.worker.ts             # 6h Redis-locked 5-day schedule sync worker
└── frontend/
    ├── Dockerfile                             # Builds Vite SPA into nginx:1.27-alpine
    ├── postcss.config.js
    ├── index.html
    ├── public/krickbazz-logo.png              # Transparent brand logo (1024×341)
    └── src/
        ├── index.css                          # Tailwind v4 theme (night-stadium navy, blue, amber-gold)
        ├── lib/api.ts                         # Typed REST client (same-origin in prod, localhost:5001 in dev)
        ├── lib/teamFlags.ts                   # 100+ SVG country flags + franchise/domestic emblems
        └── App.tsx                            # Match Centre, Demo & Real tabs, schedule list, predictions, chat, Q&A
```

---

## 4. System Architecture

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for full Mermaid sequence diagrams, the Prisma ERD, and engineering trade-offs.

```mermaid
flowchart TD
    User["Fan Browser / Mobile Web App"] --> Nginx["NGINX Edge Proxy & Load Balancer"]

    subgraph Edge["NGINX Edge (nginx/nginx.conf)"]
        Nginx -->|"Static /assets/*"| Static["Built React + Vite SPA"]
        Nginx -->|"60s Edge Cache"| CricketCache["cricket_cache (/api/cricket/*)"]
        Nginx -->|"Uncached REST"| ApiProxy["/api/* (least_conn)"]
        Nginx -->|"WS Upgrade"| WsProxy["/ws Proxy"]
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
        Gemini["Google Gemini 3.5 Flash-Lite"]
    end

    Express --> PG
    Express --> Redis
    Express --> CricAPI
    Express --> Gemini
    Redis -->|"PSUBSCRIBE match:*"| WsHub
    WsHub -->|"Replay missed balls"| PG
```

---

## 5. Data Model & Key Constraints

Defined in `backend/prisma/schema.prisma`:

| Table | Purpose | Key Constraints |
| --- | --- | --- |
| `users` | Fan & admin accounts | `UNIQUE(email)`, default role `fan` |
| `matches` | Authoritative match state (`legalBalls`, `totalRuns`, `wickets`, `currentInnings`) | PK `id` |
| `balls` | Append-only delivery log | `UNIQUE(match_id, seq)`, index `(match_id, innings, over_number)` |
| `commentaries` | Per-ball commentary (`PENDING \| COMPLETED \| FAILED`) | `UNIQUE(ball_id)` |
| `predictions` | Fan over predictions (`0-5`, `6-10`, `11+`) | `UNIQUE(user_id, match_id, innings, over_number)` |
| `over_settlements` | Idempotent over settlement records | `UNIQUE(match_id, innings, over_number)` |
| `chat_messages` | Approved fan chat history | index `(match_id, created_at)` |
| `outbox_events` | Transactional outbox (`ball`, `chat`, `innings_change`, `match_completed`) | index `(published_at, created_at)` |

**Cricket Math:** Overs are derived strictly from integer `legal_balls` (`Math.floor(legalBalls / 6) + "." + (legalBalls % 6)`). Wides and no-balls never increment `legal_balls`; byes and leg-byes do.

---

## 6. Cricket Rules & Simulation Engine

- **Configurable Formats (`formats.config.ts`):** `TEST`, `FIRST_CLASS`, `ODI`, `LIST_A`, `T20`, `T20I`, `T10`, and `THE_HUNDRED` (5-ball sets), each defining balls per over, max overs, innings per team, bowler limits, powerplays, free-hit rules, and declarations.
- **Rules Engine (`rules.engine.ts`):** Pure state machine validating legal vs illegal deliveries, free-hit protection, strike rotation, end-of-over bowler changes, dismissal eligibility and bowler wicket attribution, batter/bowler statistics, fall of wickets, and match results (`won by runs`, `won by wickets`, `Match tied`).
- **Delivery Generator (`delivery.generator.ts`):** Seeded, situation-aware generator with normalized outcome weights adjusted by match phase (Powerplay, Middle, Death), chase required run rate, and wickets remaining.
- **Demo Simulator Lifecycle (`simulator.service.ts`):** Auto-starts `demo` on boot (`3000ms` tick), enforces distributed locking via Redis (`lock:simulator:<matchId>`), transitions Innings 1 → Innings 2 with durable target storage (`memory → Redis → PostgreSQL`), and restarts cleanly after Innings 2 completes.

---

## 7. API & WebSocket Reference

### Auth (`/api/auth`)
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/signup` | Public | `{ name, email, password }` → `201 { token, user }` |
| `POST` | `/api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET` | `/api/auth/me` | Bearer JWT | Returns current authenticated user |

### Matches, Predictions, Leaderboard, Chat, Ask & Simulator (`/api/matches`)
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/matches` | Public | Lists matches with `innings`, `overs`, `totalRuns`, `wickets`, `currentRunRate` |
| `GET` | `/api/matches/:id` | Public | Match details with normalized `recentDeliveries` |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Ascending deliveries with `seq > since` |
| `GET` | `/api/matches/:id/history` | Public | Persisted `innings_change` / `match_completed` records & upcoming stage |
| `POST` | `/api/matches/:id/ask` | Public | Grounded Q&A from verified PostgreSQL match state + last 6 balls |
| `POST` | `/api/matches/:id/predictions` | Bearer JWT | `{ innings, over (0-indexed), bucket: "0-5" \| "6-10" \| "11+" }` (`409` if locked/duplicate) |
| `GET` | `/api/matches/:id/predictions/me` | Bearer JWT | Current user's predictions |
| `GET` | `/api/matches/:id/leaderboard` | Public | Match rankings (`rank, userId, name, totalPoints, correctPredictions, totalPredictions`) |
| `GET` | `/api/matches/:id/chat` | Public | Last 50 approved chat messages |
| `POST` | `/api/matches/:id/chat` | Bearer JWT | `{ text }` (`429` >5/10s, `422` rejected, `503` moderation unavailable in prod) |
| `POST` | `/api/matches/:id/simulate` | Admin JWT | `{ action: "start" \| "stop" \| "step" \| "status" }` |
| `GET` | `/api/matches/live-feed` | Public | Cached active real matches (`Cache-Control: public, max-age=60`) |

### Real Cricket Feeds (`/api/cricket`)
| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/cricket/live` | Ongoing real matches (`?refresh=true` supported) |
| `GET` | `/api/cricket/upcoming` | Upcoming scheduled fixtures (`?refresh=true` supported) |
| `GET` | `/api/cricket/recent` | Completed real matches (`?refresh=true` supported) |
| `GET` | `/api/cricket/schedule?days=5` | Day-grouped upcoming schedule (`days` 1–14, `?refresh=true`, includes `scheduler` status) |
| `GET` | `/api/cricket/series` | Current & upcoming series list |
| `GET` | `/api/cricket/series/:seriesId` | Full series schedule (past + live + upcoming) |
| `GET` | `/api/cricket/:matchId/info` | Single match summary from cache |
| `GET` | `/api/cricket/:matchId/scorecard` | Batting & bowling scorecard (cached 5m) |
| `GET` | `/api/cricket/:matchId/records` | Real past/live/upcoming records for the match's series or teams |

### Health & WebSocket
- `GET /api/health` → `200 { status: "ok" }`
- `WS /ws?matchId=<id>&since=<seq>` → emits `ball`, `chat`, `commentary`, `innings_change`, and `match_completed` events with buffer-replay-flush reconnection and `seq` deduplication.

---

## 8. Local Development Setup

### Prerequisites
- Node.js 22+ & npm
- Docker Desktop (for PostgreSQL 16 and Redis 7)

### Steps
1. **Copy environment template:**
   ```bash
   cp .env.example .env
   ```
   Configure `JWT_SECRET` (min 16 chars), `CRICAPI_KEY`, and optionally `GEMINI_API_KEY`.
2. **Start PostgreSQL and Redis:**
   ```bash
   docker compose up -d
   ```
3. **Install, migrate, seed & run backend (`http://localhost:5001`):**
   ```bash
   cd backend
   npm install
   npx prisma generate
   npx prisma migrate dev
   npm run db:seed
   npm run dev
   ```
4. **Install & run frontend (`http://localhost:5173`):**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

### Test Logins & Admin Access
- `backend/prisma/seed.ts` seeds only the `demo` match (`India vs Australia`) — no hardcoded credentials or default admin passwords exist.
- **Fan account:** Create one in the UI **Sign up** modal or via `POST /api/auth/signup` (`name` min 2 chars, `password` min 8 chars).
- **Admin account** (enables simulator `Start` / `Stop` / `Step` controls): Sign up normally, then promote in PostgreSQL:
  ```sql
  UPDATE users SET role = 'admin' WHERE email = 'your-email@example.com';
  ```

---

## 9. Production Deployment (NGINX + Docker Compose)

`docker-compose.prod.yml` orchestrates `postgres`, `redis` (AOF), `backend` (internal port `5001`), and `nginx` (publishes `${HTTP_PORT:-80}:80`):

- **NGINX (`nginx/nginx.conf`):** `least_conn` load balancing, `worker_connections 16384`, 60s edge cache (`cricket_cache`) on `/api/cricket/*` & `/api/matches/live-feed` with stale fallback, WebSocket upgrades on `/ws` (`3600s` timeout, buffering off), gzip, security headers, `/healthz`, immutable `/assets/` cache, and SPA fallback.
- **Same-origin production SPA:** Automatically uses relative `/api/*` and `ws(s)://<host>/ws` when built for production.
- **Graceful shutdown:** Backend handles `SIGTERM` / `SIGINT`, stopping workers/simulator and disconnecting Prisma cleanly.

```bash
# Validate Compose config
docker compose -f docker-compose.prod.yml config

# Build and start
docker compose -f docker-compose.prod.yml up -d --build

# Scale backend replicas behind NGINX
docker compose -f docker-compose.prod.yml up -d --build --scale backend=2
```

---

## 10. Testing & Verification

```bash
# Backend build
cd backend && npm run build

# Cricket rules & simulation unit tests
cd backend && npx tsx --test src/modules/simulation/simulation.test.ts

# Frontend typecheck & production build
cd frontend && npm run typecheck && npm run build
```

---

## 11. Feature Status

| Feature | Status |
| --- | --- |
| Auth (`signup`, `login`, `me`, JWT + bcrypt) | Working |
| Always-live `demo` match (3s tick, innings transition, auto-loop) | Working |
| WebSocket hub (`/ws?matchId&since`) & catch-up replay | Working |
| Over predictions (`0-5`, `6-10`, `11+`) & live leaderboard | Working |
| Fan chat (Redis 5/10s rate limit + moderation) | Working |
| Ask the Match (`POST /api/matches/:id/ask`, grounded Gemini Q&A) | Working |
| Async AI commentary (`demo`) | Working |
| Real Match Mode (`Live`, `Upcoming`, `Recent`, `Scorecard`, `Series Records`) | Working |
| 5-Day automatic schedule worker (`GET /api/cricket/schedule`) | Working |
| Date-grouped 3-column schedule list UI & `ON HOLD` reason banner | Working |
| Vector SVG country flags, official team logos & franchise/domestic emblems | Working |
| Configurable Cricket Rules Engine (`TEST`, `ODI`, `T20`, `T10`, `THE_HUNDRED`, etc.) | Working (`7/7` unit tests) |
| NGINX + Docker Compose production deployment | Working |
| Full integration tests (WS replay, outbox, chat, settlements) | Working |

---

## 12. AI Usage Log

| Area | Model / Tool | Purpose & Guardrails |
| --- | --- | --- |
| **Chat Moderation** | Google Gemini 3.5 Flash-Lite | Strict JSON classification (`{ allowed, reason }`), Redis 5/10s rate limit before AI call, fail-closed (`503`) in production, dev fallback locally. |
| **Ask the Match** | Google Gemini 3.5 Flash-Lite | Queries verified PostgreSQL match state + last 6 deliveries first; strictly forbids inventing stats; deterministic fallback when unavailable. |
| **Demo Commentary** | Google Gemini 3.5 Flash-Lite | Post-commit async commentary (`1.5s` timeout) stored in `commentaries` and broadcast over Redis/WS without blocking scoring. |
| **Development** | Figma Make & Antigravity AI | Initial UI export, API/WS wiring, rules engine, documentation, and NGINX/Docker deployment configuration. |
