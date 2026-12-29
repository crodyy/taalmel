# Interface Design

Use UI UX Pro Max for interaction, accessibility, and responsive review, and design-taste-frontend for visual polish on Taalmel’s existing Next.js interface. Take terracotta, warm cream, and dark ink from the supplied logo. Keep one type scale, alignment grid, control family, and focus treatment. Use the supplied avatar sheet as visual direction until the individual assets arrive. Keep the artwork associated with the person and show language separately.

## Invite and connection

Start the connection check when the invite opens. If startup is slow on Render’s free plan, show **Waking up the server** and explain: “Taalmel uses Render’s free hosting, so the server goes to sleep when it’s idle. Waking it up can take about a minute. You can enter your name and choose a listening language while you wait.” Preserve form entries, enable **Join as guest** when the API responds, and offer **Retry connection** after a bounded wait. In a joined room, show **Reconnecting…**. [Render free hosting](https://render.com/docs/free#spinning-down-on-idle)

## Room

Center the room title and participant strip. Use an avatar and name for each participant, with a compact overflow list. A steady terracotta ring and **Speaking** label show who holds the floor. Label translated playback separately so people can tell whose clip they hear while somebody else speaks. Use text as well as color and honor reduced motion.

Keep the active request and latest messages within view above the sticky **Hold to talk** control. Reserve space for the composer and phone safe area. Place **Mute** within reach and put search, copy invite, participant details, and leave behind the room menu. Show the locked listening language as a read-only label. Retain keyboard and typed alternatives.

Message rows show the listener’s selected rendition, its status, and replay. Remove the current **Other languages** drawer from the pilot feed. Keep **Play original** available as the explicit fallback.

## Settings

Use one centered column for profile, avatar, listening language, **My translated voice**, and device checks. Offer **Male** and **Female** voice presets with a short **Preview voice** action. Explain that other people hear this preset in their own listening language. Use native-script language labels where available. Show voice options only for verified configurations. Keep settings understandable at narrow widths and with text zoom.

## Verification

Review actual UI at 390, 768, 1024, and 1440 pixels. Check mobile keyboard overlap, distinct floor and playback states, visible focus, readable contrast, and text expansion in Indian scripts.
