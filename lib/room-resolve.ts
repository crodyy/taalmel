/** Room-code URL helpers. The Room page is keyed by `?room=CODE`; bare `/room`
 * must always resolve through the guest session, never render a dead room. */

export function normalizeRoomCode(raw: string | null | undefined): string {
  return (raw ?? '').trim().toUpperCase();
}

/** Coded room URL. Never link to bare `/room`. */
export function roomUrl(code: string): string {
  return `/room?room=${normalizeRoomCode(code)}`;
}

/**
 * Accepts a raw 6-char code or a pasted invite link (`...?room=CODE`).
 * Returns the normalized code, or null when invalid.
 * Valid codes are exactly 6 ASCII letters/digits.
 */
export function extractRoomCode(input: string): string | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;
  let candidate = raw;
  const roomParam = /[?&]room=([^&#]*)/i.exec(raw);
  if (roomParam) {
    try {
      candidate = decodeURIComponent(roomParam[1]);
    } catch {
      candidate = roomParam[1];
    }
  }
  const code = candidate
    .trim()
    .toUpperCase()
    .split(/[^A-Z0-9]/)[0];
  return /^[A-Z0-9]{6}$/.test(code) ? code : null;
}
