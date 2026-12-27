# Krikbuzz Live

A real-time cricket match centre and fan engagement platform built with **Next.js 14**, **Express.js**, **TypeScript**, **PostgreSQL (Prisma)**, **Redis**, and **WebSockets (`ws`)**.

---

## 1. Project Overview

Krikbuzz Live delivers a live cricket broadcast experience with:
- An always-live `demo` match simulator (`India` vs `Australia`) with 2.8-second delivery cadence, automatic innings transitions, and continuous match cycling.
- Reliable real-time ball broadcasting using a **Transactional Outbox** (`outbox_events`), **Redis Pub/Sub**, and **WebSocket** reconnect replay (`/ws?matchId=<id>&since=<seq>`).
- Over-by-over fan predictions (`0-5`, `6-10`, `11+`), live leaderboard scoring, AI-moderated fan chat with per-user Redis rate limiting, and a grounded **Ask the Match** Q&A assistant.
- A hybrid AI commentary and Text-to-Speech (TTS) pipeline with deterministic text and prerecorded MP3 audio fallbacks.
- Full **Admin Operations** portal for match management, teams/players/Playing XI, manual ball-by-ball scoring with PostgreSQL-backed idempotency, undo/corrections, and AI control toggles.

---

## 2. Key Features & Implementation Status

| Feature | Status | Notes |
| :--- | :--- | :--- |
| **M1 — Authentication & RBAC** | Implemented | `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`, bcrypt password hashing, JWT auth, `FAN` / `ADMIN` role enforcement. |
| **M2 — Cricket Engine & Simulator** | Implemented | `demo` match auto-created and simulated every 2.8s; full batting/bowling/extras/wickets/overs/run rate/strike rotation; `GET /api/matches/:id/scorecard`. |
| **M3 — Realtime WebSockets & Replay** | Implemented | `/ws?matchId=<id>&since=<seq>`, Transactional Outbox (`outbox_events`), Redis Pub/Sub fan-out, buffered replay without gaps or duplicates. |
| **M4 — Over Predictions & Leaderboard** | Implemented | 1-based over numbering, `0-5` / `6-10` / `11+` buckets, backend over-start lock, 10/3/0 scoring, live leaderboard updates. |
| **M5 — Moderated Fan Chat** | Implemented | Persistent per-match chat, 5 messages / 10s per-user Redis rate limit, fail-closed AI moderation (HTTP `422` blocked, `503` on moderation outage). |
| **M6(a) — Hybrid AI Ball Commentary** | Implemented | Asynchronous commentary persisted per `(matchId, seq)` with `AI_GENERATED` when commentary credentials are configured, and `DETERMINISTIC_FALLBACK` + `429` cooldown recovery when absent/quota-limited. |
| **M6(b) — Ask the Match** | Implemented | Grounded strictly in verified PostgreSQL match facts for match queries; general cricket rules/history supported via Gemini. |
| **M7 — Frontend Product Quality** | Implemented | Responsive mobile/desktop UI, SSR home initial load, cycle-isolated ball/scorecard/chat views, match result popup, speaker toggle voice player. |
| **G1 — Multi-Instance Redis Scale** | Implemented | Redis Pub/Sub event distribution + Redis distributed simulator lease (`krikbuzz:sim:lease:<matchId>`). |
| **G2 — AI Innings Summary (3 Highlights)** | Not Implemented | `summaryEnabled` and `SUMMARY` workload priority exist in AI control settings; 3-highlight generator is not implemented. |
| **Bonus — Push / Offline PWA / Voice Ask** | Not Implemented | Browser push notifications, service worker offline scorecard, and speech-to-text Ask Match are not implemented. |

---

## 3. Technology Stack

- **Frontend:** Next.js 14 (App Router), React, TypeScript, Tailwind CSS, Framer Motion
- **Backend:** Node.js 20+, Express.js, TypeScript, `ws` (WebSockets), Zod, Pino, bcrypt, `jsonwebtoken`
- **Database:** PostgreSQL + Prisma ORM (`@prisma/client`)
- **Cache / Messaging / Coordination:** Redis (`ioredis`) — Pub/Sub, sliding-window rate limiting, distributed simulator lease, viewer presence registry
- **AI / Voice:** Google Gemini API (optional Groq / OpenRouter / AWS Bedrock adapters), Google Cloud TTS / OpenAI-compatible / custom HTTP TTS, 68 prerecorded MP3 commentary clips
- **Testing:** Vitest, Supertest

---

## 4. System Requirements

- **Node.js:** 20+
- **npm:** 10+
- **PostgreSQL:** 15+ (local instance or Neon)
- **Redis:** 6+ (local instance or Upstash; in-memory fallback exists for single-instance local dev when `REDIS_URL` is omitted)

---

## 5. Local Installation & Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Build shared workspace types (`@krikbuzz/types`):**
   ```bash
   npm run build:types
   ```

3. **Create environment files from examples:**
   - Copy `apps/api/.env.example` to `apps/api/.env`
   - Copy `apps/web/.env.example` to `apps/web/.env.local`

---

## 6. Environment Variables

### Backend (`apps/api/.env` — from `apps/api/.env.example`)

| Variable | Required | Description |
| :--- | :--- | :--- |
| `PORT` | No (default `4000`) | HTTP and WebSocket server port |
| `CORS_ORIGIN` | Yes in prod | Comma-separated allowed origins (e.g. `http://localhost:3000`) |
| `NODE_ENV` | No | `development`, `test`, or `production` |
| `DATABASE_URL` | **Yes** | PostgreSQL runtime URL (pooled `-pooler` URL on Neon) |
| `DIRECT_DATABASE_URL` | Recommended | Direct non-pooler PostgreSQL URL for `prisma migrate deploy` |
| `JWT_SECRET` | **Yes** | JWT signing secret (32+ chars required in production) |
| `JWT_EXPIRES_IN` | No (default `7d`) | JWT token expiration |
| `REDIS_URL` | Recommended | Redis connection string (`redis://...` or `rediss://...`) |
| `OUTBOX_POLL_INTERVAL_MS` | No (default `1000`) | Active outbox polling interval in ms |
| `OUTBOX_MAX_IDLE_POLL_INTERVAL_MS` | No (default `5000`) | Idle outbox backoff interval in ms |
| `GEMINI_API_KEY` | Optional | Default Gemini API key |
| `GEMINI_MODEL` | No | Default `gemini-2.5-flash-lite` |
| `GEMINI_CHAT_MODERATION_MODEL` | No | Model for Fan Chat moderation |
| `GEMINI_COMMENTARY_MODEL` | No | Model for Ball Commentary |
| `GEMINI_ASK_MATCH_MODEL` | No | Model for Ask the Match |
| `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `AWS_BEDROCK_API_KEY`, `AWS_REGION` | Optional | Alternative LLM provider credentials |
| `TTS_ENABLED` | No (`false`) | Enables external TTS synthesis |
| `TTS_PROVIDER`, `TTS_MODEL`, `TTS_API_KEY`, `TTS_API_URL`, `TTS_TIMEOUT_MS`, `TTS_VOICE` | Optional | External TTS configuration |
| `GOOGLE_TTS_API_KEY`, `GOOGLE_TTS_ACCESS_TOKEN`, `GOOGLE_TTS_VOICE`, `GOOGLE_TTS_LANGUAGE`, `GOOGLE_TTS_AUDIO_FORMAT` | Optional | Google Cloud TTS configuration |
| `AUDIO_STORAGE_PROVIDER`, `AUDIO_STORAGE_DIR`, `S3_*` | Optional | `local` or `s3` storage for generated TTS audio |
| `VOICE_INCLUDE_ORDINARY` | No (`false`) | Whether ordinary balls trigger external TTS |

*(Optional per-feature Gemini key overrides `GEMINI_COMMENTARY_API_KEY`, `GEMINI_CHAT_MODERATION_API_KEY`, and `GEMINI_ASK_MATCH_API_KEY` are also supported and fall back to `GEMINI_API_KEY`.)*

### Frontend (`apps/web/.env.local` — from `apps/web/.env.example`)

| Variable | Description |
| :--- | :--- |
| `NEXT_PUBLIC_API_URL` | Backend REST base URL (e.g. `http://localhost:4000`) |
| `NEXT_PUBLIC_WS_URL` | Backend WebSocket base URL (e.g. `ws://localhost:4000`) |

---

## 7. Database Setup & Prisma Migrations

```bash
# Generate Prisma client
npm --workspace=@krikbuzz/api run prisma:generate

# Apply migrations in development
npm --workspace=@krikbuzz/api run prisma:migrate

# Apply migrations in production
npm --workspace=@krikbuzz/api run prisma:migrate:deploy

# Optional: seed country flags into PostgreSQL
npm --workspace=@krikbuzz/api run flags:seed
```

---

## 8. Running Frontend & Backend

```bash
# Terminal 1 — Backend API + WebSocket server (http://localhost:4000)
npm run dev:api

# Terminal 2 — Next.js frontend (http://localhost:3000)
npm run dev:web
```

Production builds:
```bash
npm run build:api
npm run build:web
```

---

## 9. API Endpoint Documentation

### Health & Auth
- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` (`{ email, password, name }`) → `{ token, user }` (always creates `FAN`)
- `POST /api/auth/login` (`{ email, password }`) → `{ token, user }`
- `GET /api/auth/me` (Bearer JWT) → `{ user }`

### Matches, Scorecard & Simulator
- `GET /api/matches` → `{ matches }` (auto-ensures `demo` exists if missing)
- `GET /api/matches/:id` → `{ match }`
- `GET /api/matches/:id/balls?since=<seq>&limit=<n>` → `{ balls }` (ascending `seq`)
- `GET /api/matches/:id/scorecard` → `{ match, team1, team2, innings }`
- `GET /api/matches/:id/commentary?limit=<n>` → `{ commentaries }`
- `POST /api/matches/:id/simulate` (`ADMIN` only) → `{ matchId, started, running, intervalMs }`

### Predictions, Leaderboard, Chat & Ask Match
- `POST /api/matches/:id/predictions` (`FAN` only, `{ innings, over, bucket: "0-5" | "6-10" | "11+" }`) → `{ prediction }`
- `GET /api/matches/:id/predictions/me` (`FAN` only) → `{ predictions }`
- `GET /api/matches/:id/predictions/status?innings=<n>&over=<n>` → `{ locked, reason }`
- `GET /api/matches/:id/leaderboard` → `{ leaderboard }`
- `GET /api/matches/:id/chat` → `{ messages }`
- `POST /api/matches/:id/chat` (`FAN` only, `{ text }`) → `{ message }` (`422` if blocked, `429` if >5 msgs/10s, `503` if moderation unavailable)
- `POST /api/matches/:id/ask` (`{ question }`) → `{ answer }`

### Admin Operations (`ADMIN` JWT required)
- Match lifecycle: `POST /api/admin/matches`, `GET /api/admin/matches`, `GET /api/admin/matches/:id`, `PATCH /api/admin/matches/:id`, `POST /api/admin/matches/:id/start`, `POST /api/admin/matches/:id/complete`, `POST /api/admin/matches/:id/toss`, `POST /api/admin/matches/:id/innings/start`
- Manual scoring & corrections: `POST /api/admin/matches/:id/balls`, `POST /api/admin/matches/:id/balls/undo`, `POST /api/admin/matches/:id/balls/:ballId/correct`, `PATCH /api/admin/matches/:id/players/active`
- Teams & squads: `/api/admin/teams`, `/api/admin/players`, `/api/admin/matches/:id/teams`, `/api/admin/matches/:id/squad`
- Simulator & AI controls: `/api/admin/simulator`, `/api/admin/simulator/start`, `/api/admin/simulator/stop`, `/api/admin/ai/status`, `/api/admin/ai/settings`, `/api/admin/outbox/diagnostics`

---

## 10. WebSocket Connection & Reconnect Replay

- **Endpoint:** `/ws?matchId=<id>&since=<seq>` (e.g. `ws://localhost:4000/ws?matchId=demo&since=0`)
- **Ball Event Contract:**
  ```json
  {
    "type": "ball",
    "matchId": "demo",
    "seq": 42,
    "ball": { "...": "..." },
    "match": { "...": "..." }
  }
  ```
- **Additional Events:** `ball_undone`, `match_state`, `commentary`, `voice_commentary`, `leaderboard`, `chat`, `pong`
- **Reconnect Algorithm:**
  1. Server registers the socket in the match room and starts buffering live events.
  2. Server queries `getBallsSince(matchId, since)` from PostgreSQL and replays missed balls in ascending `seq` order.
  3. Server flushes only buffered live events with `seq > lastReplayedSeq` and transitions to normal live delivery.
  4. Frontend (`useMatchWebSocket`) tracks `lastSeqRef`, ignores duplicate `seq <= lastSeqRef`, detects sequence gaps, and reconnects automatically with exponential backoff.

---

## 11. Demo Match (`demo`)

- Match ID is `demo` (`India` vs `Australia`, T20, Wankhede Stadium, Mumbai).
- Automatically created and started on API boot (`MatchSimulator`) without manual admin intervention.
- Generates a delivery every **2.8 seconds** (`2800ms`), persists balls/innings/outbox atomically in PostgreSQL, transitions innings, and resets cleanly for a new match cycle after Innings 2 completes (deleting `demo` fan chat messages for the finished cycle while keeping `Ball.seq` strictly increasing).
- Uses a Redis distributed lease (`krikbuzz:sim:lease:demo`) with standby retry (`retryOnLockMs: 5000`) so only one API instance simulates at a time.

---

## 12. Test Commands & Verified Results

```bash
# Run full backend test suite (requires PostgreSQL & Redis configured in apps/api/.env)
npm --workspace=@krikbuzz/api exec -- vitest run

# Typecheck backend and frontend
npm run typecheck:api
npm run typecheck:web

# Build backend and frontend
npm run build:api
npm run build:web
```

Latest verified run:
- `vitest run`: **23 test files passed, 124 tests passed** (exit code `0`) — covering auth/RBAC, cricket engine & simulator, manual scoring & PostgreSQL idempotency, WebSockets & 50-client load (`500` messages, `3.41ms` avg / `8.13ms` max latency), transactional outbox, predictions/leaderboard, fan chat moderation/rate limiting, hybrid AI commentary/fallback, TTS/audio rotation, and initial load performance.
- `tsc` (API), `typecheck:web`, and `build:web`: all exited with code `0`.

---

## 13. Test Account Instructions

- **Fan Accounts:** Register any fan user directly via the UI (`/signup`) or `POST /api/auth/signup`. Public signup always assigns the `FAN` role.
- **Admin Accounts:** Public admin registration is intentionally disabled. Evaluators or operators can provision an `ADMIN` account securely using the CLI script (`apps/api/src/scripts/create-admin.ts`):
  ```bash
  ADMIN_EMAIL="admin@example.com" \
  ADMIN_PASSWORD="StrongPassword123!" \
  ADMIN_NAME="Match Admin" \
  npm --workspace=@krikbuzz/api run admin:create
  ```
  See `docs/ADMIN_SETUP.md` for PowerShell instructions.

---

## 14. AI Usage Log

- **Chat Moderation (`POST /api/matches/:id/chat`):** Calls Gemini (or configured provider) with a strict JSON classification prompt (`{"allowed": boolean, "reason": string}`). Fails closed with HTTP `503` if the provider is unavailable/unconfigured, and returns HTTP `422` when abusive content is flagged.
- **Ask the Match (`POST /api/matches/:id/ask`):** Queries PostgreSQL (`buildMatchFacts`) for verified match scores, overs, run rate, target, top scorer, top wicket-taker, and recent deliveries. Match questions are grounded strictly in these database facts (`answerable: false` when data is missing); general cricket rules/history questions are answered with Gemini without inventing match stats.
- **Hybrid Ball Commentary & Audio:**
  - When commentary AI credentials (`GEMINI_COMMENTARY_API_KEY` or `GEMINI_API_KEY`) are configured and not in quota cooldown, `CommentaryService` generates asynchronous 1–2 line commentary (`source: "AI_GENERATED"`) from structured delivery facts.
  - When credentials are absent, `429` quota is hit, or a timeout/error occurs, it falls back immediately to deterministic rule-based commentary (`source: "DETERMINISTIC_FALLBACK"`) and enters a `60s` quota cooldown with automatic recovery.
  - When TTS is unconfigured or unavailable, the frontend `VoiceCommentaryPlayer` uses 68 prerecorded MP3 commentary clips with non-repeating shuffled category rotation (`DeliveryAudioArbitrator` prevents duplicate audio per delivery).

---

## 15. Known Limitations & Future Improvements

- **G2 & Bonus Features:** Automated 3-highlight AI innings summaries, web push notifications, offline PWA scorecard caching, and voice-to-text Ask Match are not yet implemented.
- **No-API-Key Mode:** Without any AI provider key configured, Fan Chat moderation and Ask the Match return HTTP `503` by design (fail-closed moderation), while match simulation, scoring, predictions, leaderboard, deterministic commentary, and prerecorded audio continue working normally.
- **Single-Region Free-Tier Hosting:** Render free tier spins down after inactivity unless kept awake (mitigated via `.github/workflows/keep-alive.yml` pinging `/api/health` every 10 minutes).
