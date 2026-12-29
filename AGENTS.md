# Repository Guidelines

For the revised product, start with the [implementation handoff](docs/delivery/HANDOFF.md) and [developer guide](docs/engineering/README.md). Keep workstreams separate and report exact checks, failures, skipped cases, and assumptions.

## Project Structure

Taalmel is a multilingual voice coordination app. The Next.js App Router frontend lives in `app/`. Use `components/` for reusable UI, `lib/` for browser-side API, transport, and profile code, and `public/` for static assets. The Fastify and Socket.IO backend lives in `apps/api/src/`, with room logic in `rooms/` and AI integrations in `sarvam/`. API tests live in `apps/api/tests/`. Keep database schema changes in timestamped SQL files under `supabase/migrations/`.

## Build, Test, and Development

Run commands from the directory containing `pnpm-workspace.yaml`. Use Node.js 22.12 or newer and the pnpm version pinned in `package.json`.

- `pnpm install` installs workspace dependencies.
- `pnpm dev` serves the frontend on port 3000. Run `pnpm dev:api` in a second terminal for the API on port 4000.
- `pnpm build` creates the static frontend export in `out/` and compiles the API into `apps/api/dist/`.
- `pnpm typecheck`, `pnpm lint`, and `pnpm format:check` check types, ESLint rules, and Prettier formatting.
- `pnpm test` runs the API's Vitest suite once.

Copy both `.env.example` files to `.env` in their respective directories. Set `DATABASE_URL` in `apps/api/.env` and apply the SQL migrations in filename order to your development database. Keep database credentials and `SARVAM_API_KEY` server-side and out of Git.

## Coding Style

Use TypeScript and TSX with two-space indentation, single quotes, and semicolons. Use PascalCase for component files such as `TaskCard.tsx` and kebab-case for multiword API modules such as `request-id.ts`. Run `pnpm format` to apply Prettier formatting.

## Testing

Name API tests `*.test.ts`. For HTTP tests, reuse the test app helper and Fastify `inject`. Set `TEST_DATABASE_URL` to a disposable PostgreSQL database to include integration tests. Vitest has no configured coverage threshold. Verify room and realtime UI changes in two browser sessions.

## Commits and Pull Requests

Follow the history's short, descriptive subjects, such as `integrate Sarvam AI foundation`. In pull requests, summarize the change, list the checks you ran, and link any related issue. Include screenshots for visible UI changes and call out migration or environment changes.
