# Developer README

Use Node.js 22.12 or newer and the pnpm release pinned in the root package. From the repository root run `pnpm install`. Copy each `.env.example` to `.env` in its own directory. Set `DATABASE_URL` in `apps/api/.env` to a disposable development Postgres database and apply all SQL files in `supabase/migrations/` in filename order. Set `SARVAM_API_KEY` server-side for live speech tests.

Run `pnpm dev:api` and `pnpm dev` in separate terminals. The API defaults to port 4000 and the frontend to 3000. Set `WEB_ORIGINS` to the actual frontend origin and `NEXT_PUBLIC_API_URL` to the browser-reachable API. Rebuild the static frontend after changing its public API URL.

Check `/api/v1/health` for process health. Before submitting changes, run `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`, and `pnpm build`. The build emits the frontend to `out/` and compiles the API in `apps/api/dist/`. Use `pnpm start:api` for the compiled server.

- [Architecture](ARCHITECTURE.md), [database](DATABASE.md), and [API](API.md)
- [Implementation and agent handoff](../delivery/HANDOFF.md)
- [Authentication and security](AUTH-SECURITY.md)
- [Testing, QA, and debugging](QA.md)
- [Upstream summary implementation reference](SUMMARY.md)
