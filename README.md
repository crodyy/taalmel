![Taalmel](public/banner.png)

# Taalmel

**Taalmel is a multilingual push-to-talk app for event crews.** Share an invite, speak or type in the room, and turn a spoken request into a task volunteers can accept — everyone hears it in their own listening language.

Built for the **Sarvam Year-End Hackathon** (Open Initiative). The whole voice pipeline — speech recognition, translation, speech synthesis, and the LLM behind task extraction and catch-up summaries — runs on **Sarvam AI** (see [Sarvam products used](#sarvam-products-used)).

## How it works

1. **Create a room** on the home page and share the invite link or the six-character channel code (`/join?room=CODE`).
2. **Join as a guest** — enter a display name, pick one listening language, no login or phone number. One profile per browser, one active room per guest; joining another room switches membership atomically.
3. **Hold to talk** — hold the button, speak, release to send. Or type in the composer instead. Each recording is transcribed once with Saaras (source language auto-detected, mixed-language utterances preserved).
4. **Everyone hears their own language** — the clip is translated and re-voiced only for the distinct listening languages currently needed in the room, and each listener auto-plays just their rendition after a one-time audio opt-in. One person holds the floor at a time; everyone sees who is speaking.
5. **Turn speech into work** — spoken requests become private task drafts for the organizer to review, publish, and track. Volunteers accept (one slot each, atomic capacity check), mark done, or the organizer closes/cancels.
6. **Catch up late** — **Catch me up** summarizes the last 30 minutes in your listening language (text + optional audio), with task status reconstructed from real task state. First-time joiners only ever see messages from their authorized join point.

If translation or synthesis fails, the speaker is notified, available text keeps its true-language label, and listeners get **Play original** as an explicit fallback. Text messaging keeps working when providers degrade.

## Features

- Guest rooms with invite links and six-character codes; no accounts, no passwords, no phone OTP
- Push-to-talk with server-side floor lease (one speaker at a time), auto-playback queue, room mute, replay
- Per-message renditions in the listener's language + voice preset (**Male**/**Female** preview in Settings, "My translated voice")
- Task drafts → publish → accept/undo/done → close, with private drafts and atomic volunteer capacity
- 30-minute AI catch-up summaries, cached per room/language, with lazy WAV audio
- 11 listening languages: Hindi, Bengali, Tamil, Telugu, Marathi, Gujarati, Kannada, Malayalam, Punjabi, Odia, English
- Realtime delivery over Socket.IO; room-scoped sessions with SHA-256 token hashes server-side
- Static frontend export + Fastify API; PostgreSQL persistence via additive SQL migrations

## Sarvam products used

All provider access goes through the official [`sarvamai`](https://www.npmjs.com/package/sarvamai) SDK (`^1.1.25`) in `apps/api/src/sarvam/`. Model IDs are centralized in `apps/api/src/sarvam/config.ts` — no raw model strings anywhere else.

| Sarvam product                             | Model ID              | What Taalmel uses it for                                                                           | Notes                                                                                                                                                                                             |
| ------------------------------------------ | --------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Saaras v4** (speech-to-text)             | `saaras:v4`           | Transcribes each voice clip once, `transcribe` mode                                                | Source language auto-detected (never guessed from listener prefs); supports keyterms for names/places; recordings capped at 15 s                                                                  |
| **Sarvam Translate**                       | `sarvam-translate:v1` | Default translation for messages, tasks, and summaries                                             | `formal` mode, 2,000 chars/request, covers all 22 scheduled Indian languages + English                                                                                                            |
| **Mayura v1** (conversational translation) | `mayura:v1`           | Colloquial translation for English ↔ Indian-language pairs when `conversational` style fits        | `modern-colloquial`, 1,000 chars/request; Indian↔Indian pairs fall back to Sarvam Translate                                                                                                       |
| **Bulbul v4 Flash** (text-to-speech)       | `bulbul:v4-flash`     | Voices every translated rendition + summary audio                                                  | WAV output only; per-language verified speaker catalog with Male/Female presets (`apps/api/src/sarvam/speakers.ts`); `SARVAM_TTS_SPEAKER` overrides                                               |
| **Sarvam 105B** (chat completions v2)      | `sarvam-105b`         | Two LLM jobs: (1) extracting task drafts from transcribed speech, (2) 30-minute catch-up summaries | Structured `json_schema` output with Zod validation, `temperature: 0`; transcripts treated as untrusted data (names/numbers never invented); empty rooms get a localized reply with no model call |

Language mapping: the UI's 11 language keys (`hi bn ta te mr gu kn ml pa or en`) map to Sarvam BCP-47 codes (`hi-IN … od-IN … en-IN`) — note Odia `or` → `od-IN` for Sarvam REST calls.

Running without a key: the API starts and all non-AI behavior (plus the full test suite) works with `SARVAM_API_KEY` unset; AI routes return `SARVAM_NOT_CONFIGURED` instead of calling the provider.

## Project structure

```text
taalmel/
├── app/                    # Next.js App Router pages (lobby, join, room, account)
├── components/             # Reusable UI (TalkBar, TaskCard, MessageItem, …)
├── lib/                    # Browser-side API client, transport, profile, summary helpers
├── public/                 # Static assets (logo, avatars)
├── apps/api/
│   ├── src/
│   │   ├── app.ts          # Fastify construction (injectable store + Sarvam client)
│   │   ├── rooms/          # Room/guest service, schemas, Postgres store
│   │   ├── sarvam/         # Client, config, speakers, STT/translate/TTS/task services
│   │   ├── summaries/      # 30-min summary selection, prompt, localization
│   │   ├── realtime/       # Socket.IO auth + broadcasts
│   │   └── routes/         # REST handlers
│   ├── scripts/            # sarvam-smoke.ts (live provider smoke check)
│   └── tests/              # Vitest suites (unit, route, realtime, pg integration)
├── packages/shared/        # Shared workspace package
└── supabase/migrations/    # 8 additive SQL migrations (rooms → tasks → summaries → guests/floor/voice)
```

Key docs: [PRD](docs/product/PRD.md) · [interface design](docs/product/DESIGN.md) · [developer README](docs/engineering/README.md) · [architecture](docs/engineering/ARCHITECTURE.md) · [API](docs/engineering/API.md) · [database](docs/engineering/DATABASE.md) · [auth & security](docs/engineering/AUTH-SECURITY.md) · [QA](docs/engineering/QA.md) · [summary reference](docs/engineering/SUMMARY.md) · [implementation handoff](docs/delivery/HANDOFF.md) · [demo storyboard](docs/delivery/DEMO.md)

## Prerequisites

- **Node.js 22.12+** and the **pnpm** version pinned in `package.json` (`12.28.0`)
- **PostgreSQL** (local Postgres or a Supabase Postgres connection string) for development
- A **Sarvam API subscription key** for live speech features (optional for UI/dev — see above)

## How to run

All commands run from this directory (the one containing `pnpm-workspace.yaml`).

**1. Install dependencies:**

```bash
pnpm install
```

**2. Create environment files:**

```bash
cp apps/api/.env.example apps/api/.env   # backend
cp .env.example .env                      # frontend
```

Backend (`apps/api/.env`) — set `DATABASE_URL`, and `SARVAM_API_KEY` for live speech:

| Variable                 | Default                  | Purpose                                       |
| ------------------------ | ------------------------ | --------------------------------------------- |
| `DATABASE_URL`           | _(required)_             | Postgres connection string — server-side only |
| `SARVAM_API_KEY`         | _(empty)_                | Enables all Sarvam provider calls             |
| `SARVAM_TIMEOUT_SECONDS` | `45`                     | Provider request timeout                      |
| `SARVAM_MAX_RETRIES`     | `2`                      | Provider retry count                          |
| `SARVAM_TTS_SPEAKER`     | _(per-language default)_ | Override Bulbul speaker for every language    |
| `WEB_ORIGINS`            | `http://localhost:3000`  | CORS allowlist (comma-separated)              |
| `HOST` / `PORT`          | `0.0.0.0` / `4000`       | API bind address and port                     |

Frontend (`.env`) — compiled into the static export, so rebuild after changing it:

| Variable                    | Default                 | Purpose                                                           |
| --------------------------- | ----------------------- | ----------------------------------------------------------------- |
| `NEXT_PUBLIC_API_URL`       | `http://localhost:4000` | Socket.IO origin (production: Render API URL)                     |
| `NEXT_PUBLIC_HTTP_BASE_URL` | _(same-origin)_         | HTTP API base (production: same-origin via Vercel `/api` rewrite) |

**3. Apply the database migrations in filename order:**

```bash
psql "$DATABASE_URL" -f supabase/migrations/20261226000001_create_rooms.sql
psql "$DATABASE_URL" -f supabase/migrations/20261227000001_create_messages.sql
psql "$DATABASE_URL" -f supabase/migrations/20261227000002_create_tasks.sql
psql "$DATABASE_URL" -f supabase/migrations/20261228000001_create_room_summaries.sql
psql "$DATABASE_URL" -f supabase/migrations/20261228000002_guest_sessions.sql
psql "$DATABASE_URL" -f supabase/migrations/20261228000003_slice2_floor_delivery.sql
psql "$DATABASE_URL" -f supabase/migrations/20261229000004_slice3_roles_voice.sql
psql "$DATABASE_URL" -f supabase/migrations/20261229000005_task_source_language.sql
```

All migrations are idempotent (`create table if not exists`, additive only).

**4. Start the API (terminal 1) and the frontend (terminal 2):**

```bash
pnpm dev:api   # Fastify + Socket.IO on http://localhost:4000
pnpm dev       # Next.js on http://localhost:3000
```

**5. Verify:**

```bash
curl http://localhost:4000/api/v1/health
# {"status":"ok","service":"taalmel-api",...}
```

Then open `http://localhost:3000`, create a channel, and join from a second browser session with the six-character invite code to see translation + realtime delivery end to end.

Live provider smoke check (needs `SARVAM_API_KEY`):

```bash
pnpm sarvam:smoke
```

## Scripts

| Command                             | Description                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm dev`                          | Next.js frontend on port 3000                                                              |
| `pnpm dev:api`                      | Fastify/Socket.IO API in watch mode on port 4000                                           |
| `pnpm build`                        | Static frontend export (`out/`) + compiled API (`apps/api/dist/`)                          |
| `pnpm start:api`                    | Run the compiled API server                                                                |
| `pnpm typecheck`                    | TypeScript checks for web + API                                                            |
| `pnpm lint`                         | ESLint across the workspace                                                                |
| `pnpm format` / `pnpm format:check` | Prettier write / check                                                                     |
| `pnpm test`                         | Backend Vitest suite (Postgres integration tests run only when `TEST_DATABASE_URL` is set) |
| `pnpm sarvam:smoke`                 | Live Sarvam smoke check (needs `SARVAM_API_KEY`)                                           |

Before submitting changes: `pnpm typecheck && pnpm lint && pnpm format:check && pnpm test && pnpm build`.

## Testing

- Backend: Vitest with Fastify `inject` + an in-memory `RoomStore` (no DB needed); Socket.IO tests use an ephemeral local port; Postgres integration tests are gated behind `TEST_DATABASE_URL`. Covers rooms, guest sessions, floor lease, messaging pipeline, renditions, task privacy/localization, summaries + caching, auth boundaries, and all five Sarvam services (mocked client).
- Frontend: Vitest suites for TalkBar, playback queue, room resolution, share cards, and summary UI helpers.
- Manual: verify room + realtime changes in two browser sessions; rehearse the [demo storyboard](docs/delivery/DEMO.md) on real phones where possible.

```bash
createdb taalmel_test
TEST_DATABASE_URL="postgresql://postgres:***@localhost:5432/taalmel_test?sslmode=disable" pnpm test
```

## Deployment

- **Frontend:** Vercel, static export (`out/`). Same-origin API calls go through the `/api` → `$RENDER_API_URL` rewrite in `vercel.json`; sockets connect directly to the Render URL with a 5-minute room-scoped credential issued after guest validation.
- **Backend:** Render (Fastify + Socket.IO), free tier sleeps when idle — the UI shows a "Waking up the server" state (see [interface design](docs/product/DESIGN.md)).
- No custom domain, no phone/OTP, no production data changes in this tree.

## Security

- `SARVAM_API_KEY` and `DATABASE_URL` live **server-side only** and are never exposed to the browser (see `apps/api/src/config/env.ts` — Zod-validated at startup; error messages redact secrets).
- `.env*` files are gitignored — only `.env.example` files are committed, with empty placeholder values. **No API keys or passwords are in this repo.**
- Room media/messages are served bearer-authenticated and scoped to eligible members (late-join boundary enforced in HTTP, sockets, and media endpoints).

## Repository guidelines

Short version of [AGENTS.md](AGENTS.md): run commands from the workspace root, keep workstreams separate, use existing components/helpers before adding new ones, and report exact checks, failures, skips, and assumptions. See the [implementation handoff](docs/delivery/HANDOFF.md) for current state and next steps.

## UI preview

![Room with a volunteer request, separate speaking and playback indicators](docs/delivery/entry-room.png)

![Crew profile with hanging badge, listening language, translated voice, recap, and device controls](docs/delivery/profile-settings.png)
