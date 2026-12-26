# Taalmel — Milestone 3: Real Room Connectivity

Multilingual voice coordination for event crews. This milestone implements real room creation, invite previews, member sessions, member persistence, and realtime room synchronization across devices.

Included:

- Next.js 15 / React 19 static-export frontend at the repository root
- Fastify 5 API in `apps/api`
- Socket.IO realtime delivery attached to the Fastify HTTP server
- Supabase PostgreSQL persistence through the minimal `pg` driver
- Room-scoped member sessions with SHA-256 token hashes stored server-side
- Room creation, preview, authenticated retrieval, join/reactivate, profile updates, explicit leave
- Realtime member join/update/leave broadcasts and full state snapshots on join/reconnect

Sarvam STT/translation/TTS/task-draft endpoints exist as stateless, authenticated AI routes (`/api/v1/rooms/:code/ai/*`), but the messaging pipeline is not wired yet: no audio uploads from the UI, no message/task persistence (RoomState always returns empty `messages`/`tasks`), no broadcast of messages, and no login/Supabase Auth. The frontend `sendMessage`, `updateTask`, and `respond` transport methods remain placeholders for a later milestone.

## Stack

- Next.js 15 (App Router, static export), React 19, TypeScript
- Fastify 5, Socket.IO 4
- PostgreSQL (Supabase-compatible) via `pg`
- Zod validation, Pino logging
- pnpm workspaces, Vitest, ESLint, Prettier

## Requirements

- Node.js 22.12 or newer
- pnpm 12 or newer
- PostgreSQL database (local PostgreSQL or a Supabase Postgres connection string)

## Quick start

1. Install dependencies:

```bash
pnpm install
```

2. Create environment files and fill in your database URL:

```bash
cp apps/api/.env.example apps/api/.env
cp .env.example .env
```

`apps/api/.env`:

```dotenv
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/taalmel?sslmode=disable
```

`.env` (frontend):

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:4000
```

3. Apply the additive database migration to your database:

```bash
psql "$DATABASE_URL" -f supabase/migrations/20261226000001_create_rooms.sql
```

If you use Supabase, you can also paste the contents of `supabase/migrations/20261226000001_create_rooms.sql` into the Supabase SQL editor. The migration only creates missing tables, indexes, constraints, and foreign keys; it never drops or truncates existing data.

4. Start the API (terminal 1):

```bash
pnpm dev:api
```

5. Start the frontend (terminal 2):

```bash
pnpm dev
```

Open `http://localhost:3000`, create a channel, then share the six-character invite code or `/join?room=CODE` link.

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

The timestamp is generated on every request. The health endpoint only reports that the API process is running; it does not check the database.

## Environment configuration

Backend configuration is validated with Zod in `apps/api/src/config/env.ts`. Invalid or missing configuration stops startup with a readable validation error. The server automatically loads `apps/api/.env` if present; process environment variables take precedence.

| Variable       | Values                                                       | Default                 | Purpose                                    |
| -------------- | ------------------------------------------------------------ | ----------------------- | ------------------------------------------ |
| `NODE_ENV`     | `development`, `test`, `production`                          | `development`           | Runtime environment                        |
| `HOST`         | Non-empty hostname or IP                                     | `0.0.0.0`               | API bind interface                         |
| `PORT`         | Integer from `1` to `65535`                                  | `4000`                  | API HTTP/Socket.IO port                    |
| `LOG_LEVEL`    | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` | `info`                  | Pino log level                             |
| `WEB_ORIGINS`  | Comma-separated HTTP(S) origins                              | `http://localhost:3000` | Allowed HTTP CORS and Socket.IO origins    |
| `DATABASE_URL` | `postgres://` or `postgresql://` URL                         | Required                | PostgreSQL connection string (server only) |
| `SARVAM_API_KEY`     | Non-empty string (empty = not configured)                 | Optional                | Sarvam provider key for the AI routes (server only)     |
| `SARVAM_TIMEOUT_SECONDS` | Integer ≥ 1                                             | `45`                    | Sarvam client timeout                                   |
| `SARVAM_MAX_RETRIES` | Integer ≥ 0                                                 | `2`                     | Sarvam SDK internal retries                             |

`WEB_ORIGINS` entries must be origins without paths, queries, fragments, or credentials. Entries are normalized before use. For Supabase, use the Supabase Postgres connection string; keep `sslmode` as required by your provider.

Frontend configuration is compiled into the static export:

| Variable              | Default                 | Purpose                                    |
| --------------------- | ----------------------- | ------------------------------------------ |
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | Public API/Socket.IO base URL for browsers |

`DATABASE_URL` is only read by the backend and is never exposed to the browser. `NEXT_PUBLIC_API_URL` must be reachable from the device/browser using the app (for example a LAN IP during phone testing or an HTTPS API URL in deployment).

## Database schema and migration

Migration: `supabase/migrations/20261226000001_create_rooms.sql`

### `rooms`

- `id uuid primary key default gen_random_uuid()`
- `code text not null unique` — six-character uppercase invite code, generated server-side with cryptographic randomness
- `name text not null` — 1–80 trimmed characters
- `created_at timestamptz not null default now()`

### `room_members`

- `room_id uuid not null references rooms(id) on delete cascade`
- `member_id text not null` — frontend `Member.id`
- `name text not null`
- `language text not null` — one of the 11 supported UI languages
- `role text not null` — `organizer` or `volunteer` (profile attribute, not an auth credential)
- `session_token_hash text not null unique` — SHA-256 hex hash only; raw tokens are never stored
- `joined_at timestamptz not null default now()`
- `updated_at timestamptz not null default now()`
- `left_at timestamptz null` — set on explicit leave; cleared on authenticated reactivation
- Primary key: `(room_id, member_id)`
- Partial index on active room members: `(room_id) where left_at is null`

Membership is soft-deleted with `left_at`; rows are retained and can be reactivated by the same member using the original session token.

## Authentication and membership model

- No Supabase Auth and no login system.
- On a new member registration, the backend generates a cryptographically random raw session token, returns it once in the join response, and stores only its SHA-256 hash in `room_members.session_token_hash`.
- The frontend stores the raw token together with the member profile in per-tab `sessionStorage` under `taalmel:session:<CODE>`.
- HTTP requests authenticate with `Authorization: Bearer <token>`.
- Socket.IO connections authenticate with the same token via `socket.handshake.auth.token`.
- A session is scoped to one room and one member. Supplying an existing `member_id` for a room requires the token previously issued for that membership.
- Reconnects and page refreshes reuse the stored tab session; they do not create duplicate members.
- Explicit leave marks `left_at` and removes the member from active state; an authenticated rejoin reactivates the same row and preserves member identity.
- Socket disconnects never delete or deactivate membership.

## REST API

Base path: `/api/v1`. Errors use the existing JSON shape:

```json
{
  "status": "error",
  "code": "ERROR_CODE",
  "message": "Human-readable message",
  "requestId": "resolved-request-id"
}
```

| Method   | Route                                   | Auth         | Request body                                | Success response                                                                                                     |
| -------- | --------------------------------------- | ------------ | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `POST`   | `/api/v1/rooms`                         | None         | `{ "name": string }`                        | `201 { "code": string, "name": string }`                                                                             |
| `GET`    | `/api/v1/rooms/:code/preview`           | None         | —                                           | `200 { "code": string, "name": string, "memberCount": number }`                                                      |
| `GET`    | `/api/v1/rooms/:code`                   | Bearer token | —                                           | `200 RoomState`                                                                                                      |
| `POST`   | `/api/v1/rooms/:code/join`              | Optional     | `Member` (`id`, `name`, `language`, `role`) | `200 { "member": Member, "token": string }` for new member; `200 { "member": Member }` for repeat/reactivated member |
| `PATCH`  | `/api/v1/rooms/:code/members/:memberId` | Bearer token | Partial `{ name?, language?, role? }`       | `200 { "member": Member }`                                                                                           |
| `DELETE` | `/api/v1/rooms/:code/members/:memberId` | Bearer token | —                                           | `200 { "memberId": string, "leftAt": string }`                                                                       |

Notes:

- Room codes are six uppercase alphanumeric characters, generated by the server with `crypto.randomBytes`; unique-constraint collisions are retried.
- `RoomState` has `{ code, name, members, messages, tasks }`; in Milestone 3, `messages` and `tasks` are always empty arrays.
- Preview returns only invite information and active member count; it never exposes member names or the participant list.
- Unknown well-formed room codes return `404 ROOM_NOT_FOUND`; malformed input returns `400 VALIDATION_ERROR`.
- Missing or invalid sessions return `401 UNAUTHENTICATED`; a valid session for another room or an attempt to modify another member returns `403 FORBIDDEN`.
- `PATCH` and `DELETE` only allow the authenticated member to act on their own `memberId`.
- Join authenticates existing members by their previously issued Bearer token; raw tokens are only returned for newly created sessions.

## Socket.IO contract

Socket.IO is attached to the Fastify HTTP server on the same host/port and CORS origins as HTTP.

### Client → Server

| Event       | Payload              | Behaviour                                                                                                                              |
| ----------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `room:join` | `{ "code": string }` | Requires an authenticated socket whose session belongs to that room. Joins the room channel and emits full authoritative `room:state`. |

### Server → Client

| Event            | Payload                                      | When                                                    |
| ---------------- | -------------------------------------------- | ------------------------------------------------------- |
| `room:state`     | `RoomState`                                  | On `room:join`, including after reconnect/rejoin        |
| `member:joined`  | `{ "member": Member, "state": RoomState }`   | New member registration or reactivation                 |
| `member:updated` | `{ "member": Member, "state": RoomState }`   | Authenticated member profile update                     |
| `member:left`    | `{ "memberId": string, "state": RoomState }` | Explicit leave                                          |
| `room:error`     | `{ "code": string, "message": string }`      | Invalid room join or member kicked after explicit leave |

Authentication runs in Socket.IO middleware before any room access using `socket.handshake.auth.token`. Socket disconnects leave membership untouched. On reconnection the client re-sends `room:join` and receives a fresh complete `RoomState`.

HTTP remains responsible for persistent operations. Socket.IO is used for realtime delivery of the resulting member events and state snapshots.

## Architecture

```text
taalmel/
├── app/
│   ├── account/page.tsx       # Local profile
│   ├── page.tsx               # Lobby: create via API, recent rooms, join by code
│   ├── join/page.tsx          # Preview, register/reactivate member, save tab session
│   └── room/page.tsx          # Load state, socket subscribe, language updates, leave
├── components/                # Existing UI components (message/task UI reserved)
├── lib/
│   ├── api.ts                 # Minimal REST client for rooms/members
│   ├── profile.ts             # Local profile, recent rooms, per-tab session+token
│   ├── transport.ts           # Real Transport over REST + Socket.IO
│   └── types.ts               # Shared frontend types
├── apps/api/
│   ├── src/
│   │   ├── app.ts             # Fastify construction with injected room store
│   │   ├── server.ts          # DB pool/store creation, startup, graceful shutdown
│   │   ├── config/env.ts      # Zod environment schema
│   │   ├── db/pool.ts         # pg Pool creation
│   │   ├── rooms/
│   │   │   ├── types.ts       # Backend room/member types + RoomStore contract
│   │   │   ├── schemas.ts     # Zod request/socket validation
│   │   │   ├── session.ts     # Secure codes, tokens, hashing, bearer parsing
│   │   │   ├── service.ts     # Room/member business rules
│   │   │   └── postgres-store.ts # Parameterized SQL store
│   │   ├── realtime/socket.ts # Socket.IO auth, rooms, broadcasts
│   │   ├── routes/rooms.ts    # REST route handlers
│   │   ├── routes/health.ts
│   │   ├── sarvam/            # Sarvam client/config/schemas/routes + STT/translate/TTS/task-draft services
│   │   ├── middleware/
│   │   ├── plugins/
│   │   └── errors/
│   ├── scripts/sarvam-smoke.ts # Live Sarvam smoke check (pnpm sarvam:smoke)
│   └── tests/
├── supabase/migrations/       # Additive SQL schema migration
├── package.json               # Frontend + workspace scripts
└── pnpm-workspace.yaml
```

Design notes:

- `buildApp(env, { roomStore })` requires an injected `RoomStore` and never creates a database pool itself, so HTTP tests run without an external database. `server.ts` creates the `pg` pool and `PostgresRoomStore`.
- The store interface keeps SQL parameterized and ready for future transactional features without introducing an ORM.
- `server.ts` is the only place that initializes the database connection; credentials are never sent to the frontend.
- Graceful shutdown disconnects Socket.IO clients, closes Socket.IO, ends the `pg` pool, and closes Fastify.
- The frontend preserves the existing pages, layout, styling, static export, and components. Only room connectivity and loading/error handling were wired; mock messaging remains unimplemented.

## Scripts

Run from the repository root:

| Command             | Description                                             |
| ------------------- | ------------------------------------------------------- |
| `pnpm dev`          | Start the Next.js frontend on port 3000                 |
| `pnpm dev:api`      | Start the Fastify/Socket.IO API in watch mode           |
| `pnpm build`        | Build static frontend export (`out/`) and API (`dist/`) |
| `pnpm build:web`    | Build Next.js static export only                        |
| `pnpm build:api`    | Compile API TypeScript only                             |
| `pnpm start:api`    | Run compiled API from `apps/api/dist`                   |
| `pnpm typecheck`    | Typecheck frontend and API                              |
| `pnpm lint`         | ESLint across the workspace                             |
| `pnpm format`       | Format with Prettier                                    |
| `pnpm format:check` | Verify formatting                                       |
| `pnpm test`         | Run backend Vitest suite                                |
| `pnpm test:api`     | Alias for `pnpm test`                                   |
| `pnpm sarvam:smoke` | Live Sarvam smoke check (needs `SARVAM_API_KEY`)        |

## Testing

Backend tests use Fastify `inject` and an injected in-memory `RoomStore` for HTTP tests; Socket.IO tests listen on an ephemeral local port. Coverage includes:

- Room creation, validation, invite code uniqueness and collision retries
- Invalid/unknown room codes and unauthenticated previews
- Authenticated room retrieval and unauthorized room access
- Member registration, token hashing, duplicate registration and impersonation rejection
- Language/profile updates and unauthorized updates
- Explicit leave and authenticated rejoin/reactivation
- Socket authentication, unauthorized room join, realtime member join/update/leave
- Disconnect/reconnect state restoration without deleting membership
- Existing foundation tests (environment, health, errors, CORS, request IDs, security, logging)

Run all default backend tests (PostgreSQL integration tests are skipped unless configured):

```bash
pnpm test
```

### PostgreSQL integration tests

Real PostgreSQL integration tests are gated by `TEST_DATABASE_URL` and use a fresh random schema inside that database, applying the migration there and dropping only that disposable schema afterward. Never point `TEST_DATABASE_URL` at production data.

```bash
createdb taalmel_test
TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/taalmel_test?sslmode=disable" pnpm test
```

## Verification and validation

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
pnpm dev:api
pnpm dev
```

Manual check: open the lobby in two browser sessions or devices, create a room in one, join the same invite code in the other, and verify both see the same member list and live language/leave updates without refreshing.

## Known limitations

- Messaging pipeline is not implemented: no UI audio uploads, no message/task persistence or broadcasts (`messages`/`tasks` are always empty), and no storage. The Sarvam AI routes work standalone (stateless request/response) but nothing connects Talk → transcribe → translate/TTS → persist → broadcast yet.
- The frontend `sendMessage`, `updateTask`, and `respond` transport methods are stable no-op placeholders.
- Member sessions are room-scoped and stored per tab in `sessionStorage`; there is no account recovery or server-side session revocation beyond explicit leave.
- `role` is a profile attribute only; there is no role-based permission system.

## Testing on two physical devices

For the acceptance check:

1. Apply the migration to a database reachable by the API.
2. Set `DATABASE_URL` in `apps/api/.env`.
3. Start the API on `HOST=0.0.0.0` and set `WEB_ORIGINS` to every frontend origin you will open, e.g. `http://localhost:3000,http://192.168.1.20:3000`.
4. Expose Next.js on your LAN (`pnpm dev -- -H 0.0.0.0`) or serve the static `out/` build.
5. Set `NEXT_PUBLIC_API_URL` to an address both phones can reach (e.g. `http://192.168.1.20:4000`), then start/build the frontend again because public Next.js env values are compiled in.
6. Open the frontend on both phones, create a channel on one, share the invite link/code, and join on the other.

Remaining blockers for physical-device testing are therefore deployment/network configuration, not missing code: the API and frontend must both be reachable from the phones, `NEXT_PUBLIC_API_URL` must be set to the device-reachable API origin before building the static export, `WEB_ORIGINS` must include the phone-visible frontend origin(s), and HTTPS deployments must not mix HTTPS frontend with an HTTP API (browser mixed-content blocking). No database credentials are exposed to the frontend.
