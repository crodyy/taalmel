# Authentication and Security

Today, the browser holds a room-scoped token, and the API stores its hash. A profile role is not proof of permissions. The pilot uses a server-issued guest session remembered across tabs with a first-party, Secure, HttpOnly cookie. Verify that the deployed frontend and API can use it without third-party cookie access. Validate request origins on cookie-authenticated mutations and derive the actor from the verified session. Treat client-supplied role, membership, floor ownership, and history cursor as untrusted.

Rate-limit guest creation and define session expiry. Keep phone collection, OTP delivery, and cross-device recovery outside the pilot. Never log guest-session credentials, bearer tokens, transcript bodies, or provider keys. Revalidate membership on room switch, socket reconnect, task updates, and media access. Define consent, storage retention, and deletion for voice clips and recaps before production.

Use HTTPS for deployed browsing and audio capture. Verify session isolation, former-member access, late-join history, and secret redaction against the implemented provider. Keep all speech models on Sarvam. No MCP connection is required by this project. [Sarvam hackathon FAQ](https://www.sarvam.ai/year-end-hackathon/faq)
