# Testing, QA, and Debugging

## Automated checks

Run the commands in the [developer README](README.md). Fastify injection tests use an in-memory store. PostgreSQL integration tests require `TEST_DATABASE_URL` set to a disposable database. Add a targeted regression for each behavior change, including draft creation, concurrent room switch and floor acquisition, reconnect history, and per-language retries.

## Phone acceptance

- Join through the submission link as a guest without a phone number. Refresh and open a second tab to verify profile and participant reuse. A second phone or browser should start a new guest. Switch rooms and check that the old membership is no longer active.
- Test after a Render idle period. Verify wake-up copy, preserved form entries, automatic readiness recovery, and retry after a bounded failure.
- Verify the lobby and room UI expose no past-room list. Join by invite and by code, then check that the active-room feed and late-joiner recap are still available under their visibility rules.

- Three phones join one room. Two press talk simultaneously, exactly one gets the floor, and disconnect or lease expiry restores access.
- Send a short Hindi-English clip. Telugu and English listeners hear it automatically after enabling audio. Confirm the chosen speaker preset, mute, no overlapping playback, no self-play, and no replay burst after reconnect.
- With two Telugu listeners and one English listener, verify one transcription and at most one translation and synthesis per target. Confirm each listener receives only their own rendition, with no provider calls for unused languages. For a same-language clip, verify transcript reuse. With no eligible listeners, verify that no rendition is generated.
- In separate runs, send the same recording with the speaker’s **Male** and **Female** presets. Verify Telugu and English listeners keep their selected languages, hear the selected preset, and receive the same transcript and translation text in both runs.
- Force translation and synthesis failure independently. Verify accurate language labels, a sender notice, and explicit **Play original**. Confirm a late joiner cannot fetch older messages through HTTP, sockets, or media URLs.
- Verify message rows offer replay and the original fallback without language, voice, or playback settings. Verify room mute still controls automatic playback.
- Test a manual draft through create, edit, publish, accept, and close. Race the final volunteer slot in PostgreSQL.
- Verify layout at the design breakpoints and with the on-screen keyboard. Test mic denial, lost network, and a browser that blocks audio playback.

## Translation evidence

A live two-way English text test reached all ten configured Indian languages. Several translations changed a neutral volunteer instruction to a feminine one. Back-translation hid some of those errors. This was one sentence, with no verified coverage of every language pair, live recording, or synthesis. Use native-speaker review for names, headcount, negation, time, and code-mixed phrases.

## Debugging

Check API health, frontend API URL, CORS origin, and socket state first. Correlate browser failures with server request IDs. Break speech latency into upload, transcription, translation, synthesis, and playback. Capture status and timings without recording secrets or real conversation text.
