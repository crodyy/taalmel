# Pilot Contracts (frozen by lead, 2026-12-28)

Frozen from parallel discovery of the current code (2026-12-28). File refs are to the
pre-pilot code. Teammate-owned recap (`apps/api/src/summaries/`) is preserved; only its
integration boundary is touched here.

## 1. Guest identity

- Server-issued guest session cookie `tm_guest`: value is a 32-byte base64url token
  (reuse `generateSessionToken`/`hashSessionToken`, `rooms/session.ts:21-27`); server
  stores only the SHA-256 hash. Attributes: `HttpOnly; Secure; SameSite=Lax; Path=/api/v1;
  Max-Age=2592000` (30 d rolling). Dev exception: no `Secure` when `NODE_ENV=development`
  on localhost.
- `POST /api/v1/guest-sessions {name, role}` (stricter rate limit) → 201 `{guest, activeMembership, expiresAt}`,
  sets cookie, no token in body. `GET /guest-sessions/me` → guest + active membership or
  401 `GUEST_SESSION_REQUIRED`. `DELETE /guest-sessions/me` revokes + clears cookie.
- **Deployment caveat (owner decision, 2026-12-28 — supersedes the same-registrable-domain requirement):** keep the existing Vercel frontend + Render backend, no custom domain. HTTP goes same-origin through a Vercel `/api` rewrite to Render (`vercel.json` routes form with `$RENDER_API_URL` env expansion; the modern `rewrites` array cannot expand env vars), so the cookie is first-party and host-only (no `Domain` attribute). Socket.IO connects directly to Render with a short-lived (5 min) room-scoped credential issued after guest validation (`POST /rooms/:code/socket-credential`); legacy room bearer tokens remain accepted during transition. **Blocker for preview verification:** the third-party-cookies-blocked preview test and the `RENDER_API_URL` env setting in the Vercel project both require an owner-approved preview deploy — not done here. Locally, the same flow was verified over real HTTP through a same-origin proxy (guest create → cookie → join → socket credential).
- Cookie-authenticated mutations require `Origin` ∈ `WEB_ORIGINS` else 403
  `ORIGIN_NOT_ALLOWED`; CORS gets `credentials:true` with an explicit origin list;
  frontend `fetch` uses `credentials:'include'` (`lib/api.ts` request choke point);
  socket uses `withCredentials:true`, no auth token.

## 2. Membership: one active room, locked language, history boundary

- `POST /rooms/:code/join` (cookie required for guests) body is `{language}` only —
  name/role come from the guest profile. Member id = guest id.
- **Atomic switch:** one transaction locks the guest row, sets `left_at` on all other
  active memberships, locks the room row, sets `historyAfterSeq = MAX(room_seq)` for the
  target room, upserts the membership. Partial unique index: one active membership per guest.
- Same-room join while already active = idempotent reconnect (boundary/language unchanged);
  different language → 409 `LANGUAGE_LOCKED`. Leave-then-rejoin = new epoch (boundary and
  language chosen fresh).
- **History cursor is a room sequence**, not timestamps: `messages.room_seq` (monotonic per
  room). Visibility rule everywhere (HTTP state, socket state/events, original + rendition
  media, summary audio): `message.room_seq > membership.history_after_seq`. Pre-boundary
  media → 404 `MESSAGE_NOT_FOUND` (no oracle). Legacy rows (`guest_id NULL`): boundary 0.
- **Language lock:** `listening_language` on the membership is authoritative and immutable
  while active. PATCH member with a different language → 409 `LANGUAGE_LOCKED`; same value
  is idempotent 200. Rendition targeting reads the locked value.

## 3. Floor lease

- Events: client `floor:acquire {clientRequestId}` (idempotent), `floor:release {turnToken}`,
  `floor:cancel {turnToken}`. Server → `floor:granted {memberId, turnToken, expiresAt, revision}`,
  `floor:rejected {code:'FLOOR_HELD', holderMemberId, expiresAt, retryAfterMs}`,
  `floor:released/expired {memberId, turnToken, revision, reason}`.
- Authority is one Postgres row per room, acquired by atomic
  `UPDATE … WHERE holder IS NULL OR expires_at < now()` (first committer wins on contention;
  losers get `FLOOR_HELD`). Lease 20 s (> 15 s recording cap + upload grace); expiry checked
  on read, leave revokes atomically. Stale `turnToken` on release/send → 409 `STALE_TURN`,
  never clears a newer lease. Send validates holder+token and consumes the lease in the
  acceptance transaction.

## 4. Message acceptance, renditions, statuses

- Acceptance persists `{clientId, sender, audio, turnToken, voicePresetSnapshot,
  eligibleLanguages[], status}` in one transaction **before** transcription, then acks
  `{messageId, clientId, status:'pending'}`. Duplicate `(room, sender, clientId)` returns the
  existing message (200, `duplicate:true`). Client mints `clientId` once per recording and
  retries with the same id (today `lib/transport.ts` mints per attempt — fixed with this slice).
- Postgres-backed worker (poll + `FOR UPDATE SKIP LOCKED`, attempts/backoff) transcribes
  **once** (Saaras auto-detect, mixed-language preserved). Task extraction stays off the
  delivery path.
- `Message.status`: `pending | transcribing | ready | failed` (failed = transcription only).
  `Rendition.status`: `pending | translating | synthesizing | ready | text_ready | failed`,
  plus `textLanguage` (the true language of `text`; on translate failure `text` = source
  text with `textLanguage = sourceLanguage`, status `text_ready`), `audioReady` derived.
- **Eligible set frozen at acceptance:** distinct locked languages of *other* active members;
  empty set → no rendition rows, no provider calls. Same-language target reuses the transcript
  (no translate call). Bounded concurrency (3) over targets; one row per `(message, language)`,
  upserted so retries resume instead of `DO NOTHING`.
- Sender gets `rendition:failed {messageId, language, errorCode}` alerts; failing renditions
  never fail the message.

## 5. Per-listener delivery + revision

- Server derives the listener language from the locked membership (never client-supplied).
  Snapshots contain, per viewer: only their own language's rendition (sender: rendition
  *statuses* only, no other-language text/audio). Broadcast replaces the single
  `buildState(room, null)` publish with per-socket filtered emits (group by
  `(historyAfterSeq, language)`).
- Rendition audio endpoint: `:language` must equal the locked language else 403; original
  audio requires the history boundary (§2).
- `RoomState.revision`: monotonic per-room counter incremented in the same transaction as
  every floor/message/rendition/member mutation. Client discards `revision <= lastSeen`;
  reconnect sends `sinceRevision` on `room:join`. Socket.IO `connectionStateRecovery` is
  transport-level only, not correctness.

## 6. Voice preset + playback (frontend contract)

- `voicePreset: 'male' | 'female'` stored on the guest profile; snapshot onto the message at
  acceptance so retries keep the same voice. `speakers.ts` becomes a per-language × preset
  table; the UI shows **only verified configurations** (DESIGN.md). Current state: exactly one
  Bulbul speaker per language, gender unverified — live catalog verification per
  (language, preset) is required before offering a combination; unverified combos degrade to
  the language default speaker. Summary audio keeps its existing speaker behavior (teammate).
- One-time audio opt-in, then a per-device queue: enqueue only live `ready` renditions for
  messages after the join boundary, never own messages, never on reconnect snapshot (mark
  seen instead — no stale burst). Dedup key `${room}:${messageId}:${language}` + played-set in
  sessionStorage. Strictly one at a time, paused while recording or manually replaying.
  Room-level Mute (`aria-pressed`) gates autoplay only; Replay and explicit **Play original**
  always work.

## 7. Errors frozen

401 `GUEST_SESSION_REQUIRED`, 401 `UNAUTHENTICATED` (legacy bearer), 403 `ORIGIN_NOT_ALLOWED`,
403 `NOT_ACTIVE_MEMBER` (socket), 403 language-locked media, 404 `MESSAGE_NOT_FOUND`
(pre-boundary), 409 `LANGUAGE_LOCKED`, 409 `FLOOR_HELD` (via rejected event),
409 `STALE_TURN`.

## Implementation order

1. Identity/history (§1–2): `guest_sessions` + membership columns migration, cookie auth,
   atomic switch, filtered `buildState`/media. Legacy bearer path retained.
2. Floor + delivery (§3–5): lease row/events, pending acceptance + worker, status model,
   eligible set, per-listener emits, revision.
3. Playback/settings (§6 + DESIGN.md): preset UI gated on verified configs, autoplay queue,
   wake-up copy with bounded wait, remove recent-room lists + Other-languages drawer,
   locked-language read-only labels, room menu, Mute.
