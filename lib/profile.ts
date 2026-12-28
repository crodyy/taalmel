import type { Member, Profile } from './types';

const PROFILE_KEY = 'taalmel:profile';
const RECENT_KEY = 'taalmel:recent-rooms';
const sessionKey = (code: string) => `taalmel:session:${code.toUpperCase()}`;

export function uid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function loadProfile(): Profile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? (JSON.parse(raw) as Profile) : null;
  } catch {
    return null;
  }
}

export function saveProfile(p: Profile) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
}

export interface RoomSession {
  member: Member;
  token: string;
}

/** Per-tab member identity and room-scoped session token. */
export function loadSession(code: string): RoomSession | null {
  try {
    const raw = sessionStorage.getItem(sessionKey(code));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'member' in parsed &&
      'token' in parsed &&
      typeof (parsed as { token?: unknown }).token === 'string'
    ) {
      return parsed as RoomSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSession(code: string, session: RoomSession) {
  sessionStorage.setItem(sessionKey(code), JSON.stringify(session));
}

export function clearSession(code: string) {
  sessionStorage.removeItem(sessionKey(code));
}

export interface RecentRoom {
  code: string;
  name: string;
  lastAt: number;
}

export function loadRecentRooms(): RecentRoom[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as RecentRoom[];
  } catch {
    return [];
  }
}

export function rememberRoom(code: string, name: string) {
  const upper = code.toUpperCase();
  const rooms = loadRecentRooms().filter((r) => r.code !== upper);
  rooms.unshift({ code: upper, name, lastAt: Date.now() });
  localStorage.setItem(RECENT_KEY, JSON.stringify(rooms.slice(0, 12)));
}

export type VoicePreset = 'male' | 'female';
export type RecapLanguage = 'en' | 'self';
export type AvatarVariant = 'female' | 'male' | 'other';

const VOICE_PRESET_KEY = 'taalmel:voicePreset';
const RECAP_LANGUAGE_KEY = 'taalmel:recapLanguage';
const AVATAR_VARIANT_KEY = 'taalmel:avatarVariant';

export function loadVoicePreset(): VoicePreset | null {
  try {
    const raw = localStorage.getItem(VOICE_PRESET_KEY);
    return raw === 'male' || raw === 'female' ? raw : null;
  } catch {
    return null;
  }
}

export function saveVoicePreset(preset: VoicePreset) {
  localStorage.setItem(VOICE_PRESET_KEY, preset);
}

export function loadRecapLanguage(): RecapLanguage {
  try {
    return localStorage.getItem(RECAP_LANGUAGE_KEY) === 'en' ? 'en' : 'self';
  } catch {
    return 'self';
  }
}

export function saveRecapLanguage(value: RecapLanguage) {
  localStorage.setItem(RECAP_LANGUAGE_KEY, value);
}

export function loadAvatarVariant(): AvatarVariant {
  try {
    const raw = localStorage.getItem(AVATAR_VARIANT_KEY);
    return raw === 'male' || raw === 'female' ? raw : 'other';
  } catch {
    return 'other';
  }
}

export function saveAvatarVariant(value: AvatarVariant) {
  localStorage.setItem(AVATAR_VARIANT_KEY, value);
}

