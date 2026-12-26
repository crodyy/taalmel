# Taalmel Backend Foundation

Backend foundation for **Taalmel**, a multilingual voice communication and coordination platform for event crews.

This milestone provides the Node.js API foundation only. It does not include Sarvam integration, speech processing, translation, authentication, persistence, Socket.IO, or audio uploads.

## Stack

- Node.js (ESM)
- Fastify
- TypeScript (strict)
- Zod
- Pino
- pnpm workspaces
- Vitest
- ESLint and Prettier

## Requirements

- Node.js 22.12 or newer
- pnpm 12 or newer

## Quick start

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
pnpm dev
```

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

The timestamp is generated on every request. The endpoint only reports that the API process is running; it does not check databases or other external services.

## Environment configuration

Configuration is loaded and validated centrally with Zod in `apps/api/src/config/env.ts` when the server starts. Invalid configuration stops startup with a readable validation error.

| Variable      | Values                                                       | Default                 | Purpose                 |
| ------------- | ------------------------------------------------------------ | ----------------------- | ----------------------- |
| `NODE_ENV`    | `development`, `test`, `production`                          | `development`           | Runtime environment     |
| `HOST`        | Non-empty hostname or IP                                     | `0.0.0.0`               | Interface to bind       |
| `PORT`        | Integer from `1` to `65535`                                  | `4000`                  | HTTP port               |
| `LOG_LEVEL`   | `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` | `info`                  | Pino log level          |
| `WEB_ORIGINS` | Comma-separated HTTP(S) origins                              | `http://localhost:3000` | Allowed browser origins |

`WEB_ORIGINS` entries must be origins without paths, queries, fragments, or credentials. Entries are normalized before use.

The server automatically reads `apps/api/.env` if present. Existing process environment variables take precedence over file values.

## API

### `GET /api/v1/health`

Returns HTTP `200` with:

```json
{
  "status": "ok",
  "service": "taalmel-api",
  "timestamp": "ISO-8601 timestamp"
}
```

## Architecture

The backend is organized as a modular monolith under `apps/api/src`:

```text
apps/api/src/
├── app.ts                 # Builds and configures the Fastify application
├── server.ts              # Process startup, environment loading, graceful shutdown
├── config/
│   ├── constants.ts       # Shared service constants
│   └── env.ts             # Zod environment schema and validation
├── routes/
│   └── health.ts          # Health route plugin
├── plugins/
│   └── security.ts        # Helmet security headers and CORS configuration
├── middleware/
│   ├── request-id.ts      # Request ID validation, generation and propagation
│   └── error-handler.ts   # Central not-found and error handlers
├── errors/
│   └── app-error.ts       # Application error type with HTTP status and code
└── lib/
    └── logger.ts          # Structured Pino logging and redaction
```

Application responsibilities are separated so future domain modules can be added without replacing the foundation:

- `buildApp(env)` creates an injectable Fastify instance without opening a port, which keeps tests independent of external services.
- Environment validation runs once at startup and produces a typed `Env` value.
- Request IDs accept a bounded `x-request-id` header containing letters, numbers, dots, underscores, or hyphens. Missing or invalid values are replaced with a UUID. The resolved ID is returned in the `x-request-id` response header, included in error responses, and used in request logs.
- Pino writes structured JSON logs and redacts request/response headers plus common credential fields. Redacted values are replaced with `[REDACTED]`.
- Helmet sets baseline security headers on all responses.
- CORS allows only configured origins and exposes `x-request-id`.
- Errors use a consistent JSON shape:

  ```json
  {
    "status": "error",
    "code": "ERROR_CODE",
    "message": "Human-readable message",
    "requestId": "resolved-request-id"
  }
  ```

  Unknown route handlers and unexpected errors return generic messages. Unexpected errors are logged with their original error details and never leaked to clients.

- `SIGINT` and `SIGTERM` trigger a graceful Fastify shutdown. A forced-exit timeout prevents shutdown from hanging indefinitely.

### Modular monolith layout

```text
taalmel/
├── apps/
│   └── api/
│       ├── src/
│       ├── tests/
│       ├── package.json
│       ├── tsconfig.json
│       ├── tsconfig.build.json
│       ├── vitest.config.ts
│       └── .env.example
├── packages/
│   └── shared/            # Reserved for future shared workspace packages
├── supabase/              # Reserved for future database migrations and policies
├── docs/
│   └── architecture/      # Reserved for architecture documentation
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── eslint.config.mjs
├── .prettierrc.json
└── .gitignore
```

`apps/api` is the only workspace package implemented in this milestone. The `packages/shared`, `supabase`, and `docs/architecture` directories are intentionally empty placeholders for later milestones.

## Scripts

Run commands from the repository root:

| Command             | Description                                         |
| ------------------- | --------------------------------------------------- |
| `pnpm dev`          | Start the API in watch mode with Pino JSON logs     |
| `pnpm build`        | Compile the API to `apps/api/dist`                  |
| `pnpm start`        | Run the compiled API                                |
| `pnpm typecheck`    | Run strict TypeScript checks without emitting files |
| `pnpm lint`         | Run ESLint across the workspace                     |
| `pnpm format`       | Format files with Prettier                          |
| `pnpm format:check` | Check formatting without changing files             |
| `pnpm test`         | Run all Vitest suites                               |

## Testing

Tests use Fastify's `inject` method, so they do not open network ports and do not depend on external services. Coverage includes:

- Environment defaults, parsing, normalization, and rejection cases
- Application initialization and clean shutdown
- Health endpoint payload and timestamp
- Central 404, validation, application, and unexpected error handling
- CORS allowed origins, rejected origins, preflight responses, and exposed headers
- Request ID generation, acceptance, replacement of invalid values, and error propagation
- Security headers
- Structured logging metadata and redaction of sensitive fields

Run the test suite with:

```bash
pnpm test
```

## Verification

```bash
pnpm install
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
pnpm dev
curl http://localhost:4000/api/v1/health
```

Stop the development server with `Ctrl+C`; it logs shutdown progress and exits cleanly.

## Known limitations

- This milestone has no external integrations, database, authentication, realtime transport, or media pipeline.
- The health endpoint is a process liveness check only.
- `packages/shared`, `supabase`, and `docs/architecture` are reserved for later work and contain no implementation.

## Scope boundaries

Not included in this milestone:

- Sarvam API integration
- Speech-to-text, translation, or text-to-speech
- Authentication or authorization
- Database schema or persistence
- Socket.IO or realtime delivery
- Audio recording, upload, or storage
- Business logic or frontend code
