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

## 3. Local Development (Phase 1)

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
