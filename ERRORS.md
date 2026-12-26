# Krickbazz Live — Errors & Troubleshooting Log

Complete record of errors, bugs, and edge cases encountered during development, their root causes, and how each was fixed.

---

## 1. Tooling & Build Errors

| # | Error / Symptom | Root Cause | Fix | File(s) |
| --- | --- | --- | --- | --- |
| 1.1 | `zsh: command not found: pnpm` | `pnpm` not installed globally on host machine | Enabled via `corepack enable` or used `npm install && npm run dev` | — |
| 1.2 | `[plugin:vite:css] Cannot find module '@tailwindcss/postcss'` on `localhost:5173` | Vite in `frontend/` walked up the directory tree and loaded root Next.js `postcss.config.mjs` | Added an empty local PostCSS config inside `frontend/` to isolate Vite from the root config | `frontend/postcss.config.js` |
| 1.3 | `TS2339: Property 'env' does not exist on type 'ImportMeta'` | Missing Vite client ambient types in `frontend/` | Added `/// <reference types="vite/client" />` | `frontend/src/vite-env.d.ts` |
| 1.4 | `npm error code ENOTFOUND registry.npmjs.org` when running `npx tsc --noEmit` at root | Root `node_modules` wasn't installed offline, so `npx` attempted to download `tsc` | Verified builds inside `backend/` and `frontend/` where dependencies are installed | — |
| 1.5 | `localhost:5173` showed Phase 1 placeholder screen | Figma Make export was wired in root Next.js (`src/app/(frontend)/page.tsx`) while `frontend/` still had the placeholder `App.tsx` | Ported the full UI, Tailwind v4 tokens, and API/WS client into `frontend/` | `frontend/src/App.tsx`, `frontend/src/index.css`, `frontend/src/lib/api.ts` |
| 1.6 | TypeScript errors comparing `'completed'` / `'abandoned'` to Prisma `MatchStatus` | Prisma enum uses uppercase `UPCOMING \| LIVE \| INNINGS_BREAK \| COMPLETED` (no `ABANDONED`) | Used uppercase enum literals and explicit union typing for `nextStatus` | `backend/src/modules/simulator/simulator.service.ts` |
| 1.7 | `TS2448 / TS2454: Block-scoped variable 'outcome' used before its declaration` | `generateBallCommentaryWithGemini()` referenced `outcome` before `applyDeliveryToMatchState()` ran | Moved commentary handling after `const outcome = ...` (and later fully post-commit) | `backend/src/modules/simulator/simulator.service.ts` |
| 1.8 | `TS2451: Cannot redeclare block-scoped variable 'target'` | `target` was declared twice inside the same `prisma.$transaction` callback | Removed the duplicate declaration | `backend/src/modules/simulator/simulator.service.ts` |

---

## 2. WebSocket, Networking & Persistence Errors

| # | Error / Symptom | Root Cause | Fix | File(s) |
| --- | --- | --- | --- | --- |
| 2.1 | `WebSocket is closed before the connection is established` | React 18 `<StrictMode>` mounts/unmounts/remounts `useEffect` in dev, calling `ws.close()` while `readyState === CONNECTING` | Deferred `close()` to `ws.onopen` when socket is still `CONNECTING` | `frontend/src/App.tsx`, `src/app/(frontend)/page.tsx` |
| 2.2 | `net::ERR_CONNECTION_REFUSED` on `:5001/api/*` and `ws://localhost:5001/ws` | Backend server on port `5001` was not running | Started Postgres/Redis (`docker compose up -d`) and backend (`cd backend && npm run dev`) | — |
| 2.3 | Initial REST load (`getMatchById`, `getBallsSince`) had mismatched field names vs frontend | Backend returned raw Prisma fields (`currentInnings`, `overNumber`, `ballInOver`, `totalRuns`, `extraType`, `commentary: object`) while UI expected (`innings`, `over`, `ball`, `runs`, `isWide`, `commentary: string`) | Added `serializeBall()` and included `innings: m.currentInnings` | `backend/src/modules/matches/matches.service.ts` |
| 2.4 | Reconnected WebSocket replay lost `commentary`, `isWide`, `extraType`, and team names | Replay query in `websocket/server.ts` omitted `include: { commentary: true }` and match team metadata | Enriched replay query with match `battingTeam`/`bowlingTeam` and `commentary` relation | `backend/src/websocket/server.ts` |
| 2.5 | Production frontend hardcoded `localhost:5001` | `API_BASE` and `WS_BASE` defaulted to localhost even in production builds | Used same-origin `''` and `ws(s)://<host>/ws` when `!import.meta.env.DEV` (still overridable via `VITE_API_URL`/`VITE_WS_URL`) | `frontend/src/lib/api.ts` |

---

## 3. Cricket Rules & Simulator Errors

| # | Error / Symptom | Root Cause | Fix | File(s) |
| --- | --- | --- | --- | --- |
| 3.1 | Simulator ran indefinitely with no innings/match turnaround | `scheduleNextTick()` rescheduled unconditionally and `simulateNextBall()` never checked `wickets >= 10`, over limit, or chase target | Built format configs (`formats.config.ts`), rules engine (`rules.engine.ts`), innings transitions, `COMPLETED` termination, and auto-reset loop for `demo` | `backend/src/modules/simulation/*`, `backend/src/modules/simulator/simulator.service.ts` |
| 3.2 | Simulator showed `181/0 (17.2 ov)` with almost no wickets falling | Cumulative probability cutoffs clamped at `0.99`; powerplay/death boundary boosts pushed cutoff past `0.99`, dropping wicket chance to ~1.5% (PP) and **0%** (death) | Switched to normalized outcome weights so wickets fall realistically across every phase; added regression test | `backend/src/modules/simulation/delivery.generator.ts`, `backend/src/modules/simulation/simulation.test.ts` |
| 3.3 | Overs displayed as `11.6` instead of `12.0` | Frontend formatted `` `${newBall.over}.${newBall.ball}` `` directly instead of computing from `legalBalls` | Formatted overs as `` `${Math.floor(legalBalls / 6)}.${legalBalls % 6}` `` | `frontend/src/App.tsx` |
| 3.4 | `This Over` displayed more than 6 deliveries | Filtered only by `b.over === parsedOvers.completedOvers`, mixing balls from Innings 1 and Innings 2 | Added `b.innings === (match?.innings ?? 1)` filter | `frontend/src/App.tsx` |
| 3.5 | Last ball of Innings 1 corrupted Innings 2 state on frontend | Transition `ball` event emitted `innings: updatedMatch.currentInnings` (already `2`) with Innings 1's final ball (`19.6`, runs) | Kept each `ball` event tied to its own `innings`/teams; emitted dedicated `innings_change` and `match_completed` outbox events | `backend/src/modules/simulator/simulator.service.ts`, `frontend/src/App.tsx` |
| 3.6 | Chase target lost on server restart or across scaled replicas | `firstInningsTargets` was stored only in an in-memory `Map` | Persisted target in memory → Redis (`target:simulator:<matchId>`) → PostgreSQL latest `innings_change` outbox event | `backend/src/modules/simulator/simulator.service.ts` |
| 3.7 | Live batting match stayed in `UPCOMING` status | `simulateNextBall()` preserved `match.status === 'UPCOMING'` instead of flipping to `LIVE` | Transitioned `UPCOMING` → `LIVE` on ball updates | `backend/src/modules/simulator/simulator.service.ts` |
| 3.8 | Frontend `finished` check was always `false` | Checked lowercase `'completed' \| 'finished'` while Prisma returns `'COMPLETED'` | Compared `match?.status?.toUpperCase() === 'COMPLETED' \|\| 'FINISHED'` | `frontend/src/App.tsx` |

---

## 4. Predictions, Fan Chat & AI (Gemini) Errors

| # | Error / Symptom | Root Cause | Fix | File(s) |
| --- | --- | --- | --- | --- |
| 4.1 | `503 Chat moderation is temporarily unavailable` | Gemini `gemini-2.0-flash` returned errors/quota limits (`429`), or JSON responses were wrapped in markdown fences | Switched to `gemini-2.5-flash`, added error logging, stripped markdown code fences, and added `development`-only `devFallbackModeration()` (still fails closed in `production`) | `backend/src/services/gemini.service.ts` |
| 4.2 | Gemini commentary blocked PostgreSQL transactions | `await generateBallCommentaryWithGemini()` ran inside `prisma.$transaction()` | Persisted fallback commentary immediately (`status: 'PENDING'`), moved Gemini call post-commit (fire-and-forget), updated `Commentary`, and published `{ type: 'commentary', seq, text }` via Redis | `backend/src/modules/simulator/simulator.service.ts` |
| 4.3 | `POST /api/matches/demo/predictions` returned `409 Conflict` on every future over | `createPrediction()` checked historical `Ball` rows (`matchId, innings, overNumber`), which remained from previous `demo` loops | Checked live `match.currentInnings` + `match.legalBalls` (and only balls created after latest `demo` reset on over boundaries); surfaced exact backend `409` message in UI | `backend/src/modules/predictions/predictions.service.ts`, `frontend/src/App.tsx` |
| 4.4 | Locked predictions didn't match UI over number after reload | Backend uses 0-indexed `overNumber` while UI sent/compared 1-indexed `nextOverNumber` (`completedOvers + 2`) | Returned `over: prediction.overNumber` from backend; sent/compared 0-indexed `nextOverIndex` while displaying 1-indexed `OVER ${nextOverNumber}` | `backend/src/modules/predictions/predictions.service.ts`, `frontend/src/App.tsx` |
| 4.5 | **Ask the Match** answered locally instead of using an LLM | No backend `POST /api/matches/:id/ask` endpoint existed | Added `answerMatchQuestion()` grounded in PostgreSQL match facts and wired `POST /api/matches/:id/ask` to `App.tsx` | `backend/src/services/gemini.service.ts`, `backend/src/modules/matches/matches.routes.ts`, `frontend/src/App.tsx` |

---

## 5. Real Match API (CricketData.org) Errors

| # | Error / Symptom | Root Cause | Fix | File(s) |
| --- | --- | --- | --- | --- |
| 5.1 | Past finished matches appeared in Live feed | Initially fetched only `/v1/currentMatches` without filtering `matchEnded` or separating `upcoming` / `recent` | Split into `/api/cricket/{live,upcoming,recent}` with `/matches` schedule feed, 15-min Redis cache, and 24h stale fallback | `backend/src/services/cricapi.service.ts`, `backend/src/modules/cricket/cricket.routes.ts` |
| 5.2 | Duplicate match pills in Match Centre | Deduplicated only by `m.id`; CricAPI returned duplicates with different IDs across `/currentMatches` and `/matches` | Deduplicated by both `m.id` and normalized fixture key (`category:teams:date`) | `backend/src/services/cricapi.service.ts` |
| 5.3 | Major live Test matches missing (`AUS vs NZ`, `SA vs ENG`) | `/currentMatches?offset=0` only returns 25 items; domestic games pushed Tests onto page 2; `classifyMatch()` only checked `matchStarted` boolean | Added page-2 fetch (`offset=25`) when page 1 is full, added live status keyword classification (`stumps`, `lunch`, `tea`, `day X`, etc.), prioritized Test → ODI → T20, and added `?refresh=true` button | `backend/src/services/cricapi.service.ts`, `backend/src/modules/cricket/cricket.routes.ts`, `frontend/src/App.tsx` |
| 5.4 | Finished match (`Sydney Sixers won by 27 runs`) displayed a green `LIVE` badge | Stale cached record had `matchEnded: false` despite result text in `status` | Updated hero badge logic to also detect result text (`won by`, `match drawn`, `match tied`, `no result`, `abandoned`) and show `COMPLETED` | `frontend/src/App.tsx` |
| 5.5 | Wrong team's score shown for Test/multi-inning matches | Assumed `score[0]` always belonged to `teams[0]` | Added `realTeamScores` matching each `score[].inning` prefix to its team name | `frontend/src/App.tsx` |
| 5.6 | Real matches leaked demo `CRR`, `This Over`, and simulator controls | Hero card and detail panels didn't isolate `selectedLiveMatch` from `demo` state | Isolated Demo Simulator vs read-only Real Match Mode (hiding `This Over`, `Predict the Over`, and Admin controls for real matches) | `frontend/src/App.tsx` |

---

## 6. Frontend UI & Runtime Errors

| # | Error / Symptom | Root Cause | Fix | File(s) |
| --- | --- | --- | --- | --- |
| 6.1 | `Uncaught ReferenceError: liveFeed is not defined` | Transient Vite HMR snapshot mid-edit while replacing `liveFeed` with `realMatches` | Verified 0 remaining `liveFeed` references; hard refresh (`Cmd + Shift + R`) cleared it | `frontend/src/App.tsx` |
| 6.2 | Overlapping / squished characters (`181/0`, logo, headings) | Aggressive negative letter-spacing (`tracking-[-.085em]`, `-.075em`, `-.065em`) and `leading-none` | Relaxed tracking to `-0.025em` / `-0.015em`, increased line-height to `1.05–1.08`, added `px-0.5` around `/` | `frontend/src/App.tsx` |
| 6.3 | Two-digit overs (`17.2`) crowded run badge in **Live Feed** / rank in **Leaderboard** | Grid columns were too narrow (`38px/45px`, `24px`) | Widened to `50px/56px` with `whitespace-nowrap tabular-nums` and `28px` rank column | `frontend/src/App.tsx` |
| 6.4 | Low contrast white-on-near-white `Sign in` button and light disabled states in dark mode | `--color-ink` flipped to `#f3f4f6`, making `bg-ink text-white` unreadable; disabled button retained light hex values | Updated `Sign in`, `LIVE` badge, and `Lock prediction` to `bg-[#22c55e] text-[#0b0f17]` with dark disabled colors | `frontend/src/App.tsx` |
| 6.5 | Unintended duplicate `tab === 'Records'` JSX branches during bulk replace | Broad edit target `) : (` matched 5 branches in `App.tsx` | Removed the 4 unintended insertions, keeping only the Demo tab switcher branch; verified with `tsc` and `vite build` | `frontend/src/App.tsx` |

---

## 7. Known Remaining Limitations & Operational Notes

- **CricketData.org free-tier coverage**: Even with pagination (`offset=25`) and manual **Refresh**, the free tier (100 hits/day) may omit or delay certain international Test matches compared to Cricbuzz.
- **Sandbox validation limits**: `nginx` is not installed locally and `~/.docker/config.json` is restricted in the sandbox, so run `docker compose -f docker-compose.prod.yml config` on your host before deploying.
- **Two frontends drifted apart**: Root Next.js `src/app/(frontend)/page.tsx` does not yet include all updates made to `frontend/src/App.tsx` (Real/Demo tabs, flags/logos, dark green theme, `/ask`, Records tab).
- **Security**: `CRICAPI_KEY` was pasted in chat during development — rotate it before deploying publicly and never commit `.env`.
- **Test coverage**: Automated unit tests cover the simulation rules engine (`7/7` passing in `backend/src/modules/simulation/simulation.test.ts`); integration tests for WebSocket replay, outbox publishing, prediction settlements, and chat rate-limiting/moderation are not yet added.
