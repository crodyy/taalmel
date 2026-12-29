# Taalmel — Frontend handoff for the backend engineer

> **Archived.** This snapshot includes the teammate’s merged recap notes. Use the [current PRD](../product/PRD.md) and [implementation handoff](../delivery/HANDOFF.md) for the pilot.

Last updated: 26 Dec 2026.
Status: **Rooms/members realtime, messaging pipeline (Milestone 4 slice A:
voice/text → STT → per-language translate+TTS → persist → broadcast), tasks (slice B:
auto-draft extraction → private draft → publish → atomic accept) and the multilingual
catch-up summary (Milestone 5: AI summaries, localization and lazy summary audio) are
wired against Supabase + Sarvam.**
Read with `plan.md` (product plan) and `README.md` (Milestone 5 backend/API contract).
This file describes the frontend routes, types, transport, authentication storage and
socket contracts. UI polish is still in progress (visual styling will keep changing);
routes, types and the transport contract below are the stable part.

---

## 1. Run it today (real room connectivity)

```bash
# terminal 1 — API (needs DATABASE_URL and the migration applied; see README.md)
pnpm dev:api

# terminal 2 — frontend
NEXT_PUBLIC_API_URL=http://localhost:4000 pnpm dev   # http://localhost:3000
NEXT_PUBLIC_API_URL=https://api.example.com pnpm build  # static export to out/
```

`NEXT_PUBLIC_API_URL` defaults to `http://localhost:4000` when omitted. It is compiled
into the static export, so set it before building for another host/device. Static
export remains `output: "export"`; the frontend has no API routes or server logic.

Real room sync works across tabs, browsers and devices that can both reach the API.
Cross-phone testing requires a device-reachable `NEXT_PUBLIC_API_URL`, matching
`WEB_ORIGINS` on the API, and an applied database migration (see `README.md`).

## 2. Decisions already made (do not relitigate without discussion)

| Decision               | Choice                                                                                                                                                                                                                     | Why                                                                                |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Product shape          | App only, **no marketing/landing page**                                                                                                                                                                                    | Hackathon demo is the working app                                                  |
| Pages                  | Account / Lobby (home) / Join / Room                                                                                                                                                                                       | See §3                                                                             |
| Push-to-talk           | Talk bar **pinned inside the Room page**, not a separate page                                                                                                                                                              | User keeps feed + active task context while talking                                |
| Account                | **Local profile on this device; no login/password**                                                                                                                                                                        | Room membership uses lightweight per-tab room-scoped session tokens; upgrade later |
| Task UI                | Pinned/suggested task card in Room for v1; task detail page later if time                                                                                                                                                  | Ships the 2-of-2 flow fastest                                                      |
| Backend wiring         | Real `Transport` over REST (`lib/api.ts`) + Socket.IO (`lib/transport.ts`)                                                                                                                                                 | UI talks only to the transport seam; room sync works across devices                |
| Demo helpers           | **No auto-accept bots**                                                                                                                                                                                                    | Manual multi-session test only (see §8)                                            |
| Playback              | Server TTS audio per rendition (`GET …/renditions/:lang/audio`), `speechSynthesis` fallback                                                                                                                                  | Audio stored as bytea in Postgres for the demo; move to Storage signed URLs later  |
| Languages in UI        | All 11 PDF "voice" languages selectable: `hi bn ta te mr gu kn ml pa or en`                                                                                                                                                | Messaging/translation pipeline is wired; see README for coverage notes              |
| Navigation             | Floating thin frosted **dock** (icons only: Channels / logo / Account); hidden in the wide room layout, where a channels sidebar shows instead                                                                             | User direction, 26 Dec                                                             |
| Visuals                | Warm "PDF" theme: cream ground, brown ink, terracotta accent, soft surface panels/cards, hairline borders. Inline SVG logos + flat `CharacterAvatar` portraits (`components/Icons.tsx`). **No emoji in the UI.**           | User shared `Taalmel app design.pdf`; styling still being polished                 |
| Fonts                  | Poppins (body + display), self-hosted via `next/font/google` in `app/layout.tsx` — closest free match to Google Sans, which is proprietary and cannot be embedded (**do not hotlink Google Sans / Notion font files**) | User asked for Notion's fonts; matched, not copied                                 |
| Styling                | Plain own CSS in `app/globals.css`; `public/designsys/` is an unused leftover kit, gitignored — safe to ignore or delete                                                                                                   | Designsys fought app layouts                                                       |
| Stack                  | Next.js 15 App Router, `output: "export"` (static), React 19, TypeScript, `socket.io-client` for realtime room sync                                                                                                        | Static export preserved while adding the minimal realtime client                   |

## 3. Pages & routes

Static export: there are **no server routes/API handlers in the frontend**.
Room identity travels in a query param (`?room=CODE`) because static hosting has
no dynamic segments. Join and Room wrap `useSearchParams()` in `<Suspense>` — keep that pattern.

| Route             | File                   | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/account`        | `app/account/page.tsx` | Local profile form: **language dropdown** (all 11 languages, native script + English name), display name, role (`organizer`/`volunteer`), **Save** button. Avatar preview (right column on wide screens) shows the selected language's character. Below: "Enable & test sound" (speaks a sample greeting in the selected language — satisfies autoplay policies) and "Test microphone" (records 2s via `MediaRecorder`, plays back; denied permission handled gracefully). Saves to `localStorage["taalmel:profile"]`, then goes to `/`.                                                                                                                                                                                                                                                                             |
| `/` (Lobby)       | `app/page.tsx`         | No profile → redirect `/account`. Two square tiles at the top — **Create channel** (big + tile) and **Join channel** (group/people tile); tapping a tile expands its form below, tapping again closes it. Lists recent channels (`localStorage["taalmel:recent-rooms"]`). **Create channel**: name input → `POST /api/v1/rooms` on the backend → server-generated 6-char invite code → remembers room → `/join?room=CODE`. **Join**: accepts a raw code or a pasted invite link (extracts the `room=` param) → `/join?room=CODE`. "Copy invite link" per recent channel.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/join?room=CODE` | `app/join/page.tsx`    | Invite confirmation: loads `GET /api/v1/rooms/:code/preview` for room name + active member count (no participant names exposed). Name/language/role prefilled from existing tab session or profile and editable **for this tab only**. On submit: `POST /api/v1/rooms/:code/join` creates/reuses the member; new members receive a raw token once and it is stored with the member in `sessionStorage["taalmel:session:<CODE>"]`; then `/room?room=CODE`. Privacy line about speech processing shown here.                                                                                                                                                                                                                                                                                                           |
| `/room?room=CODE` | `app/room/page.tsx`    | Main channel. No stored tab session → redirect back to `/join`. Loads `GET /api/v1/rooms/:code` with Bearer token, connects Socket.IO with the same token, sends `room:join`, and re-renders on every `room:state`/member event. Header (name, code, Leave), quick "I listen in" language switch (`PATCH` own membership), message **search** box, "Catch me up on the last 30 minutes" pill, message feed (auto-scrolls), `TalkBar` pinned at the bottom. Wide screens (≥1024px): 3 columns — channels sidebar · feed · right rail with suggested-task card and "In this channel" members. Phones: single column, task + members stack in-flow. Leave calls `DELETE` own membership, clears the tab session and navigates to `/`. Loading, connection/reconnecting state and API/socket errors are shown minimally. |

Shared shell (`app/layout.tsx`): fonts + a sticky **top bar** carrying only the centered
app logo (`public/logo.png`, the TAALमेल lockup on its own orange `#c94926` background —
the bar uses the same colour so the lockup blends in; logo links to `/`) + the floating
dock (Channels `/`, waveform logo `/`, Account `/account`). Dock is hidden on wide room
screens (sidebar nav instead).

### Flow

```
First visit ──► /account ──► / (create or join) ──► /join?room=… ──► /room
Returning  ──► / (recent channels) ────────────────────────────────► /room
Invite link ──► /join?room=… ──► /room
```

## 4. Data model (`lib/types.ts` — copy these shapes on the server)

```ts
type Language = 'hi' | 'bn' | 'ta' | 'te' | 'mr' | 'gu' | 'kn' | 'ml' | 'pa' | 'or' | 'en';
type Role = 'organizer' | 'volunteer';

interface Profile {
  id: string;
  name: string;
  language: Language;
  role: Role;
}

interface Member {
  id: string;
  name: string;
  language: Language;
  role: Role;
}

interface Rendition {
  language: Language;
  text: string;
  audioReady: boolean; // mock: true once text exists. Real: TTS asset exists (add audioUrl, §6)
}

interface Message {
  id: string; // client-generated (UUID); server MUST dedupe on this (idempotent retry)
  senderId: string; // Member.id
  sourceLanguage: Language;
  sourceText: string; // original transcript; "" while a voice clip is still transcribing
  status: 'pending' | 'sent' | 'failed';
  createdAt: number; // epoch ms
  duration?: number; // seconds; present when sent via microphone
  renditions: Rendition[]; // one per distinct listener language present at processing time
  taskId?: string;
}

interface Task {
  id: string;
  sourceMessageId: string;
  createdBy: string; // Member.id — ONLY this member sees/edits a draft
  action: string; // e.g. "Volunteers needed"
  location: string; // may be "" — UI only shows it when non-empty
  headcount: number; // >= 1
  status: 'draft' | 'published' | 'closed' | 'cancelled';
  responses: { memberId: string; accepted: boolean; done: boolean }[]; // max 1 per member
}

interface RoomState {
  code: string; // 6-char code, e.g. "K7P2QX"
  name: string;
  members: Member[];
  messages: Message[]; // chronological
  tasks: Task[];
}
```

Browser storage keys:
`taalmel:profile` (localStorage), `taalmel:recent-rooms` (localStorage),
`taalmel:session:<CODE>` (sessionStorage — per-tab `{ member, token }`; raw room-scoped
session token is stored only in that tab, never in localStorage).

Language → speech locale mapping already used by the mock player (`components/MessageItem.tsx`):
`hi→hi-IN, bn→bn-IN, ta→ta-IN, te→te-IN, mr→mr-IN, gu→gu-IN, kn→kn-IN, ml→ml-IN, pa→pa-IN, or→or-IN, en→en-IN`.

## 5. The transport contract — what the backend implements

Frontend talks **only** to `Transport` in `lib/transport.ts`; the minimal REST client is
`lib/api.ts`. Room connectivity is implemented asynchronously over REST +
Socket.IO. Messaging and task methods are implemented over REST; message/task state
arrives through state snapshots, not socket events.

**Milestone 3 transport signatures (changed from the earlier synchronous mock):**

```ts
type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

interface SubscribeOptions {
  onStatus?: (status: ConnectionStatus) => void;
  onError?: (message: string) => void;
}

interface Transport {
  createRoom(name: string): Promise<{ code: string; name: string }>;
  previewRoom(code: string): Promise<{ code: string; name: string; memberCount: number }>;
  load(code: string): Promise<RoomState>; // Bearer session token required
  subscribe(code: string, cb: (s: RoomState) => void, options?: SubscribeOptions): () => void; // authenticates socket + joins room
  join(code: string, member: Member): Promise<Member>; // stores member + raw token per tab
  updateMember(code: string, member: Member): Promise<Member>; // PATCH own membership
  leave(code: string, memberId: string): Promise<void>; // DELETE own membership + clears session
  // Reserved for later milestones (placeholders; no mock data):
  sendMessage(code: string, sender: Member, input: { text?: string; duration?: number }): void;
  updateTask(code: string, task: Task): void;
  respond(code: string, taskId: string, memberId: string, action: 'accept' | 'undo' | 'done'): void;
}
```

**REST authentication/contracts used by the frontend (Milestone 3):**

- `POST /api/v1/rooms` `{ name }` → `{ code, name }`
- `GET /api/v1/rooms/:code/preview` → `{ code, name, memberCount }` (unauthenticated, limited)
- `GET /api/v1/rooms/:code` with `Authorization: Bearer <token>` → `RoomState`
- `POST /api/v1/rooms/:code/join` body `Member`; optional Bearer token for existing member →
  `{ member, token? }` (`token` only for a newly created member session)
- `PATCH /api/v1/rooms/:code/members/:memberId` body `{ name?, language?, role? }` →
  `{ member }` (own member only)
- `DELETE /api/v1/rooms/:code/members/:memberId` → `{ memberId, leftAt }` (own member only)

Raw session tokens are stored only in that tab's `sessionStorage`; the backend stores
only SHA-256 hashes. Reconnects/refreshes reuse the same member identity and token.

**Socket.IO contract (Milestone 3):**

| Direction     | Event            | Payload               | Contract                                                                                                                                                   |
| ------------- | ---------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| client→server | `room:join`      | `{ code }`            | Socket already authenticated via `socket.handshake.auth.token`; session must belong to that room. Server joins socket to room and emits full `room:state`. |
| server→client | `room:state`     | `RoomState`           | Complete authoritative snapshot on join and rejoin after reconnect. `messages`/`tasks` are `[]` in Milestone 3.                                            |
| server→client | `member:joined`  | `{ member, state }`   | New or reactivated member registration; includes updated authoritative state.                                                                              |
| server→client | `member:updated` | `{ member, state }`   | Profile/language update from authenticated PATCH; includes updated state.                                                                                  |
| server→client | `member:left`    | `{ memberId, state }` | Explicit leave; includes updated active state.                                                                                                             |
| server→client | `room:error`     | `{ code, message }`   | Rejected room join, invalid access, or member removed after explicit leave.                                                                                |

Future messaging/task events (`message:send`, `message:created`, `message:updated`,
`task:upsert`, `task:respond`, `task:updated`) are not implemented yet; the server
rules below remain the target contract for those later milestones.

### Server rules the UI already assumes

1. **Task capacity is atomic.** `respond("accept")` when `acceptedCount >= headcount`
   must be a no-op (the third person sees "Filled"). Check + insert in **one DB
   transaction** — two racing accepts for the last slot must yield exactly one success.
   The server must guarantee it under concurrency when tasks are implemented.
2. **One response per member per task.** accept/undo/done are idempotent operations on
   that member's single response row. `done` only takes effect if that member accepted.
   `undo` clears accepted + done.
3. **Drafts are private.** A `draft` task is visible/editable only by `createdBy`.
   Do not send draft tasks to other clients over the socket (the UI also hides them — defence in depth).
4. **Renditions are per-language, computed once.** Group listeners by language; all
   same-language listeners share one translation + one TTS asset. Emit each rendition
   against the same message id as it becomes ready; text may arrive before audio
   (`audioReady: false → true`). New members joining later do **not** need backfill in v1.
5. **Failure never eats the message.** Translation fails → keep original text + audio,
   mark rendition retryable. TTS fails → text stays readable. STT fails → status `failed`
   is available in the type; original audio must remain playable.
6. **Membership checks everywhere.** Every room event and media fetch must verify the
   member belongs to the room. Clips/TTS live in private storage behind expiring signed
   URLs (see `audioUrl` note in §9).
7. **Ordering & ids.** Messages render in `createdAt`/server-sequence order; retries and
   reconnects must not duplicate or reorder. Client-generated message ids are the dedupe key.

## 6. Send pipeline (planned for a later milestone)

`components/TalkBar.tsx` (hold-to-talk, pinned in the room):

- **Hold-to-talk**: `getUserMedia` + `MediaRecorder`, 15s auto-stop, release = send,
  slide-off / Cancel button = discard (never sent). Permission denied → inline error;
  listening/responding/typing still work. Mic stream stops on unmount.
- **Typed fallback** sits in the same bar for no-mic/laptop testing.
  Milestone 3 leaves `sendMessage` as a no-op placeholder; no mock messages are created.
  When messaging ships: upload the recording `Blob` **once** with the client-generated id
  → Sarvam STT (`saaras:v4`, `transcribe`) → keep the original transcript → translate
  once per distinct listener language → Sarvam TTS once per language → extract a task
  draft in parallel (LLM) → broadcast each stage as `message:updated` / `task:upsert`.
  **Preserve the original transcript and audio always.**

Language coverage honesty: no translation is implemented yet. **Count a language as
supported only after testing it end-to-end** (STT input → translation → TTS playback)
and record results per `plan.md` §5.
The PDF's 12 caption-only languages are intentionally not in the picker.

Message UI states the backend drives: `pending` ("Translating…") → `sent` ("Ready").
`failed` exists in the type/UI; wire retry when a stage fails permanently.

## 7. Task lifecycle in the UI (`components/TaskCard.tsx`)

```
message matches a request ──► draft (creator only: edit action/location/headcount,
   │                            Publish / Dismiss)        ▲ manual "+ Create request"
   ▼ publish                                              │ on any own sent message
published: "X of Y confirmed", slot dots, member list with per-person state,
   │        Accept (disabled when filled) / Withdraw / Mark done (own row only),
   │        creator can Close
   ▼
closed (terminal, dimmed) · cancelled drafts render nothing
```

Manual "+ Create request" on your own message is the fallback if auto-extraction
misses or misreads — extraction output must remain fully editable before publish.

## 8. Testing the real room connectivity

Same browser, two tabs (or two devices): Tab/Device 1 creates a channel from the
lobby, joins as e.g. Riya/Hindi/organizer. Tab/Device 2 opens the invite link or code,
joins as e.g. Ravi/Telugu/volunteer. Both should show both members without refreshing.
Change listening language in one tab → the other tab updates live. Refresh a tab →
same member remains (session persisted in that tab), no duplicate member. Click Leave →
member disappears from the other tab and from the preview count; rejoining with the same
stored session (if still present) reactivates the same identity. Temporarily disconnect a
client → membership remains; reconnect/reload → `room:join` reauths and restores state.

Messaging/tasks are implemented over REST and persisted through the store. The later backend acceptance checks (duplicate message-id retry, capacity race,
private drafts, failed TTS, per-language rendition reuse, reconnect mid-pipeline) remain
future work once those endpoints/events are added.

## 9. File map

| File                         | Role                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| `app/layout.tsx`             | Fonts (Poppins), globals.css, floating dock shell                               |
| `app/page.tsx`               | Lobby: recent channels, create channel, join by code/link                                 |
| `app/account/page.tsx`       | Local profile (language dropdown + avatar preview), sound/mic checks                      |
| `app/join/page.tsx`          | Invite confirmation → per-tab session member                                              |
| `app/room/page.tsx`          | Channel page: search, catch-up pill, feed, task, members, talk bar                        |
| `components/MessageItem.tsx` | Message row (avatar, translation + original, Play/Play original); `speak()` helper        |
| `components/TaskCard.tsx`    | Draft editor + published suggested-task card                                              |
| `components/TalkBar.tsx`     | Hold-to-talk recorder + typed fallback + "listening in X" line                            |
| `components/Icons.tsx`       | SVG icon logos + `CharacterAvatar` portrait per language                                  |
| `lib/types.ts`               | All shared types (§4) — mirrored by the backend                                           |
| `lib/profile.ts`             | Profile/session/recent-room browser storage, per-tab `{ member, token }` session, `uid()` |
| `lib/api.ts`                 | Minimal REST client for room preview/create/join/get/update/leave + `NEXT_PUBLIC_API_URL` |
| `lib/transport.ts`           | `Transport` interface + real REST/Socket.IO transport (messaging/task methods reserved)   |
| `app/globals.css`            | All styling (plain CSS, no Tailwind/shadcn)                                               |
| `plan.md`                    | Product plan, sprint schedule, release checklist                                          |

Deleted in the rebuild (were orphaned/fake): old landing page, `components/Room.tsx`,
`Join.tsx`, `TalkButton.tsx`, `TaskView.tsx`, `lib/mock.ts`.

## 10. Backend handoff checklist

- [x] Milestone 5: implement the multilingual catch-up summary (structured summaries, localization, cached audio)
- [x] Milestone 3: replace mock `Transport` internals with real REST + Socket.IO while
      preserving the UI, routes, and static export.
- [ ] Voice upload path (client-generated id, chunked or single-file — pick one, document it) + private clip storage with expiring signed URLs.
- [ ] Add `audioUrl?: string` to `Rendition` and switch Play from `speechSynthesis` to audio URLs; add a playback queue so clips never overlap (queue is **not built yet** — today Play is per-message).
- [ ] Server-side Sarvam STT → translate (per language, cached per message+language) → TTS; stream stage updates per §5. Store original transcript + audio regardless of downstream failures.
- [ ] Task extraction (LLM) producing editable drafts; atomic capacity + one-response-per-member in DB (§5 rules 1–3); membership checks on all events/media (§5 rule 6).
- [x] Reconnect: send full `room:state` on reconnect; frontend re-auths, re-emits `room:join`, and re-renders whole state on every update.
- [ ] Verify measured latency + credit cost on ~10 sample messages per language before claiming coverage (see `plan.md` §5); mark untested languages accordingly.
- [ ] Later/optional: real auth replacing the local profile (per-tab member identity + room-scoped token is the seam); `/tasks/:id` detail page; PDF caption-only languages.
- [ ] `output: "export"` in `next.config.mjs` assumes static hosting — revisit only if deployment needs frontend server routes (a remote socket/REST backend works fine with static pages).
