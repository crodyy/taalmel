# Database

## Existing schema

| Table | Purpose |
|---|---|
| rooms | Channel metadata and unique invite code |
| room_members | Room-scoped identity, language, role, hashed session token, and leave timestamp |
| messages | Original text or transcript, optional audio, sender, and room-scoped client ID |
| message_renditions | Per-message and language text and optional synthesized audio |
| tasks | Drafts and published requests tied to the room and optionally to a message |
| task_responses | Per-task volunteer acceptance and completion |
| room_summaries | Cached catch-up text and optional audio per room, language, and time window |

The SQL files under `supabase/migrations/` are canonical. Task acceptance already locks the task row while checking capacity. Short audio clips currently use PostgreSQL binary storage.

Existing databases need the additive [room summaries migration](../../supabase/migrations/20261228000001_create_room_summaries.sql) before running the merged summary feature. Apply it through the project’s usual migration process.

## Migration plan

Add a guest profile identifier, a guest-scoped active membership constraint, and a per-membership listening language and visibility boundary. Define rejoin versus reconnect semantics before migrating existing sessions. Use a stable room sequence or equivalent ordered cursor for history visibility and event recovery. Store rendition status independently for text and audio, including retryable failures. Store the chosen speaker preset with the message when needed so retries use the same voice.

Use additive migrations. Verify a disposable database both from scratch and from the existing schema. Keep current audio storage until retention or volume measurements justify a change. Decide retention and deletion rules before storing real meeting recordings.
