# Taalmel — Frontend handoff for the backend engineer

Last updated: 26 Dec 2026.
Status: **frontend mock is built and compiling; real backend is NOT wired yet.**
Read with `plan.md` (product plan). This file is the contract the frontend currently
expects, so the Fastify/Socket.IO/Sarvam service can drop in without UI rewrites.

UI polish is still in progress (visual styling will keep changing). **Routes, types and
the transport contract below are the stable part — build to those, not to pixels.**

---

## 1. Run it today (mock mode)

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build (static export to out/)
```

No environment variables are needed in mock mode. There is no `.env` usage yet.

Mock sync works **only between tabs on the same device/browser** (localStorage +
BroadcastChannel). Cross-phone sync is impossible until the real transport lands —
that is expected, not a bug.

## 2. Decisions already made (do not relitigate without discussion)

| Decision | Choice | Why |
|---|---|---|
| Product shape | App only, **no marketing/landing page** | Hackathon demo is the working app |
| Pages | Account / Lobby (home) / Join / Room | See §3 |
| Push-to-talk | Talk bar **pinned inside the Room page**, not a separate page | User keeps feed + active task context while talking |
| Account | **Local profile on this device, no login/password** | No auth backend yet; upgrade later |
| Task UI | Pinned/suggested task card in Room for v1; task detail page later if time | Ships the 2-of-2 flow fastest |
| Backend wiring | Mock transport behind a `Transport` interface | UI must not change when the real socket lands |
| Demo helpers | **No auto-accept bots** | Manual multi-session test only (see §8) |
| Playback (mock) | Browser `speechSynthesis` | Real TTS audio replaces this per rendition |
| Languages in UI | All 11 PDF "voice" languages selectable: `hi bn ta te mr gu kn ml pa or en` | Mock only translates the demo phrase into all 11 (see §5) |
| Navigation | Floating thin frosted **dock** (icons only: Channels / logo / Account); hidden in the wide room layout, where a channels sidebar shows instead | User direction, 26 Dec |
| Visuals | Warm "PDF" theme: cream ground, brown ink, terracotta accent, soft surface panels/cards, hairline borders. Inline SVG logos + flat `CharacterAvatar` portraits (`components/Icons.tsx`). **No emoji in the UI.** | User shared `Taalmel app design.pdf`; styling still being polished |
| Fonts | Inter (body) + Inter Tight (headings), self-hosted via `next/font/google` in `app/layout.tsx`. These are the free equivalents of Notion's proprietary NotionInter / Die Grotesk — **do not hotlink notion.com font files** | User asked for Notion's fonts; matched, not copied |
| Styling | Plain own CSS in `app/globals.css`; `public/designsys/` is an unused leftover kit, gitignored — safe to ignore or delete | Designsys fought app layouts |
| Stack | Next.js 15 App Router, `output: "export"` (static), React 19, TypeScript, **no extra runtime deps** | Keep build simple until backend exists |

## 3. Pages & routes

Static export: there are **no server routes/API handlers in the frontend**.
Room identity travels in a query param (`?room=CODE`) because static hosting has
no dynamic segments. Join and Room wrap `useSearchParams()` in `<Suspense>` — keep that pattern.

| Route | File | Behaviour |
|---|---|---|
| `/account` | `app/account/page.tsx` | Local profile form: **language dropdown** (all 11 languages, native script + English name), display name, role (`organizer`/`volunteer`), **Save** button. Avatar preview (right column on wide screens) shows the selected language's character. Below: "Enable & test sound" (speaks a sample greeting in the selected language — satisfies autoplay policies) and "Test microphone" (records 2s via `MediaRecorder`, plays back; denied permission handled gracefully). Saves to `localStorage["taalmel:profile"]`, then goes to `/`. |
| `/` (Lobby) | `app/page.tsx` | No profile → redirect `/account`. Lists recent channels (`localStorage["taalmel:recent-rooms"]`). **Create channel**: name input → generates 6-char code → seeds room → `/join?room=CODE`. **Join**: accepts a raw code or a pasted invite link (extracts the `room=` param) → `/join?room=CODE`. "Copy invite link" per recent channel. |
| `/join?room=CODE` | `app/join/page.tsx` | Invite confirmation: room name, code, who's already in. Name/language/role prefilled from profile but editable **for this tab only** (`sessionStorage["taalmel:session:<CODE>"]`). On submit: upserts the member into the room → `/room?room=CODE`. Privacy line about speech processing shown here. |
| `/room?room=CODE` | `app/room/page.tsx` | Main channel. No session member → redirect back to `/join`. Room header (name, code, Leave), quick "I listen in" language switch (updates the member everywhere), message **search** box, "Catch me up on the last 30 minutes" summary pill, message feed (auto-scrolls), `TalkBar` pinned at the bottom. Wide screens (≥1024px): 3 columns — channels sidebar · feed · right rail with the suggested-task card and "In this channel" members. Phones: single column, task + members stack in-flow. |

Shared shell (`app/layout.tsx`): fonts + the floating dock (Channels `/`, logo `/`,
Account `/account`). Dock is hidden on wide room screens (sidebar nav instead). No top bar.

### Flow

```
First visit ──► /account ──► / (create or join) ──► /join?room=… ──► /room
Returning  ──► / (recent channels) ────────────────────────────────► /room
Invite link ──► /join?room=… ──► /room
```

## 4. Data model (`lib/types.ts` — copy these shapes on the server)

```ts
type Language = "hi" | "bn" | "ta" | "te" | "mr" | "gu" | "kn" | "ml" | "pa" | "or" | "en";
type Role = "organizer" | "volunteer";

interface Profile { id: string; name: string; language: Language; role: Role }

interface Member { id: string; name: string; language: Language; role: Role }

interface Rendition {
  language: Language;
  text: string;
  audioReady: boolean;   // mock: true once text exists. Real: TTS asset exists (add audioUrl, §6)
}

interface Message {
  id: string;            // client-generated (UUID); server MUST dedupe on this (idempotent retry)
  senderId: string;      // Member.id
  sourceLanguage: Language;
  sourceText: string;    // original transcript; "" while a voice clip is still transcribing
  status: "pending" | "sent" | "failed";
  createdAt: number;     // epoch ms
  duration?: number;     // seconds; present when sent via microphone
  renditions: Rendition[]; // one per distinct listener language present at processing time
  taskId?: string;
}

interface Task {
  id: string;
  sourceMessageId: string;
  createdBy: string;     // Member.id — ONLY this member sees/edits a draft
  action: string;        // e.g. "Volunteers needed"
  location: string;      // may be "" — UI only shows it when non-empty
  headcount: number;     // >= 1
  status: "draft" | "published" | "closed" | "cancelled";
  responses: { memberId: string; accepted: boolean; done: boolean }[]; // max 1 per member
}

interface RoomState {
  code: string;          // 6-char code, e.g. "K7P2QX"
  name: string;
  members: Member[];
  messages: Message[];   // chronological
  tasks: Task[];
}
```

Browser storage keys (mock phase, replace with server state later):
`taalmel:profile` (localStorage), `taalmel:recent-rooms` (localStorage),
`taalmel:session:<CODE>` (sessionStorage — per-tab identity), `taalmel:room:<CODE>:v1`
(localStorage mock room state).

Language → speech locale mapping already used by the mock player (`components/MessageItem.tsx`):
`hi→hi-IN, bn→bn-IN, ta→ta-IN, te→te-IN, mr→mr-IN, gu→gu-IN, kn→kn-IN, ml→ml-IN, pa→pa-IN, or→or-IN, en→en-IN`.

## 5. The transport contract — what backend must implement

Frontend talks **only** to `Transport` in `lib/transport.ts`. The mock implements it with
localStorage + `BroadcastChannel` (per-room channel `taalmel:room:<CODE>`) + `storage`
events, so tabs on one device sync live.

**Backend job:** implement the same interface over Socket.IO + REST and export it as
`transport` from `lib/transport.ts`. Pages/components should not need changes beyond the
audio-upload payload (§6) and the `audioUrl` playback swap (§9).

```ts
interface Transport {
  load(code: string, name?: string): RoomState;
  subscribe(code: string, cb: (s: RoomState) => void): () => void; // cb on EVERY state change
  join(code: string, member: Member): void;                        // upsert member by id
  updateMember(code: string, member: Member): void;                // language switch etc.
  sendMessage(code: string, sender: Member,
              input: { text?: string; duration?: number }): void;  // see §6 for audio variant
  updateTask(code: string, task: Task): void;                      // UPSERT (create or edit)
  respond(code: string, taskId: string, memberId: string,
          action: "accept" | "undo" | "done"): void;
}
```

Suggested real-time events (names are ours to agree — semantics are not optional):

| Direction | Event (suggested) | Payload | Notes |
|---|---|---|---|
| client→server | `room:join` | `{ code, member }` | Upsert member; create room if code unknown only on explicit create — decide and document |
| client→server | `message:send` | text: `{ code, message }`; voice: multipart audio + `{ clientId, senderId, sourceLanguage, duration }` | `clientId` = Message.id; **retry with same id returns the same message, never a duplicate** |
| server→client | `message:created` | `Message` (status `pending`) | Broadcast to room |
| server→client | `message:updated` | `Message` | Same id, every pipeline stage: transcript set → renditions appended (text first, audio later) → status `sent`. UI keys strictly by `id` and re-renders the whole message. |
| client→server | `task:upsert` | `{ code, task }` | Draft create/edit, publish, close, cancel |
| client→server | `task:respond` | `{ code, taskId, memberId, action }` | See capacity rule below |
| server→client | `task:updated` | `Task` | Broadcast to room (never broadcast drafts to non-creators) |
| server→client | `room:state` | `RoomState` | On (re)connect: full state incl. missed messages/tasks. Frontend re-renders whatever it receives. |

Suggested REST (only where sockets don't fit): `POST /rooms` (create → `{ code }`),
`POST /rooms/:code/audio` (voice clip upload, returns `messageId`), signed-URL minting
for clip/TTS playback. Keep API keys (Sarvam etc.) **server-side only** — the browser
must never call Sarvam directly.

### Server rules the UI already assumes

1. **Task capacity is atomic.** `respond("accept")` when `acceptedCount >= headcount`
   must be a no-op (the third person sees "Filled"). Check + insert in **one DB
   transaction** — two racing accepts for the last slot must yield exactly one success.
   The mock does this in `transport.respond`; the server must guarantee it under concurrency.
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

## 6. Send pipeline (what happens after Talk — mock vs real)

`components/TalkBar.tsx` (hold-to-talk, pinned in the room):

- **Hold-to-talk**: `getUserMedia` + `MediaRecorder`, 15s auto-stop, release = send,
  slide-off / Cancel button = discard (never sent). Permission denied → inline error;
  listening/responding/typing still work. Mic stream stops on unmount.
- **Typed fallback** sits in the same bar for no-mic/laptop testing.
- Mock today: voice clips send only `{ duration }` across tabs (blobs can't broadcast);
  `MockTransport` fabricates a transcript after ~900ms, renditions after that, `sent`
  at ~1600ms, plus a mock task-draft extraction (keyword/number heuristic over the
  known demo phrases).
- Real (`lib/transport.ts` — stage this in): upload the recording `Blob` **once** with
  the client-generated id → Sarvam STT (`saaras:v4`, `transcribe`) → keep the original
  transcript → translate once per distinct listener language → Sarvam TTS once per
  language → extract a task draft in parallel (LLM) → broadcast each stage as
  `message:updated` / `task:upsert`. **Preserve the original transcript and audio always.**

Language coverage honesty: the mock dictionary covers only the demo sentence
("send two volunteers to the main gate") in all 11 languages. Arbitrary speech/text
falls back to itself. **Count a language as supported only after testing it end-to-end**
(STT input → translation → TTS playback) and record results per `plan.md` §5.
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

## 8. Testing the mock today (no backend, no bots)

Same browser, two tabs: Tab 1 joins as e.g. Riya/Hindi/organizer, Tab 2 as
Ravi/Telugu/volunteer (per-tab identity comes from `/join`). Type or hold-to-talk
"Main gate pe do volunteers chahiye" in Tab 1 → Tab 2 sees the translated text +
Play (`speechSynthesis`) → publish the draft → Accept in Tab 2 → both tabs show
1-of-2 progress syncing live.

Backend acceptance checks once wired: duplicate message-id retry (no duplicate),
3 people racing for 2 slots (exactly 2 accepted, third sees Filled), draft invisible
to non-creators (socket + UI), failed TTS (text + original still usable), two
same-language listeners = one translation + one TTS call, reconnect mid-pipeline
(converges to `sent`, no duplicates), non-member cannot fetch room state/media.

## 9. File map

| File | Role |
|---|---|
| `app/layout.tsx` | Fonts (Inter/Inter Tight), globals.css, floating dock shell |
| `app/page.tsx` | Lobby: recent channels, create channel, join by code/link |
| `app/account/page.tsx` | Local profile (language dropdown + avatar preview), sound/mic checks |
| `app/join/page.tsx` | Invite confirmation → per-tab session member |
| `app/room/page.tsx` | Channel page: search, catch-up pill, feed, task, members, talk bar |
| `components/MessageItem.tsx` | Message row (avatar, translation + original, Play/Play original); `speak()` helper |
| `components/TaskCard.tsx` | Draft editor + published suggested-task card |
| `components/TalkBar.tsx` | Hold-to-talk recorder + typed fallback + "listening in X" line |
| `components/Icons.tsx` | SVG icon logos + `CharacterAvatar` portrait per language |
| `lib/types.ts` | All shared types (§4) — mirror these on the server |
| `lib/profile.ts` | Profile/session/recent-room browser storage, `uid()`, `roomCode()` |
| `lib/transport.ts` | `Transport` interface + `MockTransport` (mock Sarvam stages) — **replace internals, keep interface** |
| `app/globals.css` | All styling (plain CSS, no Tailwind/shadcn) |
| `plan.md` | Product plan, sprint schedule, release checklist |

Deleted in the rebuild (were orphaned/fake): old landing page, `components/Room.tsx`,
`Join.tsx`, `TalkButton.tsx`, `TaskView.tsx`, `lib/mock.ts`.

## 10. Backend handoff checklist

- [ ] Implement `Transport` over Socket.IO/REST; export as `transport` from `lib/transport.ts` (keep the interface identical).
- [ ] Voice upload path (client-generated id, chunked or single-file — pick one, document it) + private clip storage with expiring signed URLs.
- [ ] Add `audioUrl?: string` to `Rendition` and switch Play from `speechSynthesis` to audio URLs; add a playback queue so clips never overlap (queue is **not built yet** — today Play is per-message).
- [ ] Server-side Sarvam STT → translate (per language, cached per message+language) → TTS; stream stage updates per §5. Store original transcript + audio regardless of downstream failures.
- [ ] Task extraction (LLM) producing editable drafts; atomic capacity + one-response-per-member in DB (§5 rules 1–3); membership checks on all events/media (§5 rule 6).
- [ ] Reconnect: send full `room:state` on reconnect; frontend already re-renders whole state on every update.
- [ ] Verify measured latency + credit cost on ~10 sample messages per language before claiming coverage (see `plan.md` §5); mark untested languages accordingly.
- [ ] Later/optional: real auth replacing the local profile (profile id is already a stable member id per device — `Member.id` is the seam); `/tasks/:id` detail page; PDF caption-only languages.
- [ ] `output: "export"` in `next.config.mjs` assumes static hosting — revisit only if deployment needs frontend server routes (a remote socket/REST backend works fine with static pages).

