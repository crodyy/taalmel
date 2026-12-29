# Taalmel Hackathon Implementation Kickoff

For the frontend redesign, use the [Hermes frontend brief and mockups](HERMES-FRONTEND.md). It covers onboarding, all current settings, the room, interaction motion and verification. The original pilot kickoff follows for historical context.

Lead implementation of the Taalmel hackathon pilot in the existing local Taalmel checkout. The goal is a reliable judge demo of multilingual push-to-talk after the speaker releases the button. Work locally. Keep credentials out of logs and handoffs, use a disposable database for tests, and leave production deployment and billing decisions to the owner.

## Establish the baseline

Read the [repository guidelines](../../AGENTS.md), [user README](../../README.md), [implementation handoff](HANDOFF.md), [PRD](../product/PRD.md), [design](../product/DESIGN.md), and the guides linked by the [developer README](../engineering/README.md). The [summary implementation reference](../engineering/SUMMARY.md) describes the teammate’s merged feature. Read the [demo storyboard](DEMO.md) for the judging flow. The archive describes old milestones. Inspect the working tree before writing. The latest docs may be uncommitted, so use this checkout and preserve them and any other existing changes. Check current behavior against source and tests before treating a planned contract as implemented.

## Skills and working method

Check which skills are available in Hermes and load them through its skill catalog. If a named skill is missing, report it and apply its stated purpose using the repository guides. Give each workstream the relevant skill and the files it owns.

- **Ponytail** governs code cleanup and scope. Reuse the existing component, API, or test helper where it fits. Keep diffs small, check callers before removing dead code, and avoid broad refactors.
- **Superpowers** governs discovery, parallel ownership, debugging, review, and verification. Before proposing a new component, helper, or module, trace the current flow and search for existing implementations and callers. Name what can be reused in the workstream report. Reproduce bugs, add targeted checks, and verify the integrated result independently.
- **UI UX Pro Max** guides the frontend workstream on interaction hierarchy, accessibility, and responsive behavior. Use it to review the guest lobby, room, and settings with the agreed design as the baseline.
- **design-taste-frontend** guides typography, spacing, visual consistency, and polish. Keep Taalmel’s existing logo-led theme and real product content. Verify the working UI and provide mobile and desktop screenshots.

Follow the approved design and use the current Next.js, Fastify, Socket.IO, PostgreSQL, and Sarvam stack.

## First slice and parallel work

Reproduce the documented **Create request** error. Fix manual draft creation through the existing task POST, add a targeted regression, and verify edit, publish, and dismissal. Preserve private drafts and the existing atomic volunteer capacity check.

Dispatch independent work immediately with Hermes subagents. Use all available slots that have a distinct task now, and add or refill slots when new independent work becomes ready. Size the team to useful work and the harness limit. Do not create duplicate investigations or assign two agents the same files.

- Start manual draft regression, identity and storage contract discovery, realtime and speech contract discovery, frontend and settings review, and judge QA preparation in parallel where slots allow. Separate the manual draft fix from frontend changes touching the same files.
- The lead freezes shared membership, history, floor, message, and reconnect contracts as the discovery results arrive. Split ready implementation tasks further only when ownership is distinct, such as isolated guest lobby or settings work, playback queue tests, or summary integration review. Frontend work can use agreed fixtures while the backend is built.
- Keep each writing agent in an isolated branch or worktree. The lead owns shared transport, schemas, and integration until explicitly reassigned. Review and merge ready slices while independent work continues. Use an independent QA agent to verify the integrated outcome.

If delegation is unavailable, report it and run the same slices in dependency order.

## Pilot scope

- Guests join by invite or code with a name and one listening language. Reuse the same browser guest across tabs and refreshes. Keep one active room per guest, lock their listening language for that meeting, and enforce the late-join message boundary in HTTP, sockets, and media access. Leave recap implementation with the teammate. Preserve the agreed listener-language and English recap options at the integration boundary.
- Give one speaker the floor at a time with a bounded server-side lease. Visibly distinguish who is speaking from whose translation is playing. Accept the clip on release, transcribe it once with Saaras, then use Sarvam Translate and Bulbul only for the distinct listening languages currently needed. Deliver each rendition only to its eligible listeners. The speaker’s saved Male or Female preset controls the voice. The listener’s preference controls the language.
- After a one-time audio opt-in, play each eligible translated clip automatically, one at a time. Preserve room mute and replay. A failure keeps available text visible with the correct language label, alerts the sender, and leaves original audio behind **Play original**. Keep retries and reconnects from duplicating playback.
- Use the logo-led mobile layout and the approved Render wake-up copy. Preserve the judge’s form while the server wakes. Remove recent-room lists and the Other languages drawer. Use the supplied avatar art only when the final assets are available.

Keep phone OTP, cross-device profile recovery, multi-room history, per-message settings, true live speech streaming, broad source moves, custom queue infrastructure, and animation production out of this implementation. Keep the existing stored data. If durable retries need additional machinery, start with the existing PostgreSQL stack.

## Evidence and done criteria

Each agent’s report lists changed files, assumptions, contracts touched, exact commands and results, failures, skips, and remaining risks. The lead independently reviews every diff and reruns critical checks. Run typecheck, lint, formatting checks, tests, and build from the developer guide. Report baseline failures separately from regressions. Never report end-to-end success based on a mocked provider or one successful text translation sample.

Rehearse the exact judging link on real phones if available, after the backend goes idle. Verify guest join, one speaker winning a simultaneous press, mixed Hindi-English speech, Telugu and English auto-play without unused language generation, visible fallback, task confirmation, and a late joiner’s recap when available. Include evidence or say which device, provider, database, or teammate dependency blocked a check.
