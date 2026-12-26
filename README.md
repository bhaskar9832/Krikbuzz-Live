# Krikbuzz Live

Full-stack, real-time cricket match centre with live ball-by-ball updates, over predictions, leaderboard, moderated fan chat, and Gemini-powered AI commentary & match assistant.

> **Protocol Note:** Real-time communication uses **native WebSockets (`ws`)** on `/ws?matchId=<id>&since=<seq>` rather than Socket.IO, keeping framing overhead minimal and strictly satisfying the `/ws` recovery contract.

---

## 1. High-Level Design (HLD)

### System Architecture & Load Balancing

```mermaid
flowchart TB
    Users["Fans & Admins (100k+ Concurrent)"] --> CDN["CDN / Edge (Static Frontend)"]
    Users --> LB["Load Balancer (L7 / WebSocket Upgrade)"]

    subgraph Compute["Stateless API & WebSocket Cluster"]
        API1["API + WS Node 1"]
        API2["API + WS Node 2"]
        APIN["API + WS Node N"]
    end

    LB --> API1
    LB --> API2
    LB --> APIN

    subgraph Workers["Background Workers (Single-Leader / Queue)"]
        SIM["Simulator Worker (Distributed Lock)"]
        OUTBOX["Outbox Publisher"]
        AIW["AI Commentary Worker"]
    end

    subgraph Data["Data & Messaging Layer"]
        PG[("PostgreSQL (Primary + Read Replicas)")]
        REDIS[("Redis Cluster (Pub/Sub, Locks, Rate Limit, Cache)")]
    end

    GEMINI["Google Gemini API"]

    API1 <--> PG
    API2 <--> PG
    APIN <--> PG

    API1 <--> REDIS
    API2 <--> REDIS
    APIN <--> REDIS

    SIM --> PG
    OUTBOX --> PG
    OUTBOX --> REDIS
    REDIS --> API1
    REDIS --> API2
    REDIS --> APIN

    AIW --> PG
    AIW --> GEMINI
    API1 --> GEMINI
```

### Key Architectural Pillars
1. **Horizontal Scaling & Load Balancing:**
   - API & WebSocket nodes are **stateless**. Any node can serve any REST request or WebSocket connection.
   - **Redis Pub/Sub** acts as the central event bus: when a ball is committed, all WebSocket nodes receive it via `match:<id>` channel and fan it out to their local connected clients.
2. **PostgreSQL as Source of Truth:**
   - All authoritative state (scores, ball sequences, predictions, settlements, chat, outbox events) lives in PostgreSQL with ACID transactions and unique constraints.
3. **Zero-Delay Real-Time Pipeline (Transactional Outbox):**
   - The simulator **never** waits for AI commentary.
   - Ball + Match State + Outbox Event are committed in **one** PostgreSQL transaction.
   - The Outbox Publisher pushes committed events to Redis Pub/Sub immediately.
   - AI Commentary runs asynchronously in a separate worker.

---

## 2. Low-Level Design (LLD)

### A. Real-Time Ball Delivery & Race-Condition-Safe Reconnection
```text
Client connects: /ws?matchId=demo&since=20
  1. Server subscribes socket to Redis channel `match:demo` in BUFFERING mode.
  2. Server queries PostgreSQL: SELECT * FROM balls WHERE match_id='demo' AND seq > 20 ORDER BY seq ASC.
  3. Server sends missed balls (21..27) to client.
  4. Server flushes buffered live events with seq > 27 (deduplicating by `seq`).
  5. Server switches socket to LIVE mode.
```
- **Why this works:** No ball is ever missed or duplicated during the window between querying the DB and subscribing to live events.

### B. Core Data Structures & Database Constraints
- **`balls`**: `UNIQUE(match_id, seq)` guarantees monotonic, gap-free sequence numbers.
- **`predictions`**: `UNIQUE(user_id, match_id, innings, over_number)` prevents duplicate predictions per over.
- **`over_settlements`**: `UNIQUE(match_id, innings, over_number)` guarantees **idempotent** settlement (processing an over twice never awards double points).
- **`outbox_events`**: Stores `aggregate_id`, `event_type`, `payload`, `published_at` for reliable at-least-once event publishing.
- **Redis Structures**:
  - `lock:simulator:demo` (String with TTL) → Distributed lease preventing split-brain simulators.
  - `ratelimit:chat:<userId>` (Sliding window / Counter with 10s TTL) → Enforces max 5 messages / 10 seconds.
  - `match:<id>` (Pub/Sub channel) → Real-time fan-out to all WS nodes.

### C. Business Logic & Scoring
- **Cricket Overs:** Calculated strictly from `legal_balls` (`Math.floor(legalBalls / 6) + "." + (legalBalls % 6)`). Wides and no-balls do not increment `legal_balls`.
- **Prediction Buckets:** `0-5`, `6-10`, `11+`.
  - Exact match = **10 pts** | Adjacent bucket = **3 pts** | Otherwise = **0 pts**.
  - Locked automatically on the first delivery of the target over.
- **AI Hallucination Prevention (*Ask the Match*):**
  - Question → Intent classification → Predefined parameterized SQL query → Verified facts passed to Gemini → Concise answer (or *"I don't have enough verified match data to answer that question."*).

---

## 3. Implemented Progress & File Reference (Phases 1–8)

```text
Krickbuzz/
├── .env.example                          # Template for all backend & frontend env vars
├── .gitignore                            # Excludes node_modules, .env, dist, logs
├── docker-compose.yml                    # Spins up PostgreSQL 16 (5432) & Redis 7 (6379)
├── README.md                             # Project HLD, LLD, file map & setup guide
├── backend/
│   ├── package.json                      # Backend scripts (dev, build, typecheck, db:*) & deps
│   ├── tsconfig.json                     # Strict TypeScript config (NodeNext)
│   ├── prisma/
│   │   ├── schema.prisma                 # 8 PostgreSQL tables + unique/index constraints
│   │   └── seed.ts                       # Idempotent upsert for the `demo` match
│   └── src/
│       ├── server.ts                     # Entrypoint: HTTP server + attaches WS server & Outbox worker
│       ├── app.ts                        # Express app: helmet, cors, /api/health, mounts /api/auth
│       ├── config/
│       │   ├── env.ts                    # Zod-validated env loader (fails fast on bad config)
│       │   ├── database.ts               # PrismaClient singleton connected to PostgreSQL
│       │   └── redis.ts                  # ioredis client + Pub/Sub subscriber factory
│       ├── middleware/
│       │   └── auth.middleware.ts        # requireAuth (JWT) & requireRole (fan/admin)
│       ├── services/
│       │   └── gemini.service.ts         # Gemini API client (structured JSON chat moderation)
│       └── modules/
│           ├── auth/
│           │   ├── auth.schema.ts        # Zod validation for signup & login
│           │   ├── auth.service.ts       # bcrypt hashing, role='fan' enforcement, JWT signing
│           │   ├── auth.controller.ts    # HTTP handlers (201/200/400/401/409)
│           │   └── auth.routes.ts        # POST /signup, POST /login, GET /me
│           ├── matches/
│               ├── cricket.engine.ts     # Pure cricket rules (overs, run rate, extras, wickets)
│               ├── matches.service.ts    # Queries matches & balls (since=seq replay)
│               ├── matches.controller.ts # HTTP handlers for /api/matches & /:id/balls
│               └── matches.routes.ts     # GET/POST routes for matches, balls, simulate, predictions, leaderboard, chat
│           ├── simulator/
│               ├── simulator.service.ts  # Redis lock + atomic Ball/Match/Outbox tx + locks/settles predictions
│               └── simulator.controller.ts # Admin-only simulate handler (start/stop/step/status)
│           ├── predictions/
│               ├── predictions.engine.ts # Pure bucket mapping (0-5, 6-10, 11+) & scoring (10/3/0)
│               ├── predictions.service.ts # Create, lock on over start, idempotent settlement
│               └── predictions.controller.ts # POST /predictions & GET /predictions/me
│           ├── leaderboard/
│               ├── leaderboard.service.ts # Aggregates points, correct predictions & rank from Postgres
│               └── leaderboard.controller.ts # GET /leaderboard
│           └── chat/
│               ├── chat.service.ts       # Redis rate limit (5/10s), Gemini moderation, Outbox broadcast
│               └── chat.controller.ts    # GET /chat & POST /chat
│       ├── websocket/
│       │   └── server.ts                 # Native `ws` server (/ws?matchId&since), Redis psubscribe & replay
│       └── workers/
│           └── outbox.worker.ts          # Polls outbox_events (250ms), publishes to Redis, marks publishedAt
│   └── tests/
│       ├── cricket.engine.test.ts        # Vitest unit tests (5/5 passing)
│       └── predictions.engine.test.ts    # Vitest unit tests (2/2 passing)
└── frontend/
    ├── index.html                        # Root HTML shell (dark theme)
    ├── package.json                      # React 18, Vite, Tailwind v4, TanStack Query, Router
    ├── tsconfig.json                     # Strict TypeScript config (bundler)
    ├── vite.config.ts                    # Vite + React + Tailwind v4 plugin config
    └── src/
        ├── main.tsx                      # Mounts React + QueryClientProvider + BrowserRouter
        ├── index.css                     # Tailwind CSS v4 import
        └── App.tsx                       # Initial Phase 1 UI shell
```

### Phase 1 — Project Foundation
- `docker-compose.yml`: Runs PostgreSQL 16 (`5432`) and Redis 7 (`6379`) with persistent volumes and healthchecks.
- `.env.example` & `.env`: Stores `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `FRONTEND_URL`, and Vite env vars.
- `backend/src/config/env.ts`: Validates environment variables at startup using `zod` so the server fails fast on missing config.
- `backend/src/app.ts`: Configures Express with `helmet`, `cors`, JSON body limit, `GET /api/health`, and mounts feature routers (`/api/auth`).
- `backend/src/server.ts`: Boots the HTTP server with `pino` structured logging.
- `frontend/src/main.tsx` & `frontend/src/App.tsx`: Vite + React 18 + TypeScript + Tailwind CSS v4 + TanStack Query + React Router entry.

### Phase 2 — Database (PostgreSQL + Prisma)
- `backend/prisma/schema.prisma`: Defines all 8 core tables (`users`, `matches`, `balls`, `predictions`, `over_settlements`, `chat_messages`, `commentaries`, `outbox_events`) with uniqueness constraints (`(match_id, seq)`, `(user_id, match_id, innings, over_number)`, `(match_id, innings, over_number)`).
- `backend/src/config/database.ts`: Exports the `PrismaClient` singleton used by all backend services.
- `backend/prisma/seed.ts`: Idempotently seeds the `demo` match (`India` vs `Australia`).

### Phase 3 — Authentication
- `backend/src/modules/auth/auth.schema.ts`: Zod schemas for `signup` and `login` (normalizes email, enforces password length).
- `backend/src/modules/auth/auth.service.ts`: Hashes passwords with `bcryptjs` (12 rounds), forces `role: 'fan'` on public signup, and signs 7-day JWTs.
- `backend/src/modules/auth/auth.controller.ts` & `auth.routes.ts`: Exposes `POST /api/auth/signup`, `POST /api/auth/login`, and `GET /api/auth/me`.
- `backend/src/middleware/auth.middleware.ts`: `requireAuth` (verifies Bearer JWT) and `requireRole(...roles)` (enforces `fan` / `admin` permissions).

**How they connect (Phases 1–8):**

```text
HTTP Request ──► server.ts ──► app.ts (helmet, cors, /api/health)
                    │            ├──► /api/auth    ──► auth.routes ──► auth.controller ──► auth.service ──► database.ts ──► PostgreSQL
                    │            └──► /api/matches ──► matches.routes
                    │                                   ├── GET /, /:id, /:id/balls ──► matches.controller ──► matches.service ──► cricket.engine.ts + database.ts
                    │                                   ├── POST /:id/simulate (admin) ──► simulator.controller ──► simulator.service (lock + tx + lock/settle predictions)
                    │                                   ├── POST/GET /:id/predictions ──► predictions.controller ──► predictions.service ──► predictions.engine.ts + database.ts
                    │                                   ├── GET /:id/leaderboard ──► leaderboard.controller ──► leaderboard.service ──► database.ts
                    │                                   └── GET/POST /:id/chat ──► chat.controller ──► chat.service (Redis 5/10s limit + gemini.service.ts + Outbox tx)
                    │
                    ├──► outbox.worker.ts (250ms poll) ──► PostgreSQL (outbox_events) ──► Redis Pub/Sub (match:<id>)
                    └──► websocket/server.ts (/ws?matchId&since) ──► PostgreSQL (missed-ball replay) + Redis psubscribe ──► Connected Clients
```

---

## 4. Local Development

1. Copy environment variables:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL and Redis:
   ```bash
   docker compose up -d
   ```
3. Install dependencies & run backend:
   ```bash
   cd backend && npm install && npm run dev
   ```
4. Install dependencies & run frontend:
   ```bash
   cd frontend && npm install && npm run dev
   ```

---

## 5.Frontend Integration (`src/`)

The Next.js frontend in `src/app/(frontend)/page.tsx` is wired to the backend via `src/lib/api.ts`:

- **Environment & Base URLs**: Uses `NEXT_PUBLIC_API_URL` / `VITE_API_URL` (default `http://localhost:5001`) and `NEXT_PUBLIC_WS_URL` / `VITE_WS_URL` (default `ws://localhost:5001/ws`).
- **Authentication**: Sign in / Sign up modal (`POST /api/auth/login`, `POST /api/auth/signup`), session hydration (`GET /api/auth/me`), and `Authorization: Bearer <token>` stored in `localStorage`.
- **Matches, Ball Recovery & WebSocket**: Loads match state (`GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=<seq>`), connects to `/ws?matchId=<id>&since=<lastSeq>`, deduplicates `seq <= lastSeq`, and auto-reconnects on disconnect.
- **Predictions & Leaderboard**: Submits over-bucket predictions (`0-5`, `6-10`, `11+`) via `POST /api/matches/:id/predictions`, loads user picks (`GET /api/matches/:id/predictions/me`), handles `409` conflicts, and displays live rankings (`GET /api/matches/:id/leaderboard`).
- **Fan Chat**: Loads history (`GET /api/matches/:id/chat`), sends messages (`POST /api/matches/:id/chat`) with `429`/`422`/`503` handling, and appends live `chat` WebSocket events.
- **Admin Simulator Controls**: Displays **Start**, **Stop**, and **Step** controls (`POST /api/matches/:id/simulate`) when `user.role === 'admin'`.

---

## 6. Recent Updates & Fixes

- **Vite Frontend (`frontend/`)**: Ported the full Figma Make UI (`frontend/src/App.tsx`), Tailwind v4 theme (`frontend/src/index.css`), and REST/WebSocket client (`frontend/src/lib/api.ts`) so both `http://localhost:5173` (Vite) and `http://localhost:3000` (Next.js) run independently. Added `frontend/postcss.config.js` to isolate Vite from the root PostCSS config.
- **WebSocket StrictMode Fix**: Updated `useEffect` cleanup in `frontend/src/App.tsx` and `src/app/(frontend)/page.tsx` to wait for `onopen` before closing a `CONNECTING` socket, preventing React 18 StrictMode handshake warnings.
- **CricAPI Live Feed (`backend/src/services/cricapi.service.ts`)**: Added `fetchCurrentMatches()`, `fetchMatchInfo()`, and Redis caching (`cricapi:currentMatches`, 15-minute / `900s` TTL) exposed via `GET /api/matches/live-feed` with `Cache-Control: public, max-age=60` to stay within the 100-hit/day free quota.
- **Chat Moderation Dev Fallback (`backend/src/services/gemini.service.ts`)**: Updated to `gemini-2.5-flash`, added markdown-fence stripping for JSON responses, and added a `development`-only fallback (`devFallbackModeration`) when Gemini is unconfigured or hits quota, while keeping fail-closed behavior in `production`.

---

## 7. System Architecture

Krickbazz runs **two strictly separated match pipelines** behind one unified backend and NGINX edge:

1. **Demo Simulator Mode** — always-live 3-second ball-by-ball simulation powered by PostgreSQL + Transactional Outbox + Redis Pub/Sub + WebSockets + async Gemini commentary.
2. **Real Match Mode** — read-only **Live / Upcoming / Recent** fixtures and scorecards fetched from CricketData.org (`CRICAPI_KEY`), protected by multi-layer caching (NGINX 60s edge cache → Redis 15-min fresh cache → Redis 24h stale fallback).

### High-Level Architecture

```mermaid
flowchart TD
    User["Fan Browser / Mobile Web App"] -->|"HTTP / WebSocket"| Nginx["NGINX Edge Proxy & Load Balancer"]

    subgraph Edge["NGINX Edge Layer (nginx/nginx.conf)"]
        Nginx -->|"Static SPA /assets/*"| Static["Built React + Vite SPA"]
        Nginx -->|"Edge Cache (60s) + Use Stale"| CricketCache["cricket_cache (/api/cricket/*)"]
        Nginx -->|"Uncached REST"| ApiProxy["/api/* Proxy (least_conn)"]
        Nginx -->|"WS Upgrade (1h timeout)"| WsProxy["/ws Proxy"]
    end

    CricketCache --> Express["Node.js + Express Backend (backend/src/app.ts)"]
    ApiProxy --> Express
    WsProxy --> WsHub["WebSocket Hub (/ws?matchId&since)"]

    subgraph Core["Backend Services & Workers"]
        Express --> AuthMod["Auth Module (JWT + bcrypt)"]
        Express --> MatchesMod["Matches & Ask Module"]
        Express --> PredMod["Predictions & Leaderboard"]
        Express --> ChatMod["Fan Chat (Rate Limit + Moderation)"]
        Express --> CricketMod["Cricket Real-Feed Router (/api/cricket/*)"]
        Sim["Demo Simulator Worker (3s tick)"] --> Rules["Rules Engine & Formats Config"]
        OutboxWorker["Outbox Worker (250ms poll)"]
    end

    subgraph Data["Persistence & Messaging"]
        PG[("PostgreSQL (Prisma ORM)")]
        Redis[("Redis (Cache, Locks, Rate Limits, Pub/Sub)")]
    end

    subgraph External["External APIs (Server-Side Only)"]
        CricAPI["CricketData.org API (/currentMatches, /matches, /match_scorecard)"]
        Gemini["Google Gemini 2.5 Flash"]
    end

    AuthMod --> PG
    MatchesMod --> PG
    MatchesMod -->|"Grounded facts only"| Gemini
    PredMod --> PG
    ChatMod -->|"INCR/EXPIRE 5/10s"| Redis
    ChatMod -->|"Fail-closed (prod) / fallback (dev)"| Gemini
    ChatMod --> PG

    Sim -->|"Atomic Tx: Ball + Match + Commentary + Outbox"| PG
    Sim -->|"Distributed lock + target cache"| Redis
    Sim -.->|"Async post-commit commentary"| Gemini
    OutboxWorker -->|"Poll unpublished OutboxEvent"| PG
    OutboxWorker -->|"PUBLISH match:<id>"| Redis
    Redis -->|"PSUBSCRIBE match:*"| WsHub
    WsHub -->|"Replay missed balls (seq > since)"| PG

    CricketMod -->|"Check fresh/stale cache"| Redis
    CricketMod -->|"On cache miss / ?refresh=true"| CricAPI
```

### Demo Simulator Pipeline (Sub-Second + Non-Blocking AI)

```mermaid
sequenceDiagram
    participant Sim as Simulator (3s tick)
    participant Redis as Redis
    participant PG as PostgreSQL
    participant OW as Outbox Worker (250ms)
    participant WS as WebSocket Hub
    participant UI as Browser Client
    participant AI as Gemini 2.5 Flash

    Sim->>Redis: SET lock:simulator:demo PX 2500 NX
    Sim->>PG: Read match state + last seq
    Sim->>Sim: generateSituationAwareDelivery() + applyDeliveryToMatchState()
    Note over Sim,PG: Single Atomic Transaction (zero LLM wait)
    Sim->>PG: INSERT Ball + Commentary(PENDING) + OutboxEvent + UPDATE Match
    PG-->>Sim: Committed (ball.seq)
    Sim->>PG: Lock/Settle Over Predictions (if over complete)
    Sim-->>AI: Async fire-and-forget commentary (1.5s timeout)

    OW->>PG: SELECT OutboxEvent WHERE published_at IS NULL
    OW->>Redis: PUBLISH match:demo (ball / innings_change / match_completed)
    OW->>PG: UPDATE OutboxEvent SET published_at = NOW()
    Redis-->>WS: pmessage match:demo
    WS-->>UI: Push event (deduped by seq)

    AI-->>Sim: Enhanced commentary line
    Sim->>PG: UPDATE Commentary SET status = COMPLETED, text = ...
    Sim->>Redis: PUBLISH match:demo ({ type: "commentary", seq, text })
    Redis-->>WS: pmessage match:demo
    WS-->>UI: Patch ball commentary in place
```

- **Non-blocking AI**: Fallback commentary commits immediately inside `prisma.$transaction()`, and Gemini upgrades it asynchronously post-commit.
- **Innings transitions & durable target**: When `wickets >= 10`, `legalBalls >= 120`, or `totalRuns >= target`, the simulator swaps teams, persists `target = firstInningsRuns + 1` in both Redis and PostgreSQL (`innings_change` outbox event), and emits `match_completed` after Innings 2. On restart or scaled replicas, `getTargetFromStore()` recovers the target from memory → Redis → PostgreSQL. The `demo` match automatically loops back to Innings 1 on the next tick.
- **Realistic probabilities**: Normalized phase weights ensure wickets fall realistically in Powerplay, Middle, and Death overs.

### Zero-Missed-Ball WebSocket Reconnection

```mermaid
sequenceDiagram
    participant UI as Browser (lastSeqRef = 42)
    participant WS as WebSocket Hub
    participant PG as PostgreSQL
    participant Redis as Redis Pub/Sub

    UI->>WS: Connect /ws?matchId=demo&since=42
    Note over WS: Set client.mode = "buffering"
    par Concurrent Live Events
        Redis-->>WS: Ball seq=46 arrives
        WS->>WS: Append to client.buffer
    and Catch-up Query
        WS->>PG: SELECT max(seq) -> highWaterMark = 45
        WS->>PG: SELECT balls WHERE seq > 42 AND seq <= 45 (include commentary)
        PG-->>WS: Balls 43, 44, 45
        WS-->>UI: Send 43, 44, 45 (in order)
    end
    WS->>WS: Flush buffer items with seq > 45 (send 46)
    Note over WS: Set client.mode = "live"
    UI->>UI: Ignore any seq <= lastSeqRef
```

### Real Match Mode Pipeline (Live / Upcoming / Recent)

```mermaid
flowchart LR
    UI["Frontend Tabs: Live | Upcoming | Recent"] -->|"GET /api/cricket/<category>"| Nginx["NGINX (60s Edge Cache)"]
    Nginx -->|"Cache MISS"| Route["cricket.routes.ts"]
    Route --> Svc["cricapi.service.ts"]
    Svc -->|"1. Check Fresh (15m TTL)"| R1["Redis: cricapi:allMatches:v2"]
    R1 -->|"MISS or ?refresh=true"| API["CricketData.org API"]
    API -->|"currentMatches?offset=0 (+25 if full) + matches?offset=0"| Norm["dedupeMatches() + classifyMatch()"]
    Norm -->|"Write Fresh + 24h Stale"| R2["Redis Fresh + Stale Keys"]
    API -.->|"On Error / Quota Exhausted"| Fallback["Return 24h Stale Cache (stale: true)"]
```

- **Pagination**: Fetches page 2 (`offset=25`) of `/currentMatches` when page 1 is full (25 items) so major Test matches aren't pushed off by domestic fixtures.
- **Classification**: Checks live status keywords (`stumps`, `lunch`, `tea`, `day X`, `innings break`, `need X`, etc.) and non-empty `score[]` arrays, prioritizing Test → ODI → T20.
- **On-demand refresh**: UI **Refresh** button hits `/api/cricket/live?refresh=true` (`Cache-Control: no-store`).

### Key Files Map

| Layer | File | Responsibility |
| --- | --- | --- |
| **Edge Proxy** | `nginx/nginx.conf` | Load balancing (`least_conn`), edge cache (`cricket_cache`), WS upgrade, SPA hosting |
| **Containers** | `docker-compose.prod.yml`, `backend/Dockerfile`, `frontend/Dockerfile` | Production stack (`postgres`, `redis`, `backend`, `nginx`) |
| **API Entry** | `backend/src/server.ts`, `backend/src/app.ts` | Boots Express, WS hub, outbox worker, and `demo` simulator |
| **Real Cricket** | `backend/src/services/cricapi.service.ts`, `backend/src/modules/cricket/cricket.routes.ts` | Paginated CricAPI fetch, classification, Redis fresh+stale caching, `/api/cricket/*` |
| **Demo Simulator** | `backend/src/modules/simulator/simulator.service.ts` | 3s loop, Redis lock, atomic ball+outbox tx, durable target, async commentary |
| **Cricket Rules** | `backend/src/modules/simulation/{formats.config,rules.engine,delivery.generator}.ts` | Multi-format limits, pure rules engine, normalized situation-aware probabilities |
| **Real-Time** | `backend/src/workers/outbox.worker.ts`, `backend/src/websocket/server.ts` | Outbox→Redis publisher and race-condition-safe WS replay + broadcast |
| **AI Service** | `backend/src/services/gemini.service.ts` | Chat moderation, grounded Ask the Match Q&A, async demo commentary |
| **Frontend** | `frontend/src/App.tsx`, `frontend/src/lib/api.ts` | Dark green Match Centre, Demo vs Real tabs, Refresh button, flags, WS deduplication |

### Production Deployment (NGINX + Docker Compose)

Ensure `.env` sets `JWT_SECRET` (min 16 chars), `POSTGRES_PASSWORD`, `CRICAPI_KEY`, and optionally `GEMINI_API_KEY`:

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

To scale backend replicas behind NGINX:

```bash
docker compose -f docker-compose.prod.yml up -d --build --scale backend=2
```

---

## 8. Latest Additions & Reliability Fixes

- **Series & Match Records (Zero Dummy Data)**:
  - **Real Match Mode**: Added `GET /api/cricket/series`, `GET /api/cricket/series/:seriesId`, and `GET /api/cricket/:matchId/records` in `backend/src/modules/cricket/cricket.routes.ts` and `backend/src/services/cricapi.service.ts` to show real **Upcoming Schedule**, **Live in Series**, and **Past Results** directly from CricketData.org.
  - **Demo Simulator Mode**: Added `GET /api/matches/:id/history` in `backend/src/modules/matches/matches.routes.ts` returning real persisted PostgreSQL `innings_change` / `match_completed` events and the upcoming match stage, rendered in the **Records** tab.
- **Flags, Official Team Logos & Emblems**:
  - Added `frontend/src/lib/teamFlags.ts` covering 100+ ICC Full & Associate nations (`TEAM_FLAGS` + `Women`/`A`/`U19`/`XI` suffix handling) plus `TEAM_EMBLEMS` for IPL/WPL, BBL, PSL, CPL, SA20, MLC, The Hundred, Indian domestic states, English counties, and Australian states.
  - Passed through `teamInfo[].img` from CricketData.org so `TeamBadge` renders official team logos first, falling back to `Country Flag → Franchise/Domestic Emblem → 3-letter Code`.
- **Critical Contract & Concurrency Fixes**:
  - Moved `generateBallCommentaryWithGemini()` outside `prisma.$transaction()` in `backend/src/modules/simulator/simulator.service.ts` (commits fallback commentary immediately to `Commentary`, upgrades asynchronously post-commit, and broadcasts `{ type: 'commentary', seq, text }`).
  - Added durable target recovery (`memory → Redis → PostgreSQL innings_change`) so restarts and scaled replicas never lose the Innings 2 chase target.
  - Separated `innings_change` and `match_completed` outbox events so Innings 1's final ball stays tied to Innings 1.
  - Normalized `GET /api/matches/:id` and `GET /api/matches/:id/balls` via `serializeBall()` and enriched WebSocket replay (`battingTeam`, `bowlingTeam`, `isWide`, `extraType`, `commentary`).
  - Aligned 0-indexed prediction `over` / `overNumber` handling and uppercase `COMPLETED` status checks in `frontend/src/App.tsx`.
- **Simulation Probability & UI Polish**:
  - Normalized outcome weights in `backend/src/modules/simulation/delivery.generator.ts` so wickets fall realistically across Powerplay, Middle, and Death overs (`7/7` tests passing in `simulation.test.ts`).
  - Fixed overlapping negative letter-spacing, tight Live Feed/Leaderboard columns, and dark-mode contrast on buttons/badges in `frontend/src/App.tsx`.

---

## 9. Branding, Match Status & 5-Day Auto-Scheduler

- **Krickbazz Branding & Palette** (`frontend/public/krickbazz-logo.png`, `frontend/src/index.css`, `frontend/src/App.tsx`):
  - Replaced the header wordmark with the transparent **Krickbazz** logo (`1024 × 341`, rendered at `h-14 w-[188px]` mobile / `h-[62px] w-[220px]` desktop).
  - Matched the entire UI to the logo: night-stadium navy surfaces (`#050914`, `#0b1222`, `#0a1628`, `#1e2d4a`) with fiery gold-amber (`#f59e0b` / `#fbbf24`) and electric stadium blue (`#0ea5e9` / `#38bdf8`) accents.
- **Match Hold & Result Status Handling** (`frontend/src/App.tsx`):
  - Added `isMatchOnHold()` and `getRealMatchBadge()` so delayed/interrupted matches (`stumps`, `lunch`, `tea`, `rain`, `bad light`, `wet outfield`, `innings break`, `suspended`, `postponed`, etc.) display an amber **`ON HOLD`** badge and a prominent banner showing the exact hold reason.
  - Detects result text (`won by`, `match drawn`, `match tied`, `no result`, `abandoned`) so completed matches never display `LIVE`, even from stale cache.
  - Upcoming pills with `Tbc vs Tbc` fall back to the full fixture name (`m.name`).
- **Prediction Lock Fix for Looping Demo** (`backend/src/modules/predictions/predictions.service.ts`, `frontend/src/App.tsx`):
  - Fixed `409 Conflict` caused by historical `demo` loop balls by checking live `match.currentInnings` + `match.legalBalls` (and only balls created after the latest `demo` reset on over boundaries), and surfaced exact server `409` messages in the UI.
- **5-Day Automatic Schedule System**:
  - **Worker**: `backend/src/workers/schedule.worker.ts` (started in `backend/src/server.ts`) auto-fetches upcoming matches for the next **5 days** on startup and every **6 hours** (≤4 cycles / ≤8 API hits per day), guarded by a Redis lock (`lock:scheduler:schedule5d`) for multi-replica safety.
  - **Cache**: `refreshUpcomingScheduleCache()` / `getCachedUpcomingSchedule()` in `backend/src/services/cricapi.service.ts` groups fixtures day-by-day (`byDate`) with a 6-hour Redis cache (`cricapi:schedule:next5days:v1`) and 24-hour stale fallback.
  - **API & UI**: Added `GET /api/cricket/schedule?days=5` (`?refresh=true` supported) in `backend/src/modules/cricket/cricket.routes.ts` and rendered the day-grouped **Next 5 Days Schedule** card inside the **Upcoming** tab.
- **Errors & Troubleshooting Log**: Documented all resolved bugs, root causes, fixes, and known limitations in [ERRORS.md](ERRORS.md).
