# API and Realtime Contracts

## Current HTTP surface

All paths below are under `/api/v1`. Room operations use the existing bearer room-session token where required. Read [room routes](../../apps/api/src/routes/rooms.ts), [input schemas](../../apps/api/src/rooms/schemas.ts), and [AI routes](../../apps/api/src/sarvam/routes.ts) for exact payloads.

| Method | Path |
|---|---|
| GET | /health |
| POST | /rooms |
| GET | /rooms/:code/preview, /rooms/:code |
| POST | /rooms/:code/join |
| PATCH, DELETE | /rooms/:code/members/:memberId |
| POST | /rooms/:code/messages |
| GET | /rooms/:code/messages/:messageId/audio |
| GET | /rooms/:code/messages/:messageId/renditions/:language/audio |
| POST | /rooms/:code/tasks |
| PATCH | /rooms/:code/tasks/:taskId |
| POST | /rooms/:code/tasks/:taskId/respond, /rooms/:code/summary |
| POST | /rooms/:code/summaries/:summaryId/audio |
| POST | /rooms/:code/ai/transcribe, /translate, /synthesize, /task-draft under the same AI prefix |

Socket.IO authenticates during handshake. The client sends `room:join`; the server sends `room:state`, membership changes, and `room:error`.

The summary endpoint currently selects language from the authenticated member. Its audio endpoint returns WAV bytes on demand. The proposed listening-language and English recap toggle needs an agreed contract before implementation. [Current summary request and response](SUMMARY.md#rest-api)

## Boundaries to agree before coding

Freeze the guest-session verification contract, membership switch and history cursor, floor lease and rejected-press payload, per-language message event statuses, playback deduplication, and reconnect snapshot revision. Every retried mutation must have defined semantics. Authenticate media and event delivery against the same room membership and history boundary. Keep current routes working during incremental migration. The recap endpoint and language toggle belong to the teammate’s workstream.

The server derives the live audio language from the member’s locked room preference. A live rendition event or reconnect snapshot contains only that language’s rendition for playback. The original clip remains a separate, explicitly requested action subject to the same access rules.
