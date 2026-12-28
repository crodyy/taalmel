import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

export function generateRoomCode(): string {
  const bytes = randomBytes(ROOM_CODE_LENGTH);
  let code = '';

  for (const byte of bytes) {
    // The alphabet has 32 characters, so byte % 32 is uniform.
    const character = ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length];
    if (character !== undefined) {
      code += character;
    }
  }

  return code;
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function sessionTokenMatches(token: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashSessionToken(token), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');

  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function extractBearerToken(authorization: string | undefined): string | null {
  if (typeof authorization !== 'string') {
    return null;
  }

  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

export function normalizeRoomCode(code: string): string {
  return code.trim().toUpperCase();
}

export const GUEST_COOKIE_NAME = 'tm_guest';
export const GUEST_COOKIE_MAX_AGE_SECONDS = 2592000;

export function parseCookieHeader(header: string | undefined, name: string): string | null {
  if (typeof header !== 'string') {
    return null;
  }
  for (const part of header.split(';')) {
    const [rawKey, ...rest] = part.split('=');
    if (rawKey?.trim() === name) {
      const value = rest.join('=').trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

export function buildGuestCookie(
  token: string,
  options: { secure: boolean; maxAgeSeconds?: number },
): string {
  const parts = [
    `${GUEST_COOKIE_NAME}=${token}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${options.maxAgeSeconds ?? GUEST_COOKIE_MAX_AGE_SECONDS}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildGuestCookieClear(options: { secure: boolean }): string {
  return buildGuestCookie('', { ...options, maxAgeSeconds: 0 });
}
