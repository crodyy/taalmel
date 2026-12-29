# Taalmel Frontend Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the Taalmel frontend per docs/delivery/HERMES-FRONTEND.md (entry, profile, room, layout, motion) while preserving backend contracts and static export.

**Architecture:** Keep Next.js 15 static export, REST + Socket.IO transport seam, per-tab session tokens. Replace shell/screens styling with canopy + paper + dock/tab system, fix bare-/room navigation, wire locked-language and voice-preset flows, integrate room states (floor, playback, recap, tasks), add interruptible CSS/Web-Animation motion with reduced-motion support. No new backend contracts; no new deps (CSS + Web Animations only, decided: no Motion/GSAP bundle cost for a static export).

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript, socket.io-client, plain CSS in app/globals.css, Web Animations API only.

**Spec:** docs/delivery/HERMES-FRONTEND.md; mockups docs/delivery/entry-room.png, docs/delivery/profile-settings.png; contracts docs/engineering/PILOT-CONTRACTS.md, docs/product/PRD.md, docs/product/DESIGN.md.

## Global Constraints

- Static export (`output: "export"`) preserved; `?room=CODE` query identity; no frontend server routes.
- No fake data or hardcoded production content; live state only; names/codes/counts from API.
- Preserve guest identity, language lock, floor control, playback, tasks, recap, Sarvam integration.
- Credentials server-side only; production untouched.
- Poppins + Indic fallbacks; terracotta/canopy theme tokens from the guide.
- All motion interruptible; never gate turns/recording/submit/focus on animation; `prefers-reduced-motion` renders final state instantly.

## Review Focus

- Bare `/room` URL after refresh/deep-link must resolve via guest session or show "No room joined" — never a dead room.
- Join-before-preview race: preview 404/expired must not read as "first in"; stale previews must not enable submit.
- Two tabs racing room switch: evicted tab stops media, shows switched-away state, never auto-joins the new room.
- Punjabi Female preset stays disabled with honest fallback copy; preview failures never fall back to speechSynthesis.
- Long Indic names/scripts wrap without breaking layout at 320px, 200% zoom, keyboard-up.

---

## Task 1: Entry navigation regression + tests

**Files:**

- Create: `app/room/room-resolve.test.tsx`
- Modify: `app/join/page.tsx`, `app/page.tsx`, `components/AppNav.tsx`, `app/room/page.tsx`, `lib/api.ts`

**Interfaces:**

- Consumes: `fetchGuestSessionMe()` → `{ guest, activeRoomCode, activeMembership? }`; `transport.previewRoom/join/load`.
- Produces: `resolveRoomCode(code, session, guest)` used by Room + AppNav; bare `/room` redirects to `/room?room=CODE` or empty state.

- [ ] **Step 1: Write failing navigation test** — bare `/room` with active guest resolves to coded URL; expired session shows empty state, not a join attempt.
- [ ] **Step 2: Run** `pnpm exec vitest run --config vitest.frontend.config.ts` Expected: FAIL (bare room dead-ends).
- [ ] **Step 3: Implement** — Join/Home push `/room?room=CODE`; AppNav Room resolves via guest session; Room reads query code, falls back to guest active room, replaces URL; MEMBER_LEFT stops media, clears state, rechecks membership.
- [ ] **Step 4: Re-run frontend suite** Expected: PASS.
- [ ] **Step 5: Commit** `fix: resolve bare room URLs through guest session`.

## Task 2: Shell + entry onboarding (canopy, picker, confirm)

**Files:**

- Modify: `app/layout.tsx`, `app/globals.css`, `app/page.tsx`, `app/join/page.tsx`, shared `components/LanguagePicker.tsx` (create), `components/AvatarRing.tsx` (create)
- Test: `app/join/entry.test.tsx`

**Interfaces:**

- Consumes: `LANGUAGES` source order; `previewRoom`; health check.
- Produces: `LanguagePicker` (scrollable native-dialog sheet, check state, greeting lock); `AvatarRing` (stationary 11 portraits, center greeting crossfade).

- [ ] **Step 1: Write failing entry test** — code preserved through Back/retry/reload; stale preview never enables submit; switch-room warning path.
- [ ] **Step 2: Run** Expected: FAIL.
- [ ] **Step 3: Implement shell** — 56px canopy `#C94926` + 8px scallop, cream/paper tokens, dotted grid, corner florals, 28/18/16/14 type scale, bottom Home/Room/Profile bar (<1024) / slim rail (≥1024); onboarding 2-step (language → name/invite confirm) with greeting crossfade, locked-language copy, Sarvam notice; Home Join/Create panels + wake-up flow (2.5s → "Waking up", 8s timeout, 60s bounded retry, entries preserved).
- [ ] **Step 4: Run suite + typecheck** Expected: PASS.
- [ ] **Step 5: Commit** `feat: onboarding shell with canopy and invite flow`.

## Task 3: Profile badge + voice/recap/sound settings

**Files:**

- Modify: `app/account/page.tsx`, `components/Icons.tsx` (reuse CharacterAvatar), `app/globals.css`
- Test: extend `app/account/page.test.tsx`

**Interfaces:**

- Consumes: `transport.updateMember/load`, `previewVoiceAudio`, profile helpers; server role/member for badge.
- Produces: badge overview (portrait/name/language + role/room when joined); per-control save status strings.

- [ ] **Step 1: Write failing test** — avatar change never sets voice; Punjabi Female disabled; failed sync → "Saved on this device only" + Retry.
- [ ] **Step 2: Run** Expected: FAIL on at least one assertion.
- [ ] **Step 3: Implement** — centered column: hanging badge (lanyard straps, 650ms settle once, buttons outside moving layer), Edit profile (name/avatar, language locked text in-room), Voice & recap (Male/Female, real preview Loading/Stop/Retry, recap self/en), Sound & mic (local sample, 2s mic test), share-card secondary action only.
- [ ] **Step 4: Run suite** Expected: PASS.
- [ ] **Step 5: Commit** `feat: crew badge and settings views`.

## Task 4: Room states integration

**Files:**

- Modify: `app/room/page.tsx`, `components/MessageItem.tsx`, `components/TaskCard.tsx`, `components/TalkBar.tsx`, `lib/playback.ts`, `lib/summary.ts`
- Test: extend `components/TalkBar.test.tsx`, `lib/playback.test.ts`

**Interfaces:**

- Consumes: floor events, rendition statuses, summary API, task transport.
- Produces: header (name/code/locked language/audio/mute/menu), people strip (floor ring + playing label), pinned open request, feed with status labels, catch-up card, talk control state machine.

- [ ] **Step 1: Write failing tests** — media completion/failure/cancel drives UI (no 1.8s timer); expired floor never sends; retry-send reuses clientId + fresh token.
- [ ] **Step 2: Run** Expected: FAIL.
- [ ] **Step 3: Implement** — remove mutable room language selector + Other-languages drawer; wire TaskCard to selected request; TalkBar permission/release/timeout matrix; MessageItem real audio lifecycle + Play original label; playback queue coordinates current element; revision guards; recap language independent of live language.
- [ ] **Step 4: Run suites** Expected: PASS.
- [ ] **Step 5: Commit** `feat: room states — floor, feed, tasks, recap`.

## Task 5: Motion + responsive + accessibility pass

**Files:**

- Modify: `app/globals.css`, small class/attr hooks in touched components only
- Test: manual + `pnpm build` + viewport screenshots at 390/768/1024/1440

**Interfaces:**

- Consumes: all screens from Tasks 2–4.
- Produces: timing tokens (240/220/200/160/140/120/80ms, cubic-bezier(.2,.8,.2,1)), reduced-motion instant final state.

- [ ] **Step 1: Implement motion** — welcome ring fade, one greeting crossfade then rest; sheet/dialog choreography; selection crossfade; step slide; badge settle; press/floor/playing transitions; live-message rise-once; no looping swing/pulse/blur.
- [ ] **Step 2: Responsive/a11y sweep** — 16–20 gutters ≤767, 520/680 columns, rail + 260–300 panel + 600–720 conversation ≥1024; native controls, focus-visible, 4.5:1 text, aria-live polite (no per-tick announcements), 200% zoom + Indic wrapping.
- [ ] **Step 3: Verify** `pnpm exec vitest run --config vitest.frontend.config.ts`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` — record exact results.
- [ ] **Step 4: Commit** `feat: motion and responsive polish`.

## Task 6: Visual QA + release evidence

- [ ] **Step 1: Screenshot** 390/768/1024/1440 (room, entry steps, badge), keyboard-up + reduced-motion passes.
- [ ] **Step 2: Two-session rehearsal** — floor race, cancel/timeout/retry, mute mid-clip, private draft → publish → final-slot race, reconnect no-burst.
- [ ] **Step 3: Report** — diff, checks with exact results, screenshots/clips, failures/skips/risks.
