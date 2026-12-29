# Taalmel summary implementation reference

**A multilingual push-to-talk app for event crews, with AI catch-up summaries.**

Taalmel is a hackathon build (Sarvam Year-End Hackathon · Open Initiative · two developers, 25–29 December 2026 IST) for event crews: members join a private room by invite, exchange short voice/text messages, translate and synthesize each message for the other listening languages, extract tasks from spoken requests, accept them one by one, and let a member who returns run a 30-minute catch-up summary of the room.

## What ships

- Next.js 15 / React 19 static export frontend at the repository root
- Fastify 5 API in `apps/api`, with Socket.IO realtime delivery
- PostgreSQL (Supabase-compatible) persistence through the minimal `pg` driver and additive SQL migrations
- Room-scoped member sessions with SHA-256 token hashes stored server-side
- Messaging pipeline: record/send a clip or text, transcribe, translate per distinct listening language, synthesize Bulbul v4 Flash audio, persist the message and renditions, and broadcast state
- Task extraction and task lifecycle: automatic task drafts from spoken text, private draft editing, publishing, per-member accept/undo/done responses, closing and cancellation
- Intelligent catch-up (Milestone 5): AI-generated 30-minute room summaries with Sarvam 105B, localized with Sarvam Translate, lazy WAV audio via Bulbul v4 Flash, PostgreSQL-cached with fingerprint reuse and audio invalidation
- 11 supported UI languages: `hi bn ta te mr gu kn ml pa or en`

## Stack

- Next.js 15 App Router, React 19, TypeScript
- Fastify 5, Socket.IO 4
- PostgreSQL (Supabase-compatible) via `pg`
- Zod validation, Pino logging, Vitest for backend tests, ESLint/Prettier

## Requirements

- Node.js 22.12 or newer
- pnpm 12 or newer
- PostgreSQL database (local PostgreSQL or a Supabase Postgres connection string)
- A Sarvam API subscription key for the AI features (`SARVAM_API_KEY`)

## Quick start

1. Install dependencies:

```bash
pnpm install
```

2. Create environment files:

```bash
cp apps/api/.env.example apps/api/.env
cp .env.example .env
```

`apps/api/.env` needs `DATABASE_URL` and optionally `SARVAM_API_KEY` plus `SARVAM_TIMEOUT_SECONDS` / `SARVAM_MAX_RETRIES`.

3. Apply the additive migrations (create each missing table; the summary migration depends on `rooms`):

```bash
psql "$DATABASE_URL" -f supabase/migrations/20261226000001_create_rooms.sql
psql "$DATABASE_URL" -f supabase/migrations/20261227000001_create_messages.sql
psql "$DATABASE_URL" -f supabase/migrations/20261227000002_create_tasks.sql
psql "$DATABASE_URL" -f supabase/migrations/20261228000001_create_room_summaries.sql
```

All migrations are idempotent (`create table if not exists`, additive constraints).

4. Start the API (terminal 1):

```bash
pnpm dev:api
```

5. Start the frontend (terminal 2):

```bash
pnpm dev
```

Open `http://localhost:3000`, create a channel, then share the six-character invite code or `/join?room=CODE`.

Verify the API:

```bash
curl http://localhost:4000/api/v1/health
```

Expected response:

```json
{
  "status": "ok",
  "service": "taalmel-api",
  "timestamp": "2026-01-01T00:00:00.000Z"
}
```

## Environment configuration

Backend variables are validated with Zod in `apps/api/src/config/env.ts`; invalid values stop startup with a readable error.

| Variable | Values | Default | Purpose |
| --- | --- | --- | --- |
| `NODE_ENV` | `development`, `test`, `production` | `development` | Runtime mode |
| `HOST` | hostname or IP | `0.0.0.0` | Bind address |
| `PORT` | integer 1–65535 | `4000` | HTTP port |
| `LOG_LEVEL` | `fatal|error|warn|info|debug|trace|silent` | `info` | Log level |
| `WEB_ORIGINS` | comma-separated HTTP(S) origins | `http://localhost:3000` | CORS origin allowlist |
| `DATABASE_URL` | postgres/https URL | required | PostgreSQL connection string (server only) |
| `SARVAM_API_KEY` | any string | empty | Enables Sarvam provider calls |
| `SARVAM_TIMEOUT_SECONDS` | ≥ 1 | `45` | Provider request timeout |
| `SARVAM_MAX_RETRIES` | ≥ 0 | `2` | Provider retry count |

Frontend configuration is compiled into the static export:

| Variable | Default | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | Public API base URL |

`DATABASE_URL` is server-only. `SARVAM_API_KEY` is never exposed to the browser.

## Database schema

Migrations in `supabase/migrations/`:

- `20261226000001_create_rooms.sql` — `rooms`
- `20261227000001_create_messages.sql` — `messages`
- `20261227000002_create_tasks.sql` — `tasks`, `task_responses`
- `20261228000001_create_room_summaries.sql` — `room_summaries`

Shared rules: the API connects as the Postgres role (bypasses row level security); direct table access is blocked with `alter table ... enable row level security`. Data is never dropped or truncated by migrations.

Key tables:

- `rooms` — room code, name, creation timestamp.
- `room_members` — room-scoped members with soft leave, language, role, and SHA-256 session token hash only.
- `messages` — client id, sender, source language/text, status, created timestamp.
- `task_responses` — one row per task/member with `accepted` and `done`.
- `room_summaries` — cached catch-up summaries, fingerprint, summary text, source message ids, source message count, and optional `bytea` audio plus content type. Unique constraint on `(room_id, language, window_minutes)`.

## REST API

Base path: `/api/v1`. Errors use:

```json
{
  "status": "error",
  "code": "ERROR_CODE",
  "message": "Human-readable message",
  "requestId": "resolved-request-id"
}
```

Core routes (all under `/api/v1`):

| Method | Route | Auth | Purpose |
| --- | --- | --- | --- |
| `POST` | `/rooms` | none | Create a room |
| `GET` | `/rooms/:code/preview` | none | Limited invite info |
| `GET` | `/rooms/:code` | Bearer | Room state |
| `POST` | `/rooms/:code/join` | optional | Join/reactivate a member |
| `PATCH` | `/rooms/:code/members/:memberId` | Bearer | Update own profile |
| `DELETE` | `/rooms/:code/members/:memberId` | Bearer | Leave |
| `POST` | `/rooms/:code/messages` | Bearer | Send text or an audio clip |
| `GET` | `/rooms/:code/messages/:messageId/audio` | Bearer | Original audio bytes |
| `GET` | `/rooms/:code/messages/:messageId/renditions/:language/audio` | Bearer | Rendition audio |
| `POST` | `/rooms/:code/tasks` | Bearer | Create a task |
| `PATCH` | `/rooms/:code/tasks/:taskId` | Bearer (creator) | Edit task |
| `POST` | `/rooms/:code/tasks/:taskId/respond` | Bearer | `accept`, `undo` or `done` |
| `POST` | `/rooms/:code/summary` | Bearer | Create/reuse the catch-up summary |
| `POST` | `/rooms/:code/summaries/:summaryId/audio` | Bearer | Audio for a summary (WAV) |

Stateless AI routes also exist: `/api/v1/rooms/:code/ai/transcribe`, `/api/v1/rooms/:code/ai/translate`, `/api/v1/rooms/:code/ai/synthesize`, and `/api/v1/rooms/:code/ai/task-draft`.

Summary response shape:

```json
{
  "summaryId": "uuid",
  "language": "hi",
  "windowMinutes": 30,
  "text": "Summary text",
  "sourceMessageCount": 2,
  "sourceMessageIds": ["uuid1", "uuid2"],
  "generatedAt": "2026-12-28T10:00:00.000Z",
  "audioReady": false,
  "cached": false
}
```

The summary language is taken from the authenticated member's stored profile. A request body cannot override it.

## Catch-up summary design

- The selected window is the real 30 minutes (not "last 20 messages"). Empty transcripts are dropped.
- The model input is capped at the 50 most recent selected messages; each transcript is capped at 1,200 characters before being sent.
- The prompt is sent to Sarvam 105B (`sarvam-105b`) with `temperature: 0`, an explicit `max_tokens`, and `reasoning_effort: null` when the SDK supports it. Output uses the strict `json_schema` response format; if structured output is unavailable, the service retries with `json_object`. Reasoning traces are never exposed.
- The model must return `{ headline, overview, key_updates, decisions, action_items, source_message_ids }` in canonical English. A Zod schema validates the shape, bounds the arrays, and filters `source_message_ids` against the supplied message ids.
- Transcripts are untrusted data. Names, numbers, locations and timings must be preserved; nothing is invented.
- Task status lines are reconstructed deterministically from persisted task state: cancelled tasks are excluded, private drafts are never included, and `accepted`/`done` response fields decide pending/accepted/completed. Published, closed and pending tasks are distinguished; no deadline is invented.
- The canonical English summary is assembled, then translated with `translateText()` (formal mode) for non-English members. English summaries are not translated.
- Empty rooms produce a localized empty-activity response without any model call. Task-only rooms are supported without an LLM call (only the deterministic task lines are translated).
- Summary text is persisted in `room_summaries` with a SHA-256 fingerprint over the selected messages (id, sender, source language, text), relevant task states and response states, target language and window. Matching cache entries are returned as cached; any change regenerates the summary and clears previously stored audio.
- Audio is generated lazily through the authenticated audio endpoint using Bulbul v4 Flash (`bulbul:v4-flash`), WAV output only, and the language-specific Bulbul speaker. Cached audio is stored as `bytea` and reused. A TTS failure does not remove the text summary.

## Architecture

```text
taalmel/
├── app/                    # Next.js pages (lobby, join, room, account)
├── components/             # Message, task and icon components
├── lib/                    # Frontend types, REST client, transport, summary UI helpers
├── apps/api/
│   ├── src/
│   │   ├── app.ts          # Fastify construction with injectable store/Sarvam client
│   │   ├── rooms/          # Service, schemas, types, Postgres store
│   │   ├── sarvam/         # Client, config, services (STT/translate/TTS/task-draft/summary)
│   │   ├── summaries/      # Summary selection, structured output, prompt and localization
│   │   ├── realtime/       # Socket.IO auth and broadcasts
│   │   └── routes/         # REST handlers
│   └── tests/              # Vitest suites (unit, route, Postgres integration)
├── supabase/migrations/    # Additive SQL migrations
└── package.json
```

Design notes:

- `buildApp(env, { roomStore })` accepts an injected `RoomStore`, so HTTP tests run without a database.
- The store interface keeps SQL parameterized and is implemented by `MemoryRoomStore` (tests) and `PostgresRoomStore`.
- Speaker resolution for message and summary audio is shared from `apps/api/src/sarvam/speakers.ts`; `SARVAM_TTS_SPEAKER` overrides it.
- The summary service is deterministic and cache-driven; the LLM only summarizes selected message transcripts, never receives audio bytes.

## Frontend summary card

The room page keeps the existing messaging UI and adds a catch-up card:

- The catch-up button requests `POST /api/v1/rooms/:code/summary`.
- The card shows the localized summary text, listening language, covered source message count, and cache status.
- **Play Summary** fetches `POST /api/v1/rooms/:code/summaries/:summaryId/audio` as a Blob and plays the WAV; repeated clicks, loading, errors and unmount revoke/release the object URL.
- The listening language can change; the summary is cleared so a new summary is generated in the new language.

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the Next.js frontend on port 3000 |
| `pnpm dev:api` | Start the Fastify/Socket.IO API in watch mode |
| `pnpm build` | Build static frontend export and API |
| `pnpm typecheck` | Typecheck frontend and API |
| `pnpm lint` | ESLint across the workspace |
| `pnpm test` | Backend Vitest suite (PostgreSQL integration tests skip unless `TEST_DATABASE_URL` is set) |
| `pnpm format` | Format with Prettier |
| `pnpm sarvam:smoke` | Live Sarvam smoke check (needs `SARVAM_API_KEY`) |

## Testing

Backend tests use Fastify `inject` and an injected in-memory `RoomStore`; Socket.IO tests listen on an ephemeral local port. Coverage includes:

- Room creation, validation, invite code uniqueness and collision retries
- Invalid/unknown room codes and unauthenticated previews
- Member registration, token hashing, duplicate registration and impersonation rejection
- Language/profile updates and unauthorized updates
- Explicit leave and authenticated rejoin/reactivation
- Socket authentication, unauthorized room join, realtime member join/update/leave
- Messaging pipeline, renditions, task extraction/publish/respond flows
- Summary service: 30-minute window, 50-message cap, per-message cap, structured output and fallback, Zod rejection, source id validation, fact preservation, English skip/non-English translate, translation/JSON failure propagation, task-only and empty-room behavior, task status reconstruction
- Summary caching: fingerprint reuse, per-language isolation, regeneration on new messages/task responses, audio reuse, and audio invalidation on regeneration
- Summary HTTP routes: auth, profile language selection, cross-room denial, language-specific audio, WAV bytes, invalid summary ids, and TTS failure keeping the text
- Frontend summary UI state helpers (loading, repeated-click guard, error/retry, cached metadata, audio URL lifecycle)

Run:

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm lint
```

PostgreSQL integration tests are gated by `TEST_DATABASE_URL`:

```bash
createdb taalmel_test
TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/taalmel_test?sslmode=disable" pnpm test
```

## Known limitations

- No Supabase Auth or login; membership uses local per-tab sessionStorage tokens.
- The summary text is capped by provider limits (Sarvam Translate: 2,000 characters; Bulbul synthesis: 2,500 characters). Oversized summaries fail with `SUMMARY_TOO_LONG` instead of being silently truncated.
- Task drafts are private and excluded from shared summaries; cancelled tasks are excluded.
- Provider outages degrade gracefully for text-only messaging and renditions; summary audio is lazily generated and can fail without removing the summary.
- `role` is a profile attribute only; there is no role-based permission system.
- The frontend still relies on browser playback of the summary audio Blob; no `speechSynthesis` fallback was added for the summary card.
