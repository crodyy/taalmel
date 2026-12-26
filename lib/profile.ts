import type { Member, Profile, RoomState } from "./types";

const PROFILE_KEY = "taalmel:profile";
const RECENT_KEY = "taalmel:recent-rooms";
const sessionKey = (code: string) => `taalmel:session:${code}`;

export function uid(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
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

/** Per-tab member identity: lets two tabs on one device be two different people. */
export function loadSessionMember(code: string): Member | null {
  try {
    const raw = sessionStorage.getItem(sessionKey(code));
    return raw ? (JSON.parse(raw) as Member) : null;
  } catch {
    return null;
  }
}

export function saveSessionMember(code: string, m: Member) {
  sessionStorage.setItem(sessionKey(code), JSON.stringify(m));
}

export function clearSessionMember(code: string) {
  sessionStorage.removeItem(sessionKey(code));
}

export interface RecentRoom { code: string; name: string; lastAt: number }

export function loadRecentRooms(): RecentRoom[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as RecentRoom[];
  } catch {
    return [];
  }
}

export function rememberRoom(code: string, name: string) {
  const rooms = loadRecentRooms().filter((r) => r.code !== code);
  rooms.unshift({ code, name, lastAt: Date.now() });
  localStorage.setItem(RECENT_KEY, JSON.stringify(rooms.slice(0, 12)));
}

export function roomCode(): string {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

export { sessionKey };
export type { RoomState };
