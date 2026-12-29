# Pilot Implementation and Release Plan for Slices 2 and 3

Use the existing [pilot contracts](../engineering/PILOT-CONTRACTS.md) and [handoff](HANDOFF.md). The revised navigation and role rules below govern this release. Start from `feat/slice2-floor-delivery`, which already contains the floor, durable delivery, second-press, and recap fixes. Preserve the unrelated working-tree changes.

## 1. Implement the three-page flow

- [ ] Add shared Home, Room, and Profile navigation to the existing pages in `app/`, with Room in the middle. Carry over the phone and web prototypes' terracotta, cream, rounded controls, and clear active state. Reuse existing room and profile components.
- [ ] Use the existing guest session and active membership through `lib/api.ts` and `lib/transport.ts`. Include the active room code in the authenticated session response if the client needs it to reopen the room. An empty Room tab shows “No room joined” with a Home link. Creating or joining switches to Room after server confirmation. Home and Profile keep membership active. Verify refresh, navigation away and back, leaving, room switch in another tab, and a failed join.
- [ ] Home offers Organizer and Volunteer entry without a paywall, host key, or OTP. Organizer can create or join. Volunteer and judge invites go to join. In `apps/api/src/routes/rooms.ts` and `apps/api/src/rooms/`, assign organizer to the room creator and volunteer to an invitee server-side. Reuse existing guest membership and room-switch logic. Preserve the creator's role on return and prevent join fields and profile updates from assigning organizer. Cover direct invite, same-guest rejoin, and cross-room join. Keep task permissions as currently implemented.

## 2. Finish Slice 3

- [ ] Complete the room-facing audio pieces needed for the demo. Show the server-authoritative active speaker. After one Enable audio gesture, play eligible new translated clips after release in one queue, without overlap or reconnect duplicates. Keep room mute and manual Play original on failure. Use the listener's locked language and the speaker's selected voice where verified. Keep Slice 1 history and audio restrictions.
- [ ] In Profile, offer Male and Female translated voice presets and a short preview. Verify the Bulbul speaker for each advertised language and preset with live Sarvam. Use a verified default where a preset is unavailable and make that limitation visible. Voice belongs to the speaker. It never changes caption text, detected speech language, or the listener's language.
- [ ] On first connection, use the existing health endpoint. If it is slow, explain that the free Render server is waking up and can take about a minute. Keep the form editable, enable Join when ready, and preserve entries through timeout and Retry connection. Use a distinct Reconnecting state for an interrupted room connection.
- [ ] Add the written recap toggle between English and the guest's fixed listening language. Reuse one validated, cached English recap per room and source window with cached Sarvam translations. For an English listener, offer one version. Label English fallback, preserve recap access rules, and keep pre-join links, message IDs, and audio protected.

## 3. Verify the release candidate

- [ ] Run the API suite with disposable Postgres, the configured TalkBar suite, typecheck, lint, and build. Report known baseline failures separately from regressions. Cover rapid second press, simultaneous floor claims, source-text fallback, room switch, reconnect, and direct old-media access denial.
- [ ] On real phones and desktop, exercise a cold judge invite, same-browser guest reuse, join and host flows, room-tab transitions, simultaneous presses, mixed Hindi-English speech, queued autoplay, mute, replay, manual original fallback, and late-join recap privacy. Confirm the server only generates renditions for distinct eligible listening languages and sends each listener their own version. Smoke-test every language advertised for voice or captions, documenting live provider coverage and gaps.
- [ ] Run real Sarvam recap verification in English and a second listening language. Check the shared English result, cache reuse, failure behavior, and one provider generation for the same room and source window. Record exact commands, results, skipped checks, mobile and desktop screenshots, and any unresolved blocker in the handoff.

## 4. Roll out together

- [ ] Test the final branch on the existing Vercel and Render setup before switching production. Rehearse the Slice 2 migration on a disposable restored copy, including the `sent` to `ready` backfill. Confirm release ordering and rollback compatibility for the API, frontend, and schema.
- [ ] Refresh and verify a restorable live backup before the migration. Capture baseline row counts and audio totals, apply the reviewed migration, and stop before merging if it fails, counts or audio totals change unexpectedly, or a gate is unverified. Deploy the frontend and API from the same reviewed release and smoke-test the exact judge link. Record the rollback path and live verification in the handoff.
