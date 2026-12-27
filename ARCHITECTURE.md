# Architecture — Krikbuzz Live

## 1. High-Level System Architecture

```mermaid
flowchart LR
  User["Browser / Mobile Client (Next.js 14)"] -->|HTTPS REST| Vercel["Vercel (apps/web)"]
  User -->|HTTPS REST + WSS /ws| Render["Render API (apps/api Express + ws)"]
  Vercel -->|SSR /api/matches| Render
  Render -->|Prisma ORM| Neon["Neon PostgreSQL"]
  Render -->|Pub/Sub, Rate Limit, Lease, Viewers| Redis["Redis (Upstash)"]
  Render -->|Chat Moderation, Ask Match, Commentary| Gemini["AI Providers (Gemini / Groq / OpenRouter / Bedrock)"]
  Render -->|Optional Audio Synthesis| TTS["TTS Provider / Local or S3 Storage"]
```

---

## 2. Monorepo Package Responsibilities

- **`apps/web` (Next.js 14 App Router, TypeScript, Tailwind CSS):**
  - SSR-enabled Home page (`app/page.tsx` + `HomeClient.tsx`), Match Centre (`app/matches/[id]/page.tsx`), Auth (`/login`, `/signup`), and Admin Operations (`/admin`).
  - Reusable WebSocket hook (`useMatchWebSocket`), match state hydration (`useMatchCentre`), cycle-isolated feeds (`matchCycle.ts`), and `VoiceCommentaryPlayer` with `DeliveryAudioArbitrator`.
- **`apps/api` (Express.js, `ws`, Prisma, TypeScript):**
  - Thin route handlers (`src/routes/`) delegating to domain services (`src/services/`).
  - Runs `OutboxWorker`, `MatchSimulator`, `MatchWebSocketHub`, `CommentaryService`, and `VoiceCommentaryService`.
- **`packages/types` (`@krikbuzz/types`):**
  - Shared TypeScript DTOs, WebSocket event contracts, and API request/response types consumed by both `apps/api` and `apps/web`.

---

## 3. PostgreSQL & Prisma Data Model

Key tables in `apps/api/prisma/schema.prisma`:
- **`User` (`users`):** `id`, `name`, `email` (unique), `passwordHash`, `role` (`FAN` | `ADMIN`).
- **`Match` (`matches`) & `Innings` (`innings`):** Match metadata (`format`, `venue`, `oversLimit`, `status`, `currentInnings`, `tossWinner`, `tossDecision`, `resultType`, `winnerTeam`, `isSimulated`), per-innings totals (`runs`, `wickets`, `legalBalls`, active striker/non-striker/bowler).
- **`Ball` (`balls`):** `matchId`, `innings`, `seq`, `over` (1-based), `ball`, `runs`, `extras`, `extraType`, `wicket`, `dismissalType`, player IDs/names; unique `(matchId, seq)` and indexed `(matchId, seq)` for replay.
- **`OutboxEvent` (`outbox_events`):** `id`, `aggregateId`, `eventType` (`BALL_RECORDED`, `BALL_UNDONE`, `BALL_CORRECTED`), `payload` (JSON), `publishedAt`, `attempts`, `nextRetryAt`.
- **`Prediction` (`predictions`) & `PredictionScore` (`prediction_scores`):** Unique `(userId, matchId, innings, over)` and unique `predictionId` on scores.
- **`ChatMessage` (`chat_messages`):** Persistent per-match chat messages.
- **`BallCommentary` (`ball_commentaries`) & `VoiceCommentary` (`voice_commentaries`):** Unique `(matchId, seq)` and `(matchId, innings, seq)` respectively.
- **`AiControlSettings` (`ai_control_settings`) & `AiConfigAuditLog` (`ai_config_audit_logs`):** Runtime feature toggles, provider/model selections, and admin audit trail.
- **`Team`, `Player`, `MatchPlayer`, `CountryFlag`, `ManualBallIdempotency`:** Squads, country flag binaries, and persistent manual-scoring idempotency.

Prisma runtime client (`src/config/prisma.ts`) defaults `connection_limit=15` and `pool_timeout=20` on `DATABASE_URL` when not already specified, while `DIRECT_DATABASE_URL` is used by Prisma Migrate (`schema.prisma`).

---

## 4. Redis Usage & Pub/Sub

- **Pub/Sub (`eventPublisher.service.ts`):** `RedisBallEventPublisher` publishes match events to `krikbuzz:match:*` channels and fans them out to all subscribed API instances. Falls back to `InMemoryBallEventPublisher` when `REDIS_URL` is unset.
- **Distributed Simulator Lease (`RedisSimulatorLease`):** Uses `SET key token PX 10000 NX` and Lua-verified renewal (`4000ms`) so only one API instance drives a simulated match. Falls back to `PostgresAdvisoryLockLease` when Redis is unconfigured.
- **Rate Limiting (`rateLimiter.service.ts`):** Redis-backed sliding window (`5` messages / `10s` per user) across instances.
- **Viewer Presence (`MatchViewerRegistry`):** Redis Sorted Set (`ZADD`, `ZREMRANGEBYSCORE`, `ZCARD`) with per-connection TTL so crashed instances' connections expire cleanly.

---

## 5. Transactional Outbox Workflow

```mermaid
sequenceDiagram
  participant S as Simulator / Manual Scorer
  participant DB as PostgreSQL
  participant OW as OutboxWorker
  participant R as Redis Pub/Sub
  participant WS as MatchWebSocketHub

  S->>DB: BEGIN TX: insert Ball + update Innings + insert OutboxEvent
  DB-->>S: COMMIT
  OW->>DB: Poll unpublished OutboxEvent (FOR UPDATE SKIP LOCKED)
  OW->>R: Publish BALL_RECORDED / BALL_UNDONE / BALL_CORRECTED
  OW->>DB: Mark OutboxEvent publishedAt
  R-->>WS: Deliver event to all API instances
  WS-->>User: Broadcast to match room
```

---

## 6. WebSocket Broadcasting & Reconnect Replay

- `MatchWebSocketHub` groups sockets by `matchId`, verifies `Origin` against `CORS_ORIGIN`, runs 30s ping/pong heartbeats, and serializes each broadcast payload once per room.
- On connect (`/ws?matchId=<id>&since=<seq>`):
  1. Socket is placed in `replaying` state; live events arriving during replay are buffered per socket.
  2. Server fetches persisted balls from PostgreSQL where `seq > since` in ascending order and sends them.
  3. Server flushes buffered events with `seq > lastSentSeq`, deduplicating the replay-to-live boundary before switching to live streaming.

---

## 7. Cricket Scoring & Simulator Lifecycle

- **1-based over numbering** is used consistently across DB, API, WebSockets, and UI (`over >= 1`).
- `WIDE` and `NO_BALL` add runs/extras without incrementing `legalBalls`; `BYE`, `LEG_BYE`, and normal deliveries increment `legalBalls`.
- `MatchSimulator` runs the `demo` match at a `2800ms` interval, auto-creating `demo` (`India` vs `Australia`) if missing, resetting innings and clearing `demo` fan chat after Innings 2 completes while keeping `Ball.seq` strictly increasing.
- Manual scoring (`POST /api/admin/matches/:id/balls`) uses `ManualBallIdempotency` inside the scoring PostgreSQL transaction to return identical results on retries (`409` on key reuse with mismatched payload).

---

## 8. Predictions & Leaderboard

- Fans submit `0-5`, `6-10`, or `11+` predictions for `(matchId, innings, over)` before the target over's first delivery (`POST /api/matches/:id/predictions`).
- Backend enforces locking by checking current-cycle progress (`latestBall.over >= input.over` when the innings has started) and enforces one prediction per fan per `(matchId, innings, over)` via a unique database constraint.
- Over completion (or innings completion) triggers `scorePredictionsForOver()` inside a transaction: **10 pts** exact match, **3 pts** adjacent bucket, **0 pts** otherwise, guarded by a unique constraint on `PredictionScore.predictionId`.

---

## 9. Chat Moderation & Rate Limiting

- `POST /api/matches/:id/chat` requires a `FAN` JWT, validates message length (`1..280`), enforces **5 messages per 10 seconds per user** (`429`), and runs `moderateChatMessage()` **before** persistence.
- Clients cannot publish chat directly over WebSockets; only approved, persisted messages are broadcast.
- Abusive messages return HTTP `422`; moderation provider outages fail closed with HTTP `503`.

---

## 10. AI Provider Isolation & Workload Management

- `AiWorkloadManager` bounds concurrency (`globalMaxConcurrency: 3`, `CHAT_MODERATION: 2`, `ASK_MATCH: 2`, `COMMENTARY: 1`), prioritizes `CHAT_MODERATION` (1) > `ASK_MATCH` (2) > `COMMENTARY` (3) > `SUMMARY` (4), coalesces stale commentary tasks, retries `5xx` with exponential backoff, and never retries `429` quota errors.
- `GeminiAiProvider` resolves per-feature keys (`GEMINI_CHAT_MODERATION_API_KEY`, `GEMINI_ASK_MATCH_API_KEY`, `GEMINI_COMMENTARY_API_KEY`, each falling back to `GEMINI_API_KEY`), and `isFeatureProviderConfigured(providerId, feature)` isolates readiness checks per workload.

---

## 11. Hybrid AI Commentary & Audio Fallback

- **Text Commentary (`CommentaryService`):**
  - Runs asynchronously after ball persistence and never blocks scoring or ball WebSocket delivery.
  - Uses Gemini (or configured provider) when credentials are present and not in cooldown, persisting `source: "AI_GENERATED"`.
  - Falls back immediately to `buildDeterministicCommentary()` (`source: "DETERMINISTIC_FALLBACK"`) when unconfigured, timed out, or during a `60s` `429` quota cooldown (auto-recovering after cooldown).
- **Audio (`VoiceCommentaryService` + `VoiceCommentaryPlayer`):**
  - Synthesizes TTS audio for meaningful deliveries (or all deliveries when `VOICE_INCLUDE_ORDINARY=true`) when TTS is configured.
  - Falls back to throttled `/voice-commentary/fallback/audio` and 68 client-side shuffled prerecorded MP3 clips (`CommentaryAudioSelector`), with `DeliveryAudioArbitrator` ensuring at most one clip plays per delivery.

---

## 12. Authentication & Authorization

- Passwords hashed with `bcrypt` (12 rounds); `passwordHash` is never returned.
- Public signup (`POST /api/auth/signup`) ignores any submitted role and always assigns `FAN`.
- `authenticate` middleware verifies JWT signature/expiry and confirms the user still exists; `authorize('ADMIN')` / `authorize('FAN')` enforces RBAC on protected endpoints.
- First admin account is provisioned exclusively via `npm --workspace=@krikbuzz/api run admin:create`.

---

## 13. Deployment Architecture

- **Frontend:** Vercel (`apps/web`, Next.js 14 SSR + static routes).
- **Backend API & WebSocket Server:** Render (`apps/api`, `npm --workspace=@krikbuzz/api run prisma:migrate:deploy && npm --workspace=@krikbuzz/api run start`).
- **Database:** Neon PostgreSQL (`DATABASE_URL` pooled for runtime, `DIRECT_DATABASE_URL` unpooled for migrations).
- **Redis:** Upstash Redis (`REDIS_URL`).
- **Keep-Alive:** `.github/workflows/keep-alive.yml` pings Render `/api/health` every 10 minutes.

---

## 14. Engineering Trade-offs & Known Limitations

- **Historical Ball Retention vs Multi-Cycle Demo:** `demo` preserves historical `balls` across cycles so `seq` stays monotonic for WebSocket clients; `scorecard.service.ts`, `prediction.service.ts`, and frontend cycle filters slice to the latest match cycle (`take: 300` in scorecard) to prevent old-match bleed and `P2024` pool pressure.
- **Fail-Closed Moderation:** Chat moderation rejects messages (`503`) when no AI provider is available rather than allowing unmoderated messages.
- **Unimplemented Optional Items:** 3-highlight AI innings summary (G2) and browser push / offline PWA / voice-to-text Ask Match (Bonus) are not implemented.
