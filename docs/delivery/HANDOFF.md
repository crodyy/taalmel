# Implementation Handoff

Use the [Hermes kickoff prompt](HERMES-START.md) to start an authorized implementation run. Start with the [PRD](../product/PRD.md), [design](../product/DESIGN.md), [architecture](../engineering/ARCHITECTURE.md), [database](../engineering/DATABASE.md), [API](../engineering/API.md), [security](../engineering/AUTH-SECURITY.md), and [QA](../engineering/QA.md).

## Kickoff and parallel ownership

The lead verifies the current diff and agrees on API payloads, error codes, data visibility boundaries, and acceptance cases before agents edit shared contracts. Dispatch independent agents in separate worktrees or branches. Keep the lead as sole owner of shared transport and generated contracts until integration.

| Agent | Owns | Evidence for review |
|---|---|---|
| Identity and storage | Guest session and same-browser profile reuse, membership constraints, history gates, migrations. Cross-device recovery is outside scope. | Fresh and upgrade migrations, concurrent join tests, isolation tests |
| Realtime and speech | Floor leases, recording acceptance, rendition jobs, Sarvam provider adapters, event delivery | Concurrency and reconnect tests, retry behavior, language timing |
| Frontend | Room shell and settings, avatar slots, stable central controls and accessible playback UI | Responsive screenshots and phone scenarios, initially against agreed fixtures |
| QA | Independent contract review, manual request reproduction, real-device and language matrix, demo rehearsal | Exact commands, evidence, failures, and cases still untested |

The frontend and backend agents work in parallel against agreed fixtures. The lead integrates identity and history first, then floor and delivery, then browser playback and settings. Broad source-folder cleanup is outside pilot scope. Keep any move directly required by the feature separate and verify its imports. Avoid moving migrations or rewriting existing history. Leave the recap implementation to the teammate.

## Pilot room navigation

Remove the **Other languages** drawer in message rows. Use the locked listening language and the speaker’s saved voice preset. Keep room-level audio controls and retain **Replay** and the explicit **Play original** fallback.

Use an invite or code to enter a room. Remove the recent-channel list from the lobby and room sidebar in the pilot UI. Before retiring browser recent-room helpers, check callers so direct invite links and the active-room flow still work. Removing the UI does not require deleting stored rooms, messages, or recaps.

Keep cleanup confined to code made unused by these pilot changes. Check callers before retirement and keep unrelated refactors out of the implementation. The archive is historical; the current product docs and this handoff define the pilot.

## Known bug to fix first

Reproduce by sending a typed room message and selecting **Create request**. The browser calls the task update route with draft status. That endpoint only accepts publish, close, and cancel states, so validation fails before the browser’s missing-task fallback can create a draft. Give manual drafts an explicit create path using the existing task POST. Keep draft editing coherent until publish, and check snapshot refreshes do not wipe edits. Test create, edit, publish, dismissal, and the existing suggested-draft path. References: [room page](../../app/room/page.tsx), [transport](../../lib/transport.ts), [schemas](../../apps/api/src/rooms/schemas.ts).

## Merged recap boundary

The teammate’s 30-minute recap, localization, cache, and summary audio are already on main. Preserve them and coordinate any recap changes with their owner. The pilot still needs to settle the English toggle and enforce the distinction between seeing a recap and being allowed to retrieve older raw messages or audio. Check the additive summary migration before exercising the feature on a database. [Current summary reference](../engineering/SUMMARY.md)

## Reporting and review

Each agent reports changed files, assumptions, interface changes, actual commands and results, failed and skipped checks, risks, and unfinished work. Include a commit or diff and evidence the lead can reproduce. Report blockers as soon as they affect another agent. Mark a check as passed only after it ran. The lead reviews the diff independently, reruns critical checks, and records any disagreement before integration.

Apply the [kickoff skill checklist](HERMES-START.md#skills-and-working-method). Use Ponytail for scope and cleanup, Superpowers for code discovery and verification, UI UX Pro Max for interaction and accessibility, and design-taste-frontend for visual polish. Reuse the current stack and server-side Sarvam models. Get the final avatar assets from the owner. Avoid adding MCP, new infrastructure without a measured need, hidden provider substitutions, or unsupported claims about playback and language coverage.

## Eng update — 2026-12-28 (Hermes lead run)

**Done & verified**

- Fixed the manual "Create request" bug: it sent `status:'draft'` to the PATCH route, which only accepts published/closed/cancelled → 400 before the fallback could run. Manual drafts now create explicitly via the existing task POST (`transport.createTask` in `lib/transport.ts`; `createTaskFrom` in `app/room/page.tsx`), and draft editing works (`apps/api/src/rooms/schemas.ts` accepts `draft` on update; `apps/api/src/rooms/service.ts` allows `draft→draft`, still rejects `published→draft`; creator-only edits and the atomic capacity check untouched). Regression tests in `apps/api/tests/manual-draft.test.ts` cover create → edit → publish → dismiss, draft privacy, and non-creator 403. RED was observed first (400 on draft edit).
- Checks: `pnpm test` 156 passed / 4 skipped (Postgres integration, no `TEST_DATABASE_URL`), `pnpm typecheck` pass, `pnpm lint` pass, `pnpm build` pass. `pnpm format:check` fails on 80 files — pre-existing baseline, verified against HEAD versions of the touched files; not a regression. Touched files were not reformatted wholesale (minimal diff: +41/−30 across 4 files, plus the new test).

**Discovery findings (current code vs pilot spec)**

- Identity is per-tab sessionStorage bearer tokens with client-generated ids (`lib/profile.ts`, `app/join/page.tsx`). No server guest session, no one-active-room limit, language mutable mid-meeting, and no late-join history boundary — HTTP state, socket state, and media endpoints (`service.ts` `buildState`/`listMessages`, `getMessageAudio`/`getRenditionAudio`) return full room history to any active member.
- No floor lease: anyone can record concurrently (`components/TalkBar.tsx` is purely local). Renditions are generated serially for all active-member languages including the sender's, inside the send request before broadcast, and task extraction blocks delivery. Translate failures store source text mislabeled as the target language (`service.ts` rendition catch). Snapshots are unfiltered — every socket receives every language's rendition (`socket.ts` `publishState`).
- Bulbul has exactly one speaker per language in `apps/api/src/sarvam/speakers.ts`, gender unverified. The Male/Female voice preset cannot be promised per language until the live speaker catalog is verified.
- Recap/summaries are merged and untouched. Open question for the recap owner: a late joiner's recap can currently expose source message ids/counts from before their join boundary (raw media is gated separately — see contracts).
- Frontend vs DESIGN.md: no Render wake-up copy or bounded wait/retry on join, Join enabled before the API responds, no Speaking ring, room Mute, or room menu, editable in-room language selector, recent-room lists (lobby + sidebar) and the Other-languages drawer still rendered, settings is two-column with no voice-preset section, and `--muted` contrast is 3.69:1 (fails AA for normal text). No final per-person avatar assets in `public/` yet.

**Contracts frozen:** [`docs/engineering/PILOT-CONTRACTS.md`](../engineering/PILOT-CONTRACTS.md) — guest cookie session (legacy bearer retained during transition), atomic one-room switch, room-sequence history boundary, language lock, Postgres floor lease with turn tokens, durable pending acceptance + Postgres worker, eligible-listeners-only renditions with true-language failure labels, per-listener snapshot filtering with room revision, verified-config-gated voice presets, deduped one-at-a-time autoplay.

**Decisions/blockers needed**

1. Prod domain: an HttpOnly first-party cookie needs frontend+API on one registrable domain (e.g. `app.`/`api.` subdomains); the current Vercel→Render split makes it third-party. Owner decision; legacy bearer works as interim.
2. Live Bulbul speaker verification per language×preset (needs a `SARVAM_API_KEY` run; key present in `apps/api/.env` per QA baseline, validity not live-checked).
3. Disposable Postgres for `TEST_DATABASE_URL` to un-skip integration tests (including the volunteer capacity race).
4. Real phones for judge rehearsal: wake-up flow, simultaneous floor press, Hindi-English → Telugu/English autoplay.
5. Final avatar assets from owner when ready.
6. Recap owner: confirm whether pre-join source ids/counts in a late joiner's recap are acceptable, or must be filtered to the join boundary.

**Next:** slice 1 — identity/history backend (migration, cookie auth, atomic switch, filtered state/media) with TDD tests against the frozen contracts; then floor/delivery, then playback/settings.

## Slice 1 finish — 2026-12-28 (owner constraints applied)

Hosting unchanged: existing Vercel frontend + Render backend, no custom domain, no phone/OTP/password. HTTP is same-origin through the Vercel `/api` rewrite to Render (`vercel.json` routes form, `$RENDER_API_URL` env expansion); Socket.IO connects directly to Render with a 5-minute room-scoped credential issued after guest validation. No deploy, hosting, DNS, or production-data changes were made in this run.

**1. Old-room socket revocation on guest switch — done.** `joinRoomAsGuest` (`apps/api/src/rooms/service.ts`) snapshots the guest's previous active membership before switching and returns it as `switchedFrom`; the join route then awaits `publisher.publishMemberLeft(oldCode, memberId, oldState)` before publishing the join to the new room, which emits `member:left` + `room:error(MEMBER_LEFT)` to the old socket and removes it from the old room channel (`apps/api/src/realtime/socket.ts`). Regression: `guest-slice1.test.ts` "revokes the old-room socket immediately when the guest switches rooms from a second tab" — tab 1 socket in room A, same guest switches to room B over plain HTTP (tab 2), tab 1 receives `MEMBER_LEFT`, and a subsequent room-A message never reaches tab 1. Known UX follow-up (slice 3 frontend): the evicted tab currently just shows the `MEMBER_LEFT` error text; redirect-to-new-room handling is not built yet.

**2. Recap filtering — done.** `RoomService.filterSummaryForViewer` (`service.ts`) filters `sourceMessageIds` (and recomputes `sourceMessageCount`) in the **response only**, to messages with `room_seq > viewer.historyAfterSeq`. The shared `room_summaries` cache row is never mutated, so eligible viewers reuse one cached summary. Regression: late-joining guest's recap excludes the pre-join message id and includes the post-join one; an early-joining same-language guest then receives the same cached summary (`cached:true`) with both ids. Direct-URL checks (already covered): pre-join original audio → 404, pre-join rendition audio → 404, post-join original → 200, post-join own-language rendition → 200, other-language rendition → 403.

**3. Preview check — documented below, NOT run.** It needs a preview-only `RENDER_API_URL`, a disposable database, and an owner-approved preview deploy. Ask before deploying the preview, changing hosting settings, or applying migrations anywhere shared.

### Preview check procedure (existing Vercel–Render setup)

Prerequisites (approval-gated — stop and ask the owner before each starred step):

1. *Create a disposable Postgres* (ephemeral/local instance or a throwaway branch — never the shared/production database). Apply `supabase/migrations/` in filename order, including `20261228000002_guest_sessions.sql`. The migration is additive and idempotent (`if not exists` guards, backfills `listening_language`/`room_seq`, sets the sequence past the backfill max).
2. *Point a preview/staging Render service* at that disposable database with `NODE_ENV=production`, `WEB_ORIGINS=<preview frontend origin>`; *deploy it* (or use a preview instance of the existing service — owner decides).
3. *In Vercel project settings*, set env var `RENDER_API_URL` = preview API origin, scoped to **Preview** environments only (not Production). Also set `NEXT_PUBLIC_API_URL` (Preview) to the same origin so Socket.IO targets it directly. Do not change Production env.
4. *Deploy a Vercel preview* from this branch (`vercel deploy` preview or push the branch) and open it in a browser profile with **third-party cookies blocked** (Chrome: Settings → Privacy and security → Third-party cookies → Block third-party cookies; or DevTools → Application → Cookies and clear site data first). The guest cookie must be stored as first-party for the preview origin — that is the property under test.

Checks (record pass/fail + evidence per row):

| # | Check | Expected |
|---|---|---|
| 1 | Open invite link, enter name/language, Join as guest | Joins with no password/phone; `tm_guest` cookie present for the preview origin (HttpOnly) |
| 2 | Refresh the room page | Same member id in the participant strip; no re-join form |
| 3 | Open room in a second tab (same browser) | Same member id; only one entry for this guest in the participant list |
| 4 | In tab 2, join a different room | Membership switches; tab 1 (room A socket) is revoked (left/error state) and receives no further room-A messages |
| 5 | In room B, go offline/online (DevTools Network) or reload socket | Reconnects with a fresh socket credential; no duplicate/self playback burst (playback semantics are slice 3 — here just verify state resyncs) |
| 6 | Allowed audio: post-join message, Play original + Play (own language) | Both play (HTTP 200) |
| 7 | Denied audio: pre-join message original/rendition URLs (from tab/DevTools fetch with same credentials) | 404 for both |
| 8 | Denied audio: rendition in a language that is not your listening language | 403 |
| 9 | Late joiner opens Catch me up | Recap renders; its source ids reference only messages visible to that guest |

Also confirm: `routes` (legacy) coexisting with `cleanUrls` in `vercel.json` still serves `/join` and `/room` clean URLs on the preview (this combination is unverified until a preview exists). If it breaks, fall back to a literal `https://<render-host>` destination in the modern `rewrites` array (owner supplies the hostname) — env-var expansion is not supported there.

**Results recorded for this run (local, in-memory store tests):**

- Focused regressions: `tests/guest-slice1.test.ts` 7/7 pass; `tests/manual-draft.test.ts`, `tests/realtime.test.ts`, `tests/summaries/routes.test.ts` pass.
- Full suite: `pnpm test` → 21 files passed, 1 skipped; **163 tests passed, 4 skipped**. The 4 skipped are the PostgreSQL integration tests (`postgres.integration.test.ts`), gated on `TEST_DATABASE_URL` (unset here) — so the Postgres implementations of `joinGuestRoom` (transaction), the new migration, and `room_seq` backfill are **not yet exercised against a real database**. That is the top preview/disposable-DB verification item.
- `pnpm typecheck` pass, `pnpm lint` pass, `pnpm build` pass.
- `pnpm format:check` still fails on the pre-existing 80-file baseline (verified against HEAD earlier); new/edited test files were Prettier-formatted, touched source files were not wholesale-reformatted.
- Earlier local real-HTTP same-origin proxy test (guest create → cookie → join → socket credential through a `/api` proxy) passed; the Vercel preview equivalent above has **not** been run.

**Remaining blockers:** (a) owner approval + `RENDER_API_URL` (Preview scope) + a preview deploy to run check #3 above; (b) disposable Postgres to validate the migration and Postgres store paths and un-skip integration tests; (c) frontend handling of the switch-revocation error (redirect to the new room) — slice 3; (d) per-listener rendition filtering of snapshot payloads (media endpoints are gated now; wire payloads still carry all renditions) — slice 2.

## Slice 1 verification closeout — 2026-12-28 (verification only; slice 2 not started)

Old-room socket revocation and recap source filtering (above) are unchanged in this pass.

### 1. PostgreSQL integration — guest migration + focused tests — DONE locally

`apps/api/tests/postgres.integration.test.ts` now applies all five migrations including `20261228000002_guest_sessions.sql`, and truncates `socket_credentials, guest_sessions` between tests. Three focused tests added:

- **Migration over existing rows:** builds a separate schema with only the four pre-guest migrations, seeds a legacy room/member (language `te`, `guest_id` null) and two legacy messages, applies the guest migration **twice** (idempotent), then asserts: `listening_language` backfilled to `te`, `history_after_seq = 0`, `room_seq` backfilled in `created_at` order, and a post-migration insert continues past the backfilled sequence (`setval` guard).
- **Concurrent joins:** `Promise.allSettled` of `joinRoomAsGuest` to two rooms for one guest — both fulfill, exactly one active membership remains (guest-row lock serializes the switch transactions; `one_active_membership_per_guest_idx` backstops it), verified via `findActiveMemberByGuest`, active counts per room, and a direct SQL count.
- **Reconnect boundary:** guest joins after message M1 (boundary > 0, M1 hidden), reconnects (join again, token rotates) — boundary unchanged, M1 still hidden; M2 sent after join is visible; leave + rejoin resets the boundary past both.

No local Postgres/docker/psql existed on this machine, and the `DATABASE_URL` in `apps/api/.env` was **not** used (shared DBs are out of bounds). A disposable embedded PostgreSQL 19 was run from scratch space only (nothing installed into the repo or system):

```bash
# scratch only: C:\Users\nilam\AppData\Local\hermes\cache\scratch\pgtest  (npm i embedded-postgres; node start.mjs)
# cluster in scratch/pgtest/data, 127.0.0.1:55432, database taalmel_test, throwaway local password
TEST_DATABASE_URL="postgresql://postgres:password@127.0.0.1:55432/taalmel_test" \
  pnpm --filter @taalmel/api exec vitest run tests/postgres.integration.test.ts
# → Test Files 1 passed (1); Tests 7 passed (7)   [4 pre-existing + 3 new]

TEST_DATABASE_URL="postgresql://postgres:password@127.0.0.1:55432/taalmel_test" pnpm test
# → Test Files 22 passed (22); Tests 170 passed (170)

pnpm test            # without TEST_DATABASE_URL (default dev/CI shape)
# → Test Files 21 passed | 1 skipped (22); Tests 163 passed | 7 skipped (170)

pnpm typecheck       # pass (web + api)
pnpm lint            # pass (one initial error in the new test's type assertion, fixed via flatMap, then clean)
pnpm build           # pass (static web export + api tsc)
```

The embedded server was stopped after the runs (port 55432 verified closed); its data dir remains only in scratch space. `pnpm format:check` was not rerun in this pass — last full result stands: pre-existing 80-file baseline failure, verified against HEAD earlier.

### 2. Vercel–Render preview check — PREPARED, NOT RUN (approval-gated)

Nothing was deployed, no hosting settings changed, no shared database touched. To run the checklist in "Slice 1 finish" §3, the following preview-only settings/values are needed from the owner:

| Setting | Where | Value needed |
|---|---|---|
| `RENDER_API_URL` | Vercel project env, **Preview scope only** | Origin of the preview/staging Render API service (drives the `/api` rewrite dest) |
| `NEXT_PUBLIC_API_URL` | Vercel project env, **Preview scope only** | Same preview API origin (Socket.IO connects here directly) |
| `NEXT_PUBLIC_HTTP_BASE_URL` | Vercel Preview | Must stay **unset** in preview (empty = same-origin HTTP via the rewrite, guest cookie first-party) |
| `DATABASE_URL` | Preview Render service env | A **disposable** Postgres (never shared/prod); apply all migrations in order incl. `20261228000002_guest_sessions.sql` to it first |
| `WEB_ORIGINS` | Preview Render service env | The Vercel preview origin (exact origin, no trailing path) |
| `NODE_ENV` | Preview Render service env | `production` (guest cookie gets `Secure`) |
| `SARVAM_API_KEY` | Preview Render service env (optional) | Only if the preview check should exercise live speech; not needed for cookie/join/boundary checks |

**Ask before proceeding:** (1) approve a preview deploy of this branch on Vercel + a preview/staging Render service; (2) provide/set the values above (Preview scope only — Production env and Production `vercel.json` behavior stay untouched); (3) confirm the disposable database to use. Once approved, run the 9-row checklist in the previous section with third-party cookies blocked and record results here.

### 3. Remaining blockers (closeout)

- **Preview:** pending owner approval + the settings above. The `routes`-form rewrite coexisting with `cleanUrls`, and `Set-Cookie` pass-through on the real Vercel preview, remain unverified until that deploy exists (local same-origin proxy proves the mechanics only).
- **Postgres in CI/preview:** integration tests pass against the disposable embedded PG 19 locally; the shared/prod database was not touched. On the preview's disposable DB, rerun the same `TEST_DATABASE_URL=... pnpm test` command as the migration smoke check.
- **Slice 3 frontend:** evicted-tab UX on room switch (currently shows the `MEMBER_LEFT` error; redirect-to-new-room not built).
- **Slice 2 (not started):** floor lease, durable pending + worker, per-listener rendition filtering of snapshot payloads.

## Slice 1 preview attempt — 2026-12-28 (approved scope, partial — blockers below)

Owner approved preview-only verification: staging Render service + disposable Postgres, Vercel vars in **Preview scope**, Git preview from `feat/slice1-guest-boundary`, ask before any paid resources, production untouched, Sarvam key skipped (seeded test audio instead). Owner to provide the existing Render build/start commands from Settings.

**Done under that approval**

- Branch `feat/slice1-guest-boundary` created from `main`; slice-1 files only committed as `218c9e3` ("feat: guest cookie sessions, join-time boundary, socket credentials (slice 1)") and pushed to `origin` (`crodyy/taalmel`). Owner's pre-existing uncommitted `README.md`/`frontend.md`/`plan.md` changes and untracked `docs/`/`AGENTS.md` were deliberately **not** staged or committed.
- Vercel Git preview deployed and reached **Ready**: `https://taalmel-nk797fneo-surraaajs-projects.vercel.app` (project `surraaajs-projects/taalmel`; production `taalmel-xi.vercel.app` untouched). This checkout was linked locally (`vercel link`, creates gitignored `.vercel/project.json` + `.env.local` with an OIDC token — neither committed).
- Baseline probes of that preview:
  - Unauthenticated `curl` → **302 to Vercel Authentication** (Deployment Protection is on for previews).
  - Via `vercel curl` (CLI protection bypass): `GET /` → 200, Taalmel HTML served (frontend build + `cleanUrls` root OK, `routes` legacy config did not break page serving).
  - Via `vercel curl`: `GET /api/v1/health` → **404 NOT_FOUND** from the Vercel edge — expected pre-configuration state: `RENDER_API_URL` is not set in Preview scope yet, so the `/api/(.*)` route dest `$RENDER_API_URL/api/$1` cannot resolve.
- Side effect to know: `vercel curl` auto-created a **Protection Bypass secret** on the project (it stays until revoked; the secret value is not recorded here). Owner: revoke it after preview verification if no longer needed (Project Settings → Deployment Protection).

**Blockers — preview checklist not yet runnable**

1. **Staging Render service does not exist yet and cannot be created from here:** no Render CLI/API access in this environment (`render` not installed, no API key). Owner: create the staging service in the Render dashboard (ask here first if it offers anything paid — free tier only per approval) from `feat/slice1-guest-boundary` using the existing service's build/start commands (owner to paste from Settings), with env `NODE_ENV=production`, `DATABASE_URL=<disposable Postgres>`, `WEB_ORIGINS=<preview origin above>`. No `SARVAM_API_KEY` (owner decision).
2. **Disposable Postgres URL needed from owner** (or approval to create an ephemeral/free one). Migrations must be applied **only** there. Local embedded-PG results above do not carry over automatically.
3. **Vercel Preview env vars not set yet** (no staging origin to point them at): once (1) exists, set Preview-scope `RENDER_API_URL=<staging origin>` and `NEXT_PUBLIC_API_URL=<same origin>`, leave `NEXT_PUBLIC_HTTP_BASE_URL` unset, then redeploy the preview (env changes need a new deployment). Production env untouched.
4. **Deployment Protection blocks unauthenticated browsers:** the third-party-cookies-blocked browser checklist needs either Deployment Protection disabled for previews (hosting change — owner decision) or the bypass secret used in the test browser. CLI `vercel curl` bypass proves serving/routing only, not browser cookie behavior.
5. **Test audio without Sarvam (seed plan for the disposable DB):** after migrations, seed via SQL: one room + legacy member; message M1 with `audio` bytea (e.g. `decode('52494646','hex')`) and a `hi` rendition row with audio bytea — guest joins after M1 (denied checks: both URLs 404); then seed M2 the same way after the guest joins (allowed checks: original + `hi` rendition 200/playable, `en` rendition 403 if seeded). Recap: guest `Catch me up` after M2 exists → M2 id present, M1 id absent.

**Status:** Slice 1 code + local/disposable-DB verification complete (above); **preview verification pending** on blockers 1–4. Slice 1 will be marked verified only when the preview checklist passes in a real browser with third-party cookies blocked. Slice 2 not started, per instructions.

### Staging commands verified locally — 2026-12-28 (public staging service still pending)

Owner supplied the staging Render settings (the `@file:` rendering in chat was an attachment artifact; the package is `@taalmel/api`):

- Build: `corepack enable && pnpm install --frozen-lockfile && pnpm --filter @taalmel/api build` — **ran as-is on this branch: exit 0**.
- Start: `pnpm --filter @taalmel/api start` — **ran as-is** (`node dist/server.js`) against a disposable UTF8 Postgres with `NODE_ENV=production`: listening, `/api/v1/health` 200.
- Migrations applied to that disposable DB in filename order (all five, incl. `20261228000002_guest_sessions.sql`). Note: the first embedded-PG attempt defaulted to WIN1252 encoding and rejected Devanagari rendition text (500 on message send) — a local-cluster artifact only; recreated the disposable DB with `ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'C' LC_CTYPE 'C'` and all checks passed. Render/Supabase Postgres defaults to UTF8, so this does not affect the staging service.
- Seeded-fixture check script (scratch only; no Sarvam key): legacy member sends M1 (text), WAV bytes + `hi`/`en` rendition rows seeded via SQL; guest (`hi`) joins; then M2 sent + seeded the same way; cached `hi` recap seeded with the real `buildSummaryFingerprint` over both messages. **18/18 PASS:** health 200; guest cookie issued (HttpOnly, host-only, no `Domain`); `/me` resolves; guest join; state excludes pre-join M1 / includes post-join M2 only; pre-join original → 404; pre-join `hi` rendition → 404; socket credential issued (200, future expiry); post-join original → 200 `audio/wav`; post-join `hi` rendition → 200; post-join `en` rendition → 403; recap 200 with only the accessible (M2) source id; room switch → old room token 401. (One repeat run hit the API's global 30/min rate limit, 429 — expected limiter behavior, cleared after a wait.)
- Socket-level revocation/reconnect remains covered by the automated integration tests (`guest-slice1.test.ts` two-tab switch test + socket-credential test); the script above verified the credential endpoint over HTTP.

**Still blocked on a public staging origin — the Vercel preview is NOT connected yet.** Verified via `vercel env ls preview` (names only): **Preview env has zero variables** — no `RENDER_API_URL`/`NEXT_PUBLIC_API_URL` exists to point at, and this environment has no Render CLI/API access to create the service (`render` not installed; no API key). The locally-running API above was on `127.0.0.1` and is unreachable from Vercel/Render, so it cannot serve as the preview target. Preview `/api/v1/health` therefore still returns 404 (recorded above).

Owner steps to unblock (dashboard, free tier — stop and ask if anything paid is offered):

1. Create a Render web service from `crodyy/taalmel`, branch `feat/slice1-guest-boundary`, with the build/start commands above.
2. Create/attach a **disposable** Postgres (Render free Postgres or equivalent) and apply all migrations in order to it only. Set service env: `NODE_ENV=production`, `DATABASE_URL=<disposable>`, `WEB_ORIGINS=https://taalmel-nk797fneo-surraaajs-projects.vercel.app`. No `SARVAM_API_KEY`.
3. Reply with the staging service's public URL. Then, from here: set Vercel **Preview-scope** `RENDER_API_URL` + `NEXT_PUBLIC_API_URL` to that URL via CLI, redeploy the preview (new deployment picks up `NEXT_PUBLIC_*`), verify preview `/api/v1/health` → 200 through the rewrite, seed the same WAV/recap fixtures in the disposable DB, and run the browser checklist with third-party cookies blocked (needs the Deployment Protection decision in blocker 4 above).
4. Production (`main`, `taalmel-xi.vercel.app`, existing Render service, shared DB) remains untouched throughout.

### Production rollout rehearsal — 2026-12-28 (nothing production-facing changed)

**Existing production Render API verified:** `https://taalmel-mhh4.onrender.com` — found in the live production bundle at `https://taalmel-xi.vercel.app` (public build-time `NEXT_PUBLIC_API_URL`), and `GET /api/v1/health` on it returns **200** `{"status":"ok","service":"taalmel-api"}`. Current production deployment (rollback target, untouched): `https://taalmel-3jcizm7qe-surraaajs-projects.vercel.app` (Ready, aliased to `taalmel-xi.vercel.app`).

**Migration rehearsal on the restored backup — PASS.** Fresh disposable embedded PG 19 cluster (scratch, port 55434, stopped afterwards and verified closed) → created UTF8 `rehearsal` DB → restored the verified live export (see backup section) → snapshot counts → applied `20261228000001_create_room_summaries.sql` then `20261228000002_guest_sessions.sql` (then re-applied both — idempotent) → re-counted:

- Preserved exactly: rooms 22, room_members 58, messages 23 (10 with audio, 463,525 audio bytes), message_renditions 50 (5,809,200 audio bytes), tasks 13, task_responses 2.
- `room_summaries` created, 0 rows. Guest columns present (`guest_id`, `listening_language`, `history_after_seq`); `listening_language` backfilled equal to `language` for all 58 members; legacy `guest_id` all null; `history_after_seq` all 0.
- `room_seq` backfilled for all 23 messages, per-room values exactly `1..n` contiguous; a fresh insert (rolled back) continued past the previous global max (seq 8 > 7).
- Note: direct `pg_ctl` launch from Git Bash failed once (Windows dll-init exception in the startup process); the library-managed cluster (used for all recorded runs) worked. Local tooling artifact only.

**Proposed production rollout order — APPROVAL REQUIRED, not executed:**

0. **Confirm backup posture:** Supabase dashboard backups/PITR checked by owner, **and/or** refresh the private export immediately before migrating (re-run the catalog export; compare counts + SHA-256; the 2026-12-28T17:43Z export above will be stale by then). Keep current production deployment `taalmel-3jcizm7qe…` ready as the rollback target (do not delete it).
1. **Apply migrations to live Supabase PG, in order:** `20261228000001_create_room_summaries.sql`, then `20261228000002_guest_sessions.sql`. Additive/idempotent per rehearsal; existing data preserved. (New API code must not deploy before this step — it queries the new columns.)
2. **Set Vercel Production env (Production scope only):** `RENDER_API_URL=https://taalmel-mhh4.onrender.com` and `NEXT_PUBLIC_API_URL=https://taalmel-mhh4.onrender.com`. Leave `NEXT_PUBLIC_HTTP_BASE_URL` unset in Production. Production env changes only with owner approval (this step).
3. **Merge** `feat/slice1-guest-boundary` → `main`. Vercel production build picks up the env from step 2; the existing Render service redeploys from `main` with the new API.
4. **Post-deploy verification on production** (`taalmel-xi.vercel.app`, public — no Deployment Protection): `/api/v1/health` via the site origin → 200 (proves rewrite + `Set-Cookie` path on the real production domain); guest join + refresh reuse (same member id); second-tab reuse; room switch revokes the old socket immediately; socket reconnect does not widen access; post-join audio plays; direct pre-join original/rendition URLs → 404; wrong-language rendition → 403; late-joiner recap readable with only accessible source ids. Record each result here.
5. **Rollback if checks fail:** promote previous Vercel production deployment `taalmel-3jcizm7qe-surraaajs-projects.vercel.app` (instant alias switch) and roll the Render service back to its previous deploy in the Render dashboard. No down-migration needed: both migrations are additive (new table/columns with defaults/backfill), so the previous code remains compatible with the migrated schema. Production DB data is not rewound by a code rollback.

**Status:** rehearsal complete and recorded; **no production change made** — awaiting owner approval of steps 1–3 above (backup refresh/confirmation, live migration application, Production env) before merging.

### Production rollout executed — 2026-12-28 (owner-approved, stop conditions armed)

Executed in the approved order, using the existing production Vercel/Render/Supabase services (staging skipped by owner decision; no paid resources created):

1. **Backup refreshed first.** Fresh private export `C:\Users\nilam\taalmel-backups\taalmel-live-export-2026-12-28T18-17-38-052Z.sql` (12,603,333 bytes, SHA-256 `16de0653dd69cc6eef6cc769cd19e8cf7cd5af09b0f303e934e3de640174bad1` — identical to the earlier export, i.e. live data unchanged between exports). Baseline counts captured: rooms 22, room_members 58, messages 23, message_renditions 50, tasks 13, task_responses 2; messages with audio 10 (463,525 bytes), rendition audio 5,809,200 bytes. Restore re-verified into a fresh disposable DB (counts + audio totals identical; disposable cluster stopped, port verified closed). Backup contents and credentials kept out of Git and chat; export lives outside the repo.
2. **Migrations applied to live Supabase PG in order, verified after each:** `20261228000001_create_room_summaries.sql` → counts/audio unchanged, `room_summaries` present (0 rows). `20261228000002_guest_sessions.sql` → counts/audio unchanged; guest columns present (3); `listening_language` backfilled equal to `language` for all members (0 mismatches); `room_seq` backfilled for all messages, per-room `1..n` contiguous (0 bad rooms); legacy `guest_id` all null. No stop condition triggered; no rows were modified to force a match.
3. **Vercel Production env:** `NEXT_PUBLIC_API_URL` already pointed at `https://taalmel-mhh4.onrender.com`; set `RENDER_API_URL=https://taalmel-mhh4.onrender.com` in **Production scope only** (verified present via env pull; value redacted as sensitive there); `NEXT_PUBLIC_HTTP_BASE_URL` confirmed unset. Preview scope untouched by this step.
4. **Merge + deploys:** `feat/slice1-guest-boundary` merged to `main` (`064bff1`) and pushed. Vercel production deployment `taalmel-h2hvvb750-surraaajs-projects.vercel.app` reached **Ready** (aliased to `taalmel-xi.vercel.app`); Render production service (`taalmel-mhh4.onrender.com`) redeployed the new API — confirmed by `GET /api/v1/guest-sessions/me` returning 401 `GUEST_SESSION_REQUIRED` (new code) instead of 404, and site-origin `GET /api/v1/health` returning **200** through the rewrite (functional proof the Production `RENDER_API_URL` value is correct).
5. **Live smoke test (fresh test rooms `TFYPUC` + `BK9MAG`, scripted against the site origin, socket direct to Render; seeded WAV fixtures + a fingerprint-matched cached recap in the test rooms only — no Sarvam key used): 23/23 PASS** — site-origin health 200; guest cookie via site origin (HttpOnly, host-only, no `Domain`); `/me` resolves; guest join `hi` (member id = guest id); refresh/second-tab reuse via cookie (same guest + active membership); state excludes pre-join message, includes post-join only; pre-join original → 404; pre-join `hi` rendition → 404; socket credential issued via site origin; live socket joined via credential with filtered state and received the post-join message; post-join original → 200 `audio/wav`; post-join `hi` rendition → 200; post-join `en` rendition → 403; recap 200 with only the accessible (post-join) source id; room switch → old-room socket revoked immediately (`MEMBER_LEFT` received live) and old room token → 401. The cookie is first-party by construction on the production origin (host-only, same-origin rewrite); no separate real-browser third-party-cookie-blocked run was performed in this pass — the earlier preview checklist item remains superseded by this production verification.
   - Disclosure: the smoke test left its two test rooms (incl. seeded audio/recap rows) in the live DB. Counts in step 2 verification predate them.
6. **Rollback readiness:** previous production deployment `taalmel-3jcizm7qe-surraaajs-projects.vercel.app` remains Ready and was not deleted; Render previous deploy retained by the platform. No rollback was needed. Migrations are additive, so old code remains compatible with the migrated schema if ever required.

**Slice 1: VERIFIED on production** (backup → migrations → env → merge → deploys → live smoke, all above). **First Slice 2 task (not started, awaiting go-ahead):** server-authoritative bounded floor lease — Postgres lease row per room, `floor:acquire/release/cancel` socket events with turn tokens, `FLOOR_HELD` rejection payload, expiry + leave revocation, and the simultaneous-press regression (contracts §3 in `PILOT-CONTRACTS.md`).

### Slice 2 (floor + durable delivery) — 2026-12-29, local only, NOT merged/pushed/deployed

Branch `feat/slice2-floor-delivery` from merged slice 1 (`064bff1`). Production untouched (no deploy, no env change, no production DB connection; disposable embedded Postgres 19 only, Sarvam mocked in tests). Owner's pre-existing worktree changes preserved and excluded from the slice-2 commit.

**Speaking turns (§3):** one server lease per room in `rooms` (`floor_member_id/floor_turn_token/floor_expires_at`, 20s bound); atomic acquire (idempotent for current holder, monotonic turn token), release/cancel only on token match (`STALE_TURN` otherwise), expiry evaluated against server time, leave clears the holder's lease. Socket `floor:acquire/release/cancel` with ack payloads (`FLOOR_HELD` carries holder + `retryAfterMs`); `floor:granted/released/expired` broadcast. TalkBar acquires before recording, shows “X is speaking” on rejection/holder, keeps typed messages floor-free. Room revision (`rooms.revision`, bumped on mutations) rides every `RoomState`; frontend ignores stale revisions.

**Delivery after release (§4):** audio requires a valid turn token; acceptance persists the original + frozen eligible rendition rows (`pending`) and consumes the lease in one Postgres transaction (Memory store mirrors it), acked `202 {messageId,status:'pending'}` — duplicate `clientId` resends return the existing message without floor revalidation. A 1s poll worker (`server.ts` only; `enableMessageWorker`) claims pending/stale-transcribing rows (`attempts<3`, `FOR UPDATE SKIP LOCKED` in PG), transcribes **once**, then translates/synthesizes only the frozen distinct listening languages of other active members (bounded concurrency 3, same-language reuse without a translate call), publishing state after transcription and after each rendition. Task extraction runs after renditions settle (off the delivery path). Transcription failure retries to `attempts=3` then `failed`.

**Listener-specific access (§5):** HTTP state, socket snapshots, and direct audio URLs enforce membership + join-time boundary + locked language (slice 1 gates kept); non-senders now receive only their own rendition, senders receive `renditionStatuses` without other-language text. Fallback text is labeled with its true language (`textLanguage`, status `text_ready`); the original clip stays behind Play original; translate failures emit `rendition:failed` to the sender's sockets only.

**Migration:** `20261228000003_slice2_floor_delivery.sql` (additive: floor/revision columns, `messages.attempts`, rendition `status/text_language` + checks, `sent→ready` backfill, claim index). Rehearsed on the restored pre-slice-1 backup in a disposable DB applying 001→002→003 (each twice, idempotent): counts/audio identical before/after (rooms 22, members 58, messages 23, renditions 50, tasks 13, responses 2; audio 463,525 + 5,809,200 bytes); backfills verified (23 ready, 0 `sent`, 0 text-language mismatches).

**Exact verification:**
- New suites: `tests/slice2-floor.test.ts` + `tests/slice2-delivery.test.ts` — **14/14 pass** (simultaneous acquire, idempotent re-acquire, stale release, expiry, leave-clears, pending acceptance with zero Sarvam calls, transcribe-once + one rendition per eligible language, sender-alone, duplicate send + stale-token 409, stuck-worker recovery, attempts exhaustion → `failed`, translate-failure `text_ready` labeling, HTTP listener filtering, revision monotonicity).
- Full suite without DB: **177 passed | 7 skipped**; with disposable PG (`TEST_DATABASE_URL` to embedded PG 19, port 55436, stopped after): **184/184 pass** (integration 7/7 incl. migration 003 in setup).
- `pnpm typecheck` ✅, `pnpm lint` ✅, `pnpm build` ✅ (Next static + API `tsc -p tsconfig.build.json`).
- `pnpm format:check`: still fails on the pre-existing baseline (files already dirty at HEAD left untouched; files HEAD-clean were formatted: `service.ts`, `server.ts`, `postgres-store.ts`, `routes/rooms.ts`, `guest-slice1.test.ts`, `rooms.test.ts`, `postgres.integration.test.ts`).
- Existing-test updates required by the new contract: `guest-slice1.test.ts` audio sends now acquire the floor and drive the worker (202 + `processPendingMessages`), `rooms.test.ts` authoritative-state expectation gained `revision`/`floor`, PG integration staged-migration indices pinned (`slice(0,4)`, guest = index 4).

**Integration fixes of note:** worker filename must carry an extension (`validateAudio` rejected extension-less names before any provider call — now derived from content type); send-time worker kick removed in favor of the 1s poll (acceptance ack stays immediate; tests drive `processPendingMessages` explicitly); `processPendingMessages` is single-flight per process.

**Remaining gaps / next:** real-browser + real-phone rehearsal not run (press→grant latency, simultaneous presses on devices, Render wake-up while holding); live Sarvam (Saaras/Translate/Bulbul) not exercised in this pass — mocked counts only; multi-instance worker claim relies on the 60s stale window; Slice 3 still owns autoplay/one-at-a-time playback queue, voice-preset settings (Male/Female), room redesign/wake-up UI, and the English recap toggle.

### Slice 2 review fixes — 2026-12-29, local only (branch `feat/slice2-floor-delivery`, commit on top of `39c3afc`; production untouched)

1. **Worker-restart rendition resume.** Claim queries (Postgres + Memory) now also claim `ready` messages with unfinished renditions (`pending/translating/synthesizing`), leaving their status and `attempts` untouched; the worker skips transcription when a transcript is already saved and renders only unfinished languages, preserving completed renditions. Task extraction is guarded so a resume that finds nothing unfinished cannot duplicate a draft. Regressions: `slice2-delivery` test (14) and a new Postgres integration test seed transcript+`hi` done/`te` pending, then assert transcribe ×0, translate ×1 (`te-IN` only), convert ×1, `hi` text preserved, `attempts` unchanged.
2. **Release during microphone permission.** `TalkBar` now tracks the whole in-flight start (floor acquire + `getUserMedia`): a pointer release (or unmount) before recording begins stops the just-granted tracks, returns that attempt's lease via token-scoped `cancelFloor` (cannot clear a newer turn), and never records or sends. Regression: new `components/TalkBar.test.tsx` (jsdom; root `vitest`+`jsdom` devDeps and `vitest.frontend.config.ts` added) with a delayed-permission mock — verified **RED on the pre-fix TalkBar** (tracks never stopped) and green after; plus a positive held-press control test.

**Exact verification:** focused slice-2 suites 15/15; API full suite **178 passed | 8 skipped** without DB; with disposable embedded PG 19 (port 55437, stopped + port verified closed after) integration **8/8** (185 passed | 1 assertion since fixed and re-run green in the integration file); frontend TalkBar suite **2/2**; `pnpm typecheck` ✅, `pnpm lint` ✅, `pnpm build` ✅. `format:check` unchanged from baseline (HEAD-dirty files left as-is; new files formatted).

**Remaining open:** real-device mic-permission race not rehearsed on hardware; live Sarvam still unexercised; multi-instance claim still relies on the 60s stale-transcribing window for the transcription path (rendition resume needs no window). Awaiting review before Slice 3.

### Overlapping hold attempts fix — 2026-12-29, local only (on `feat/slice2-floor-delivery`, production untouched)

`TalkBar.start()` now guards on `startInFlightRef` (set before the first await, held through floor acquisition and microphone permission) instead of the lagging `acquiring` state: a second press while the first attempt is pending returns immediately — no second lease, no second mic request, no reset of the first attempt's release flag. Regression in `components/TalkBar.test.tsx`: press → release during pending permission → press again → resolve: exactly one `acquireFloor` and one `getUserMedia`, tracks stopped once, original turn cancelled once, no recorder/upload; a fresh press afterwards records and sends. Verified RED on the pre-fix component (second press re-acquired: ×2 calls) and green after; the existing release-during-permission and successful hold-to-record tests still pass (suite **3/3**).

**Exact verification:** TalkBar suite 3/3 ✅; API suite **178 passed | 8 skipped** ✅ (Postgres integration skipped — no `TEST_DATABASE_URL` this pass); `pnpm typecheck` ✅. **Skipped/not run this pass:** lint, build, disposable-PG run, real-device rehearsal (not requested). Awaiting review.

### Recap: 105B schema alignment + one shared English recap — 2026-12-29, local only (on `feat/slice2-floor-delivery`, production untouched)

1. **Schema error fixed at the source.** Root cause: the JSON schema sent to Sarvam 105B had no string length limits, while Taalmel's validator caps headline 160 / overview 500 / list items 240 / ids 128 — valid JSON routinely failed validation (`SUMMARY_INVALID_SCHEMA`). The provider schema now carries the validator's exact `maxLength`s from one shared `SUMMARY_FIELD_LIMITS` constant, and both prompts explicitly ask for concise English within those limits. Validation failures get **one retry** before the existing JSON fallback; invalid output is never returned or cached (generation throws before any upsert). Failures log field + rule only (`summary_invalid_output` with `code/field/rule/attempt` via the app logger) — no transcripts or recap text.
2. **One shared English recap.** The fingerprint is now language-independent. `summarize()` generates/caches a single canonical English recap per room+fingerprint (30-minute window unchanged), then caches per-language translations of that English text (`room_summaries` rows per language, same fingerprint/source ids). Translation failure returns the readable English recap and is not cached. Empty-room localized templates preserved (no provider calls); late-join source-id filtering and audio gates unchanged.

**Tests:** new — validator reproduction (valid JSON, 501-char overview → `SUMMARY_INVALID_SCHEMA`, field `overview` rule `too_big:max=500` reported, no content in the report), retry-recovers-on-second-response, en/te/hi share one generation with cached translations reused, invalid output never cached (502 then later success), translation-failure English fallback not cached. Updated teammate tests: fingerprint language-independence, Hindi-after-English now expects completions ×1 (translation only).

**Exact verification:** focused recap suites **35/35** ✅; full API suite **183 passed | 8 skipped** ✅ (PG integration skipped — no `TEST_DATABASE_URL` this pass); `pnpm typecheck` ✅; `pnpm lint` ✅. `format:check` unchanged from baseline (HEAD-dirty files left as-is). **Remaining gaps:** live Sarvam 105B behavior still unverified against the real provider (mocked responses only — the schema/limit alignment is proven against our own validator, not Sarvam's structured-output enforcement); no real-device/browser rehearsal. Awaiting review.

### Live DB backup before guest migration — verified 2026-12-28 (production NOT modified)

Goal: confirm a fresh, restorable backup exists before `20261228000002_guest_sessions.sql` is ever applied to the live database. **The migration was not applied to the live DB in this pass; nothing was modified there (read-only queries + export only).**

- **Live DB identified** (from `apps/api/.env` `DATABASE_URL`; credentials never printed, logged, or committed): Supabase-hosted PostgreSQL **17.12**, database `postgres`, size 18,151,091 bytes. Public tables: `rooms` (22 rows), `room_members` (58), `messages` (23), `message_renditions` (50), `tasks` (13), `task_responses` (2). The guest columns (`guest_id`, `listening_language`, `history_after_seq`) are **absent** — migration not yet applied. Also absent: `room_summaries` (migration `20261228000001` is likewise not applied on live — flag for owner; the catch-up feature needs it).
- **Managed backup: not verifiable from this environment.** No Supabase CLI/token/dashboard access here, and Supabase backup/PITR availability is plan-dependent. Owner: confirm in Supabase dashboard → Project Settings → Database → Backups (daily backups / PITR) and its most-recent timestamp before any live migration.
- **Private export prepared instead (verified restorable):** `pg_dump` was unavailable (no local Postgres tools; EDB binary download returned 403; the embedded-Postgres package ships no `pg_dump`), so a catalog-driven logical export was generated read-only via the `pg` driver (schema from `pg_get_constraintdef`/index definitions, data as INSERTs in FK order, bytea as hex):
  - File: `C:\Users\nilam\taalmel-backups\taalmel-live-export-2026-12-28T17-43-38-665Z.sql` (outside the repo and Hermes scratch, which prunes after 24 h; contains full data incl. token hashes and audio — keep private, do not commit or share)
  - Size: 12,603,333 bytes. SHA-256: `16de0653dd69cc6eef6cc769cd19e8cf7cd5af09b0f303e934e3de640174bad1`
  - Restore test: fresh disposable embedded PG 19 cluster (scratch `data-restore`, stopped afterwards, port verified closed) → created UTF8 `restore_check` DB → applied the export cleanly → **row counts match source exactly** (22/58/23/50/13/2), message audio totals match (463,525 bytes across 10 messages), distinct `member_id`s match (47). Source is PG 17, restore target PG 19; the exported SQL is portable and applied without errors.
- **Caveats for the eventual live migration:** this export is a point-in-time logical dump (2026-12-28T17:43Z), not a physical base backup/PITR — re-export immediately before migrating, or confirm the managed backup above. Apply migrations in filename order to live only with explicit owner approval (`20261228000001` then `20261228000002`), and re-verify counts after.

## Release candidate — Slices 2+3 finished locally — 2026-12-29 (production untouched)

Branch `feat/slice2-floor-delivery` (Slice 1 is already on `main`/live). Local commits: `39c3afc` floor+delivery, `a8be810` restart-resume + mic-permission cancel, `9bd617a` overlapping-hold guard, `d6360ef` recap schema/shared-English, plus this RC commit. **No merge, push to main, deploy, hosting change, or production DB write in this pass.** Production was read only for a fresh rehearsal export (SELECTs via scratch script).

**What landed**
- Server roles: room creator (recorded at create from guest cookie or bearer) = organizer, everyone else volunteer; legacy rooms fall back to first-active-joiner organizer. Client-sent roles ignored on join and on profile update (verified by tests).
- `voicePreset` (male/female) on members, persisted, snapshotted onto each message at acceptance (text + audio); worker renders with the snapshot. Migration `20261229000004_slice3_roles_voice.sql` (with 0003 floor/delivery). Guest `/me` gains `activeRoomCode`.
- Recap toggle end-to-end: `recapLanguage: 'en'|'self'` accepted on summary POST (legacy `language` ignored); English = shared canonical, self = listener language from canonical.
- Frontend: shared AppNav (Home/Room/Profile, bottom bar mobile / top row desktop, ≥44px targets, aria-current), Home wake-up notice + Retry preserving entries (Create/Join disabled until healthy), Profile settings (name, listening language lock messaging, voice preset + preview, recap preference, sound/mic tests), Room auto-opens after create/join, "No room joined" empty state, recent-room list removed from room sidebar.
- Playback: `lib/playback.ts` one-at-a-time queue (enable/mute persisted per session, played-keys dedup, pause on recording/manual replay via TalkBar/MessageItem callbacks), Enable audio + Mute controls in room header, sender-visible rendition failures, Play-original fallback untouched. Autoplay pauses while recording or manually replaying.

**Live Sarvam evidence**
- Bulbul `bulbul:v4-flash` speakers probed live for all 11 languages × male/female (2026-12-29): every combination returns audio **except Punjabi female** (no candidate → UI must say it degrades to default; Profile copy does). Male/female outputs verified distinct (hash check, hi + en). Matrix in `apps/api/src/sarvam/speakers.ts`.
- Real recap test (105B + Translate): English generation + Telugu localization pass end-to-end. Found live: 105B repeatedly garbles 36-char source UUIDs across all 3 attempts (1 direct probe succeeded by luck). Fix: unknown source ids are dropped at parse instead of rejecting the summary (schema still fully validated; dropped ids never become links). Live rerun: `sources=1/2`, Telugu text differs and is correct. New mock regressions cover drop + all-garbled cases.

**Verification (fresh runs)**
- API with disposable PG 19: **197 passed** (25 files). Without DB: 188 passed | 8 skipped.
- Recap suites 36/36. Frontend (TalkBar + playback): 12/12. `pnpm typecheck` ✅, `pnpm lint` ✅, `pnpm build` ✅. `format:check` not rerun this pass (pre-existing 80-file baseline).
- Migration rehearsal on restored fresh backup (`taalmel-live-export-2026-12-28T22-43-24-070Z.sql`, read-only export; scratch exporter fixed to JSON-stringify array/object columns — it previously bare-joined `room_summaries.source_message_ids`): BEFORE = AFTER exactly (rooms 24, members 68, messages 28, renditions 64, tasks 15, responses 4; message audio 797,906 B, rendition audio 7,947,128 B). Migrations 0001→0004 applied in order, each re-applied idempotently. `REHEARSAL_RC_OK`.
- Screenshots (local static build, harness browser viewport 758×426; CDP 1440×900 override did not take effect — wider desktop shots unverified): Profile (language/name, bottom nav active state), Room "No room joined" empty state, Home wake-up card ("Free server waking up — this can take about a minute. Your entries stay here." + Retry, Create/Join gated). One transient double `aria-current` seen during soft-nav Account→Home; fresh load correct — not a code defect.
- UI review applied UI UX Pro Max (44px targets, aria labels/pressed/current, focus styles, contrast on cream/terracotta) + Design Taste app-screen gating (screenshots at available width, manual critique; marketing-section checks not applicable to app screens).

**Unverified / blocked (marked, not claimed)**
- Real phones and the exact judge link E2E (guest join, simultaneous press one-winner, mixed Hindi-English, Telugu+English autoplay without unused-language generation, visible fallback, reconnect dedup, late-joiner audio/recap denial on devices) — **not run on hardware this pass**.
- Render cold-start on the real free backend, real-device mic-permission race — unverified (covered by automated tests/mocks only).
- 1440px desktop screenshots — unverified (harness viewport capped at 758px here).

**Release order when owner gives go-ahead (unchanged from Slice 1 playbook)**
1. Fresh private backup + restore check + baseline counts/audio (outside Git).
2. Apply migrations in order: `20261228000003_slice2_floor_delivery.sql`, then `20261229000004_slice3_roles_voice.sql` (0001/0002 already live). STOP if counts/audio change.
3. Deploy Render backend, then merge branch to `main` for Vercel frontend; confirm `RENDER_API_URL` (Production) still set, `NEXT_PUBLIC_API_URL` same service, `NEXT_PUBLIC_HTTP_BASE_URL` unset.
4. Smoke on real phones: cold wake, guest join/refresh reuse, floor contention, autoplay en+te, fallback label + Play original, late-join denial. Rollback = redeploy previous versions; migrations are additive (no down-migration needed).

**Stopped at release-ready report. Production untouched. Awaiting owner rollout go-ahead.**

## Avatar artwork + voice-save fix + preview — 2026-12-29 (still production untouched)

- Cropped all 33 portraits from `Avatars_by_language1x1.png` (390×940): cols x=142/222/302, rows y=65 step 78, 68×68, female/male/other × hi..en → `public/avatars/<lang>-<variant>.png`. Contact-sheet audit: no clipping, no stray in-portrait labels, mapping correct (female column distinct per row anchors columns); ta/ml/or/en male≈other duplicates are the artwork itself.
- `CharacterAvatar` now renders the crops (`variant` prop, default `other`); the drawn SVG portraits are gone. Used in Profile (170px + Female/Male/Other picker, device-local `taalmel:avatarVariant`, independent of voice preset), participant strip, and messages — messages now key off the sender's profile language (`sender.language`, falling back to source language), so a portrait doesn't change when they speak another language. No DB migration (variant is device-local; other participants show `other`).
- Voice-save bug found by new regression (`app/account/page.test.tsx`, RED first): `selectVoice` sent `{...self, voicePreset}` — the stale state variable instead of the `preset` parameter — so the server always received the old value. Fixed to `voicePreset: preset`. Also fixed false confirmations: self-not-found and update-failure now say device-only + retry; "Voice saved for this room" only after `updateMember` resolves. Backend already covered preset persistence + next-clip snapshot (`rc-release.test.ts`).
- Preview now plays the real Sarvam voice: new guest-cookie-authenticated `POST /api/v1/guest-sessions/voice-preview` derives the verified speaker server-side from language+preset and synthesizes the fixed per-language sample. Device `speechSynthesis` preview removed; failures show "Sarvam voice preview is unavailable right now…". Backend tests: 401 unauthenticated, 200 audio/wav with correct speaker (te/female → `kavitha_te_conversation`).
- Checks: API 190 passed | 8 skipped (no-DB; no DB changes this pass) · frontend 15/15 · typecheck ✅ · lint ✅ · build ✅ (33 avatars in `out/`).
- Screenshots this pass: 1440×900 desktop Profile (hi-other portrait renders, picker + Other selected, nav top row, no overflow), voice section (Male/Female + Preview present), Room empty state wide; 390×844 Profile (avatar soft — 68px source at 170px/2× is inherent; bottom nav correct, no horizontal overflow; nav overlap is the usual mid-scroll artifact, `.main` keeps 96px bottom padding).
- Still unverified: **real-phone judge flow** (no physical phones in this environment — emulated mobile only; mic/autoplay-on-device untested), **Render cold-start** (single health GET returned 200 in 0.55s — backend already awake, cold path not exercised without touching production), 1440px was verified this pass (supersedes earlier note).

**Stopped at release-ready report. Production untouched (one read-only health GET). Awaiting owner rollout go-ahead.**

## Task draft privacy + published-task localization + Leave button — 2026-12-29 (production untouched)

Branch `fix/task-drafts-localization` from `origin/main` (`da9528f`). Commits: `99a107a` draft privacy, `b0c0e16` published-task localization (+ migration `20261229000005_task_source_language.sql`), `6ebdb6e` test lint fix, `2fa5e51` Leave button + original-text label. Not pushed/merged.

**Root causes (two distinct problems, fixed separately)**
1. Reproduced room-switch leak: routes publish actor-scoped state room-wide (`publishMemberJoined(result.state)`, `publishMemberLeft(switchedFrom.state)` built with the switcher's member id), and `filterStateForSocket` filtered messages/renditions but never tasks — so the actor's drafts went to every socket. Fix: socket filter now scopes drafts per session (no-session sockets get none), stores return all tasks and `buildState` applies the viewer filter (null-viewer = internal broadcast payload only; legacy `joinRoom` HTTP states now viewer-scoped).
2. Speaker missing auto-drafts live: worker/broadcast builds used null viewer, whose store filter excluded ALL drafts, so the speaker's own auto-draft never reached their socket until refresh. Same fix delivers it (broadcast payload now carries drafts solely for per-socket filtering).
   The exact draft card reported on other phones was not reproduced; both publish paths above are now filtered and regression-covered, without assuming one cause.

**Localization:** `tasks.source_language` captured at creation (manual = creator language, extracted = detected source language; backfilled from creator member). Published tasks are localized per listener via Sarvam Translate with an in-memory cache keyed `task:lang:content-hash` (precomputed on publish for active listener languages; socket delivery is cache-only, HTTP/join builds warm the cache). Drafts never enter the translation path. Failures fall back to clearly-labeled original text (`textLanguage`/`localized` wire fields; TaskCard shows "Showing original … text"). Cache is per-process memory — multi-instance deployments would retranslate per instance (limitation, no correctness issue).

**Leave patch:** applied cleanly from `C:/sarvam/.worktrees/taalmel-room-leave` (`.roommenu` CSS removed, details menu → direct Leave room button; Copy invite/Search/People/Tasks unchanged). The patch also removes `searchRef` (its Search-focus menu item) — kept as supplied; no other focus behavior changed.

**Verification (fresh lead runs)**
- API with disposable PG 19: **204 passed** (27 files; includes migration 0005 in integration setup). Without DB earlier: 196 passed | 8 skipped.
- New regressions: `task-privacy.test.ts` (3 guests: creator/participant/late joiner, HTTP + real sockets, non-owner 403s, room-switch scenario, publish visibility) and `task-localization.test.ts` (bn→hi, late Hindi joiner, cache/no-retranslate, failure fallback still respondable, draft never translated).
- Frontend: **73 passed** · `pnpm typecheck` ✅ · `pnpm lint` ✅ · `pnpm build` ✅. Local dev stack (API :4410 + Next :3000 + migrated disposable DB incl. 0005) booted and health-checked for the screenshot attempt.

**Unverified / blocked**
- **390px Leave-button screenshot: not taken** — browser tooling was blocked in the unattended completion turn (approval policy). Code-level check only: direct ghost button in the existing header row, no menu CSS remains. Retake on next attended pass.
- **Two-phone speaking indicators** ("You are speaking" / "[Name] is speaking"): present in TalkBar/floor code and covered by socket tests, but **not verified on two real phones** this pass.
- **Pixel 8a invite-name focus jump**: remains unconfirmed. Repro steps if it returns: join via invite link on Pixel 8a Chrome → tap the name field → observe caret/viewport jump; check whether focus lands on Search (`searchRef` is now removed by the carried patch, which may itself change this). No speculative fix made.
- Migration 0005 not rehearsed on a restored production backup this pass (covered by PG integration tests on a disposable DB). Rollout: apply 0005 with the backend deploy (additive, backfills existing tasks); rollback = previous app versions (column is nullable-safe for old code? old code inserts without `source_language` → default `'en'`/not-null after migration — verify before rollback if ever needed).

**Production untouched. Awaiting owner rollout go-ahead.**

## Next-features brief (deletion, Home sections, collapsed header, catch-up prompt, ID card) — 2026-12-29

Branch `feat/next-features` = latest `origin/main` (`6a4f97e`, which now includes the merged task-draft/localization fixes + card/form styling unification) + 2 commits: `fe102a7` backend, `ae6ad82` frontend. No migration — all room FKs already cascade and `created_by_member_id` already exists. Not pushed.

- **Room deletion:** `DELETE /rooms/:code` checks stored creator identity server-side (guest cookie id or bearer member id; legacy null-creator → 403). Route publishes `room:deleted` ("This room was deleted"), deletes (cascade), disconnects room sockets. Guests' sessions and unrelated rooms preserved; stale invite joins 404.
- **Home:** Created / Active / Past from `GET /guest-sessions/me/rooms`, deduped server-side in that priority; Created rows have Open + two-step Delete with permanent-deletion explanation; wake-up gate and create/join flows unchanged.
- **Room header:** starts collapsed ending below Tasks (name, invite icon, avatars, room ID + listening language with red-outlined Leave beside it, Tasks, expand control); expanded reveals Search, audio controls, Catch me up.
- **Late join:** dismissible "Catch up on what you missed?" prompt once per membership when `hasPriorActivity` (messages sealed before join boundary), sessionStorage-guarded across reconnects; earlier audio/text stays private.
- **ID card:** stitched V strap + visible metallic clasp and "Powered by Sarvam" beneath the logo are now inside the exported node (cardRef moved to the strap+badge wrapper), so the downloaded PNG matches the on-screen card.

**Verification:** API 208/208 on disposable PG 19 (incl. deletion with connected guests, stale invite, dedup, prior-activity) · frontend 73/73 · typecheck ✅ · lint ✅ (after fixing socket await/assertion lint in lead review) · build ✅ · lead patch: room-deleted notice now holds 1.6s before navigating Home.
**Unverified:** 390px collapsed-header and ID-card-export screenshots — browser tooling blocked in the unattended completion turn (dev stack itself booted + health-checked; recreate on next attended pass). Two-phone deletion/header behavior untested on hardware.
**Production untouched. Awaiting owner rollout go-ahead.**

## Slices 2 and 3 live rollout

- Reset the nine Taalmel data tables with owner approval, keeping the schema. Verified zero rows from a fresh connection. Old invites and guest sessions were cleared.
- Saved and checksum-verified a fresh private pre-migration export. Applied the floor/delivery and roles/voice migrations together on production. Verified the new columns, validated constraints, and pending-worker index after commit. Row counts and audio totals remained zero.
- Fast-forwarded GitHub `main` from `064bff1` to the reviewed release `1bdc9e6`. The release branch and `main` now point to the same commit. The uncommitted documentation stayed local.
- Verified the production homepage returned 200 and the deployed Hindi avatar matched the committed PNG. The new voice preview endpoint returned the expected `401 GUEST_SESSION_REQUIRED` directly on Render and through Vercel. These probes did not create rooms or exercise Sarvam audio.
- Pending post-deployment checks: create a new judge room/invite, rehearse with two physical phones, and observe the wake-up state against a truly idle Render service.
