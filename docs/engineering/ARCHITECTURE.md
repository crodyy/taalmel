# Architecture

## Current

Next.js static export renders the browser app. Fastify owns the HTTP API. Socket.IO on that server broadcasts room snapshots. PostgreSQL stores rooms, sessions, messages, renditions, tasks, and responses. The send request transcribes a clip, synthesizes renditions in a serial language loop, tries draft extraction, then broadcasts room state. The room currently plays audio on tap.

The merged catch-up feature selects the last 30 minutes of room activity, summarizes transcripts with Sarvam 105B, localizes text to the authenticated member’s language, and caches text and optional on-demand audio in PostgreSQL. Preserve this implementation when integrating guest identity and the new room experience. [Summary implementation reference](SUMMARY.md)

## Target

Keep those components for the pilot. Give the server authority over guest membership and the floor. Grant one bounded floor lease per room. Use a turn token so delayed releases cannot clear a newer lease. Revoke on explicit leave and recover on expiry if a device drops. Broadcast grant, release, and expiry as authoritative room events. Define tie-breaking and expiry tests before implementation.

Accept a stable client message ID and durably record the source plus pending work before acknowledging. Transcribe once. Process distinct listening languages with bounded concurrency. Publish text and audio readiness independently. Persist retryable state so a restart or duplicate send cannot lose work or duplicate audible playback. Evaluate a Postgres-backed worker before introducing infrastructure. Keep task extraction and recap work off the delivery path.

Resolve the target set from other active members’ locked listening languages when the source clip is accepted. Reuse one result per message and target language. If the source already matches the target, reuse the transcript and synthesize only the audio required for playback. With no eligible listener, preserve the source without generating a rendition. Scope rendition events and reconnect snapshots to the listener’s language on the server, with room and history checks on media access. The current service deduplicates active member languages, but its shared room snapshot is not yet filtered per listener.

Use one playback queue per device, with duplicate suppression, no self-play, and no stale burst after reconnect. Pause while recording. Distinguish room message order from per-language audio readiness. A slow clip can remain playable on demand after a bounded wait. Use a room revision or event cursor to reject stale state and reconcile reconnects. Keep Sarvam credentials on the server.

## Latency investigation

Measure release to acknowledgment, text, and first audible word by language. If transcription dominates, prototype Saaras Realtime while recording, with clear disclosure and cancel semantics. If synthesis dominates, evaluate Bulbul streaming. Play only finalized instructions. [Sarvam streaming speech recognition](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/realtime-streaming) · [Sarvam streaming synthesis](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/streaming-api/web-socket)
