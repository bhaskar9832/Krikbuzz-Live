# Krickbazz Live — Architecture

Detailed system architecture, data model, real-time reliability guarantees, and engineering trade-offs for **Krickbazz Live**.

---

## 1. System Architecture Diagram

```mermaid
flowchart TD
    User["Fan Browser / Mobile Web App"] -->|"HTTP / WebSocket"| Nginx["NGINX Edge Proxy & Load Balancer"]

    subgraph Edge["NGINX Edge Layer (nginx/nginx.conf)"]
        Nginx -->|"Static SPA /assets/*"| Static["Built React + Vite SPA"]
        Nginx -->|"Edge Cache (60s) + Use Stale"| CricketCache["cricket_cache (/api/cricket/*)"]
        Nginx -->|"Uncached REST"| ApiProxy["/api/* Proxy (least_conn)"]
        Nginx -->|"WS Upgrade (1h timeout)"| WsProxy["/ws Proxy"]
    end

    CricketCache --> Express["Node.js + Express Backend"]
    ApiProxy --> Express
    WsProxy --> WsHub["WebSocket Hub (/ws?matchId&since)"]

    subgraph Core["Backend Modules & Background Workers"]
        Express --> AuthMod["Auth (JWT + bcrypt)"]
        Express --> MatchesMod["Matches & Grounded Ask"]
        Express --> PredMod["Predictions & Leaderboard"]
        Express --> ChatMod["Fan Chat (Rate Limit + Moderation)"]
        Express --> CricketMod["Real Cricket Feed (/api/cricket/*)"]
        Sim["Demo Simulator (3s tick)"] --> Rules["Rules Engine & Formats Config"]
        OutboxWorker["Outbox Worker (250ms poll)"]
        SchedWorker["5-Day Schedule Worker (6h tick)"]
    end

    subgraph Data["Persistence & Messaging"]
        PG[("PostgreSQL (Prisma ORM)")]
        Redis[("Redis (Cache, Locks, Rate Limits, Pub/Sub)")]
    end

    subgraph External["External APIs (Server-Side Only)"]
        CricAPI["CricketData.org API"]
        Gemini["Google Gemini 2.5 Flash"]
    end

    AuthMod --> PG
    MatchesMod --> PG
    MatchesMod -->|"Verified match facts only"| Gemini
    PredMod --> PG
    ChatMod -->|"INCR/EXPIRE 5 per 10s"| Redis
    ChatMod -->|"Fail-closed (prod) / fallback (dev)"| Gemini
    ChatMod --> PG

    Sim -->|"Atomic Tx: Ball + Match + Commentary + Outbox"| PG
    Sim -->|"Lock + target cache"| Redis
    Sim -.->|"Async post-commit commentary"| Gemini
    OutboxWorker -->|"Poll unpublished OutboxEvent"| PG
    OutboxWorker -->|"PUBLISH match:<id>"| Redis
    Redis -->|"PSUBSCRIBE match:*"| WsHub
    WsHub -->|"Replay missed balls (seq > since)"| PG

    SchedWorker -->|"Distributed lock + 6h sync"| Redis
    SchedWorker --> CricAPI
    CricketMod -->|"Fresh (15m/6h) + 24h stale cache"| Redis
    CricketMod -->|"On miss / ?refresh=true"| CricAPI
```

---

## 2. Data Model (PostgreSQL / Prisma ERD)

Source of truth: [`backend/prisma/schema.prisma`](backend/prisma/schema.prisma).

```mermaid
erDiagram
    User ||--o{ Prediction : submits
    User ||--o{ ChatMessage : posts
    Match ||--o{ Ball : records
    Match ||--o{ Prediction : accepts
    Match ||--o{ OverSettlement : settles
    Match ||--o{ ChatMessage : hosts
    Ball ||--o| Commentary : describes

    User {
        string id PK
        string name
        string email UK
        string passwordHash
        enum role "fan | admin"
        datetime createdAt
        datetime updatedAt
    }

    Match {
        string id PK "e.g. demo"
        string teamA
        string teamB
        enum status "UPCOMING | LIVE | INNINGS_BREAK | COMPLETED"
        int currentInnings
        string battingTeam
        string bowlingTeam
        int totalRuns
        int wickets
        int legalBalls "integer count; overs derived"
        int currentOver
        float currentRunRate
        datetime createdAt
        datetime updatedAt
    }

    Ball {
        string id PK
        string matchId FK
        int seq "UNIQUE(matchId, seq)"
        int innings
        int overNumber "0-indexed"
        int ballInOver
        string batterId
        string bowlerId
        int batsmanRuns
        int extras
        string extraType "wide | no-ball | bye | leg-bye"
        int totalRuns
        boolean isLegal
        boolean isWicket
        string dismissalType
        datetime createdAt
    }

    Commentary {
        string id PK
        string ballId FK "UNIQUE"
        string text
        enum status "PENDING | COMPLETED | FAILED"
        datetime createdAt
        datetime updatedAt
    }

    Prediction {
        string id PK
        string userId FK
        string matchId FK
        int innings
        int overNumber "0-indexed; UNIQUE(userId, matchId, innings, overNumber)"
        enum bucket "BUCKET_0_5 | BUCKET_6_10 | BUCKET_11_PLUS"
        enum status "OPEN | LOCKED | SETTLED"
        int pointsAwarded "10 exact | 3 adjacent | 0 miss"
        datetime createdAt
        datetime updatedAt
    }

    OverSettlement {
        string id PK
        string matchId FK
        int innings
        int overNumber "UNIQUE(matchId, innings, overNumber)"
        int totalRuns
        enum actualBucket
        datetime settledAt
    }

    ChatMessage {
        string id PK
        string matchId FK
        string userId FK
        string text
        enum moderationStatus "APPROVED | REJECTED"
        datetime createdAt
    }

    OutboxEvent {
        string id PK
        string aggregateId "matchId"
        string eventType "ball | chat | innings_change | match_completed"
        json payload
        datetime createdAt
        datetime publishedAt "nullable until published"
    }
```

### Key Database Constraints & Invariants
- **`Ball`: `UNIQUE(matchId, seq)`** — guarantees strictly increasing, duplicate-free sequence numbers per match.
- **`Prediction`: `UNIQUE(userId, matchId, innings, overNumber)`** — guarantees one prediction per user per over.
- **`OverSettlement`: `UNIQUE(matchId, innings, overNumber)`** — guarantees idempotent settlement so points (`10 / 3 / 0`) can never be double-awarded.
- **`Match.legalBalls` stored as integer** — overs (`Math.floor(legalBalls / 6).legalBalls % 6`) and `CRR` (`totalRuns * 6 / legalBalls`) are always derived from legal deliveries, never floating-point decimal arithmetic.

---

## 3. Core Real-Time Flows

### 3.1 Demo Simulator + Non-Blocking AI Commentary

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
    Sim->>PG: Read match state + last seq + target
    Sim->>Sim: generateSituationAwareDelivery() + applyDeliveryToMatchState()
    Note over Sim,PG: Single atomic tx (zero LLM wait)
    Sim->>PG: INSERT Ball + Commentary(PENDING) + OutboxEvent + UPDATE Match
    PG-->>Sim: Committed
    Sim->>PG: Lock/Settle predictions (if 6th legal ball)
    Sim-->>AI: Async fire-and-forget commentary (1.5s timeout)

    OW->>PG: SELECT OutboxEvent WHERE published_at IS NULL
    OW->>Redis: PUBLISH match:demo
    OW->>PG: UPDATE OutboxEvent SET published_at = NOW()
    Redis-->>WS: pmessage match:demo
    WS-->>UI: Broadcast event (deduped by seq)

    AI-->>Sim: Enhanced TV commentary line
    Sim->>PG: UPDATE Commentary SET status = COMPLETED, text = ...
    Sim->>Redis: PUBLISH match:demo ({ type: "commentary", seq, text })
    Redis-->>WS: pmessage match:demo
    WS-->>UI: Patch ball commentary in place
```

### 3.2 Zero-Missed-Ball WebSocket Reconnection

```mermaid
sequenceDiagram
    participant UI as Browser (lastSeqRef = 42)
    participant WS as WebSocket Hub
    participant PG as PostgreSQL
    participant Redis as Redis Pub/Sub

    UI->>WS: Connect /ws?matchId=demo&since=42
    Note over WS: client.mode = "buffering"
    par Concurrent Live Events
        Redis-->>WS: Ball seq=46 arrives
        WS->>WS: Append to client.buffer
    and Catch-up Query
        WS->>PG: SELECT max(seq) -> highWaterMark = 45
        WS->>PG: SELECT balls WHERE seq > 42 AND seq <= 45 (include commentary)
        PG-->>WS: Balls 43, 44, 45
        WS-->>UI: Send 43, 44, 45 in order
    end
    WS->>WS: Flush buffered items with seq > 45 (send 46)
    Note over WS: client.mode = "live"
    UI->>UI: Drop any seq <= lastSeqRef
```

### 3.3 Real Match Mode & 5-Day Auto-Scheduler

```mermaid
flowchart LR
    Worker["schedule.worker.ts (6h tick, Redis lock)"] --> CricAPI["CricketData.org (/matches, /currentMatches)"]
    UI["Frontend: Live | Upcoming | Recent"] -->|"GET /api/cricket/*"| Nginx["NGINX (60s Edge Cache)"]
    Nginx -->|"MISS"| Svc["cricapi.service.ts"]
    Svc -->|"Fresh (15m / 6h) or 24h Stale"| Redis[("Redis")]
    Svc -->|"MISS / ?refresh=true"| CricAPI
```

---

## 4. Engineering Trade-Offs

| Decision | Chosen Approach | Alternative Considered | Why Chosen / Trade-Off |
| --- | --- | --- | --- |
| **WebSocket Protocol** | Native `ws` (`/ws?matchId&since`) | Socket.IO | Lower framing overhead and exact compliance with the `?matchId&since` recovery contract; requires writing our own simple reconnect loop (~20 lines). |
| **Event Delivery** | Transactional Outbox (`OutboxEvent` table + 250ms poller) | Direct `redis.publish()` after DB write | Prevents lost events if Redis blips or process crashes between commit and publish; trades ~125ms average polling latency for strong consistency. |
| **AI Commentary Latency** | Fallback committed synchronously; Gemini runs async post-commit | Awaiting Gemini inside `prisma.$transaction()` | Keeps DB locks short and guarantees sub-second ball updates even if Gemini is slow or rate-limited; UI briefly shows fallback text before patching in place. |
| **Chat Moderation** | Fail-closed (`503`) in `production`; deterministic fallback in `development` | Fail-open everywhere | Prevents unmoderated abuse in production during AI outages while allowing local development without exhausting Gemini quota. |
| **Ask the Match** | Fetch verified PostgreSQL facts first, then summarize via Gemini | Open-ended LLM prompt | Eliminates hallucinated scores/stats; limits answers to data actually stored in PostgreSQL. |
| **External Cricket Quota** | Multi-layer cache (NGINX 60s → Redis 15m/6h → 24h stale fallback) + Redis-locked 6h scheduler | Direct proxy to CricketData.org per request | Survives the 100-hit/day free quota and prevents empty screens on API errors; trades real-time second-by-second real feeds for quota safety (paid provider can swap in behind `/api/cricket/*`). |
| **Over Indexing** | 0-indexed `overNumber` in PostgreSQL & API; 1-indexed labels in UI | 1-indexed everywhere | Matches `Math.floor(legalBalls / 6)` directly with zero off-by-one ambiguity in SQL/settlements; requires careful UI display conversion (`overIndex + 1`). |
| **Demo Target Storage** | Memory → Redis → latest PostgreSQL `innings_change` outbox event | In-memory `Map` only | Survives server restarts and works across horizontally scaled replicas (`--scale backend=2`) with minimal schema changes. |
| **Single-Leader Simulator** | Redis `SET NX PX` lock (`lock:simulator:<matchId>`) + `lock:scheduler:schedule5d` | Separate dedicated worker container | Simple to run locally and safe when scaling `backend` containers; introduces a tiny lock-renewal dependency on Redis availability. |
| **Real vs Demo Isolation** | Separate `/api/cricket/*` read-only routes from `/api/matches/*` simulator routes | Merging external matches into `demo` DB tables | Prevents simulated ticks from ever mutating real scores and keeps Demo Predictions/Chat isolated from external fixture IDs. |
