# Taalmel

> **Archived.** This snapshot includes the teammate’s merged recap notes. Use the [current PRD](../product/PRD.md) and [implementation handoff](../delivery/HANDOFF.md) for the pilot.

**A multilingual push-to-talk app for event crews**

Sarvam Year-End Hackathon · Open Initiative · Two developers · 25–29 December 2026, IST

An organizer asks for two volunteers at the main gate in Hindi. One volunteer hears Telugu and another hears English. Both accept. The organizer sees **2 of 2 confirmed** without calling anyone back.

That exchange is the release test. A translation tells the crew what was said. The return signal tells the organizer whether anyone is going.

## 1. What ships

Status: the multilingual catch-up summary is implemented (Milestone 5).

| Priority | Scope |
| --- | --- |
| Required | Join a private event room by invite, choose a display name and listening language, send a short recording, hear translated audio, read both transcripts and replay the original |
| Required | Suggest a task from a spoken request, let the sender edit or dismiss it, collect individual acceptances and show completion to everyone |
| Implemented | Multilingual catch-up summary: AI-generated 30-minute room summaries (Sarvam 105B), localized via Sarvam Translate, lazy WAV audio via Bulbul v4 Flash, PostgreSQL-cached with fingerprint reuse and audio invalidation |
| Deferred | Separate volunteer and logistics channels, continuous calls, automatic routing, semantic search, native apps, developer SDK and simulated responders |

Start with Hindi, Telugu and English. After the core test passes, try Bengali, Tamil, Marathi, Gujarati, Kannada, Malayalam, Punjabi and Odia. Count a language only after testing input, translation and playback. Track text-only fallbacks separately.

## 2. What each person sees

1. **Join.** Open an invite, choose a listening language and tap to enable sound. Request microphone access only when sending.
2. **Talk.** Hold the large talk button, speak for up to 15 seconds and release to send. Allow cancellation before upload. Show recording time and a clear sending state.
3. **Listen.** Show the speaker, translated text and playback controls as soon as each is ready. Keep the original recording and transcript one tap away. Queue clips so voices never overlap.
4. **Confirm.** Show a private draft to the speaker when a request is detected. Let them correct the location or headcount before publishing. Ordinary conversation should produce no task.
5. **Respond.** Volunteers tap **I'm going**. The shared card shows names and filled slots. Each volunteer can mark their own work done. The organizer can close or cancel the request.

Use a mobile-first room screen with a pinned active request, a chronological message feed and a bottom talk button. Use text labels alongside color for recording, pending, filled and failed states.

## 3. Delivery architecture

Use Next.js and TypeScript for the browser, a persistent Node.js service with Fastify and Socket.IO for delivery, and Supabase Postgres and private storage for shared state and clips. Deploy the browser and server over HTTPS early enough to test real phones.

```mermaid
flowchart TD
    A[Browser recording] --> B[Room server]
    B --> C[Sarvam speech recognition]
    C --> D[Original transcript]
    D --> E[Translate per target language]
    E --> F[Speech synthesis]
    F --> G[Listener playback queue]
    D --> H[Extract suggested task]
    H --> I[Sender review]
    I --> J[Shared task and responses]
```

| Step | Implementation decision |
| --- | --- |
| Capture | Use MediaRecorder with browser-supported MIME detection. Test actual phone recordings against the API before choosing a conversion path. |
| Transcribe | Send each clip once through [Sarvam speech-to-text](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/overview) using REST, `saaras:v4` and `transcribe`. Preserve the source text. |
| Translate | Group listeners by target language. Translate once per distinct language and reuse the original for same-language listeners. |
| Speak | Send translated text immediately, then attach synthesized audio when ready. Reuse one audio asset per message and language. |
| Extract | Run the Sarvam LLM in parallel with translation. Validate a draft containing action, location, requested count and source message ID. Leave missing details blank. |
| Recover | Keep the original available if translation fails. If synthesis fails, show readable text and a retry button. Offer manual task creation if extraction fails. |

Verify translation, synthesis and model access with the team's [Sarvam account and docs](https://docs.sarvam.ai/) on day one. Measure credit use for ten sample messages before adding languages.

### Shared state and delivery rules

- **Rooms and members** store membership, role and listening language. Use a stable session identity across reconnects. Check membership for every room event and media request.
- **Messages** carry a client-generated ID, room sequence number, sender, source audio reference, transcript and processing status. Retrying the same ID must return the original message.
- **Renditions** use a unique message and language pair. Emit text and audio updates against the same message ID. On reconnect, fetch missed messages and refresh pending states.
- **Tasks and responses** link to the source message. Enforce one response per member and task. Check remaining capacity and insert the response in one database transaction so two people cannot take the last slot.
- **Privacy** keeps API keys on the server and clips behind expiring links. Explain external speech processing before recording. Use fictional demo data and delete demo recordings after testing.

## 4. Two-person sprint

All dates are in IST. Both developers own the daily integration test. Agree on sample message and task payloads before splitting work.

| Date | Developer A · Browser and UX | Developer B · Server and AI | End-of-day test |
| --- | --- | --- | --- |
| Dec 25 | Build a minimal recorder and replay control | Test one recording through transcription, translation and synthesis | Play a Hindi request in Telugu and record elapsed time |
| Dec 26 | Build room join, language selection and message feed | Deploy the room server, persist messages and broadcast updates | Two physical devices exchange clips over HTTPS |
| Dec 27 | Add playback queue, transcript toggle and task review | Add language reuse, extraction and atomic task acceptance | Three sessions complete the 2-of-2 scenario |
| Dec 28 | Test mobile layout, permissions and reconnects | Test failures, concurrent responses and language coverage | Run the acceptance checklist and freeze features |
| Dec 29 | Record the demo and finish screenshots and README | Verify deployment, access controls and clean setup | Submit by 9 PM IST and save confirmation |

**Cut rule:** If two-device delivery is unreliable on Dec 26, drop extra channels, summaries and additional languages. If extraction is unreliable on Dec 28, keep editable manual requests linked to audio and disclose the limitation.

## 5. Release checklist

- [ ] A new user can join from a phone without installing anything. A denied microphone still allows listening and responding.
- [ ] Test ten short clips, including code-mixed requests, names, numbers, negation and casual speech. Record incorrect locations, headcounts and false task suggestions.
- [ ] Measure release-to-text and release-to-first-audio times over those clips. Report median and slowest result with device and network details.
- [ ] Two Telugu listeners receive the same rendition from one translation and synthesis run.
- [ ] A repeated tap, duplicate upload or reconnect cannot duplicate a task response or message.
- [ ] Three people racing for two slots produce exactly two confirmations. The third sees the filled state.
- [ ] Simulate a failed synthesis call and verify that text and original audio remain usable.
- [ ] Verify a non-member cannot retrieve another room's clips or tasks. Check the public repository for credentials.

## 6. Demo and submission

**90-second demo**

| Time | Show |
| --- | --- |
| 0–15 s | One coordinator and two volunteers join the same room with different listening languages. |
| 15–40 s | Speak the main-gate request in Hindi. Play the Telugu rendition and show the English transcript. |
| 40–65 s | Review the extracted request, publish it and accept from both volunteer sessions. |
| 65–80 s | Show the organizer's count change from zero to two. Replay the source clip from the task. |
| 80–90 s | Show measured delivery time, tested languages and the live app URL. |

**Submission checklist**

- [ ] Confirm both teammates are registered and use one team name. Keep the repository public, commit meaningful progress daily and send the first eligible update early.
- [ ] Document setup, environment variable names, architecture, actual Sarvam integrations, supported languages, measured results and limitations in the README.
- [ ] Verify the live URL and demo video from a signed-out browser. Share genuine build milestones and submit specific product feedback.
- [ ] Check Discord for the final form, select **Open Initiative** and submit separately from leaderboard updates.

The [official FAQ](https://www.sarvam.ai/year-end-hackathon/faq) gives a cutoff of **12 AM IST on Dec 30**, immediately after Dec 29. The internal target leaves three hours for submission issues. Prioritize the working demo over [leaderboard points](https://www.sarvam.ai/year-end-hackathon#leaderboard).
