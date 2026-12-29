# Product Requirements

## Goal

An event lead speaks a mixed-language instruction. The crew hears it in their chosen languages, and the lead sees who has accepted the work. Pilot success means people can follow that exchange on their phones without a second explanation.

## Revised requirements

Keep the pilot focused on the active room. Guests join by invite or room code. Past-room lists and cross-room conversation browsing are outside scope. The active-room feed and late-joiner recap remain available under their existing visibility rules.

- Open an invite, enter a display name, choose a listening language, and select **Join as guest**. Remember one profile per browser and enforce one active room per guest. Joining another room switches membership atomically. Tabs and reconnects reuse that guest. A different phone or browser starts a new guest. The pilot excludes phone verification and profile recovery.
- Choose one listening language in Settings and lock it for the meeting, including reconnects. Detect source speech with Saaras and preserve mixed-language utterances. Include **My translated voice** in the pilot with **Male** and **Female** voice presets and a preview. The listener’s choice sets the language and the speaker’s preset sets the synthesized voice. Treat it as a voice preference rather than asking the speaker to declare their gender.
- Transcribe each recording once. Generate at most one rendition per distinct listening language needed by other eligible members when the clip is sent. Listeners receive only their selected-language rendition for automatic playback. Do not generate other languages or backfill old clips for late joiners.
- Give one person the floor at a time. Everyone sees who is speaking. Release sends the clip. After a one-time audio opt-in, each device automatically plays new translated clips in order, one at a time. Keep mute at room level. Per-message language, voice, and playback settings are outside scope. Keep replay and text fallback available.
- If translation or synthesis fails, notify the speaker, label available text with its true language, and offer **Play original**. Original audio always requires an explicit tap in this fallback.
- First-time joiners see messages from their authorized join point and can read the teammate-owned recap. Reconnects preserve the same boundary. Recap text can switch between the listener’s language and English. Keep recap mode independent of live audio and avoid exposing older messages through source links or media endpoints.
- Keep the organizer’s private task review and atomic volunteer capacity. Never rely on generated translations or summaries as the authoritative acceptance count.

Current behavior differs in identity, playback, history, and language switching. [Implementation handoff](../delivery/HANDOFF.md)
