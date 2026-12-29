import type {
  BilingualSummary,
  Language,
  Member,
  Role,
  RoomState,
  Task,
} from './types';
import { loadSession } from './profile';

const DEFAULT_API_URL = 'http://localhost:4000';

export function apiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  return (configured && configured.length > 0 ? configured : DEFAULT_API_URL).replace(/\/+$/, '');
}

/**
 * HTTP API origin. Defaults to same-origin (''), so in production requests go
 * through the Vercel rewrite to the Render API and the guest cookie is
 * first-party. Local dev sets NEXT_PUBLIC_HTTP_BASE_URL=http://localhost:4000.
 * Socket.IO keeps using apiBaseUrl() (direct to the API origin).
 */
export function httpBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_HTTP_BASE_URL?.trim();
  return (configured ?? '').replace(/\/+$/, '');
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface ErrorResponse {
  status?: string;
  code?: string;
  message?: string;
  requestId?: string;
}

export interface CreatedRoom {
  code: string;
  name: string;
}

export interface RoomPreview {
  code: string;
  name: string;
  memberCount: number;
}

export interface JoinRoomResult {
  member: Member;
  token?: string;
}

export interface UpdateMemberInput {
  name?: string;
  language?: Language;
  role?: Role;
  voicePreset?: 'male' | 'female' | null;
}

/** Pings the health endpoint (same-origin base resolution as other calls) to wake a sleeping free-tier server. Throws on failure/timeout. */
export async function pingHealth(timeoutMs = 8000): Promise<void> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${httpBaseUrl()}/api/v1/health`, {
      credentials: 'include',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new ApiError(response.status, 'HEALTH_FAILED', 'The server is not ready yet.');
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the server. Check your connection and try again.',
    );
  } finally {
    window.clearTimeout(timer);
  }
}

async function request<T>(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  let response: Response;
  try {
    response = await fetch(`${httpBaseUrl()}${path}`, {
      method: options.method ?? 'GET',
      headers,
      credentials: 'include',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the server. Check your connection and try again.',
    );
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const errorBody = (data ?? {}) as ErrorResponse;
    throw new ApiError(
      response.status,
      errorBody.code ?? 'REQUEST_FAILED',
      errorBody.message ?? 'The request failed. Please try again.',
    );
  }

  return data as T;
}

export function apiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please try again.';
}

export function createRoom(name: string): Promise<CreatedRoom> {
  return request<CreatedRoom>('/api/v1/rooms', {
    method: 'POST',
    body: { name },
  });
}

export function previewRoom(code: string): Promise<RoomPreview> {
  return request<RoomPreview>(`/api/v1/rooms/${encodeURIComponent(code)}/preview`);
}

export function fetchRoom(code: string, token: string): Promise<RoomState> {
  return request<RoomState>(`/api/v1/rooms/${encodeURIComponent(code)}`, { token });
}

export function joinRoom(code: string, member: Member, token?: string): Promise<JoinRoomResult> {
  return request<JoinRoomResult>(`/api/v1/rooms/${encodeURIComponent(code)}/join`, {
    method: 'POST',
    token,
    body: member,
  });
}

export interface GuestSession {
  guest: { id: string; name: string; role: string };
  expiresAt: string;
  activeRoomCode: string | null;
  /** Null when the guest has no active room (matches GET /guest-sessions/me). */
  activeMembership: {
    roomId: string;
    memberId: string;
    language: Language;
    historyAfterSeq: number;
  } | null;
}

/** Creates (or reuses server-side) the browser guest session; sets the HttpOnly cookie. */
export function createGuestSession(name: string, role: Role): Promise<GuestSession> {
  return request<GuestSession>('/api/v1/guest-sessions', {
    method: 'POST',
    body: { name, role },
  });
}

/** Returns the cookie-identified guest session, or throws 401 when absent. */
export function fetchGuestSessionMe(): Promise<GuestSession> {
  return request<GuestSession>('/api/v1/guest-sessions/me');
}

export interface MyRooms {
  created: CreatedRoom[];
  active: CreatedRoom | null;
  past: CreatedRoom[];
}

/** Rooms for the cookie-identified guest, deduped server-side Created > Active > Past. */
export function listMyRooms(): Promise<MyRooms> {
  return request<MyRooms>('/api/v1/guest-sessions/me/rooms');
}

/**
 * Permanently deletes a room (owner only; 403 otherwise). Sends the guest
 * cookie always, plus the room bearer token when a session exists locally.
 */
export async function deleteRoom(code: string): Promise<void> {
  const normalized = code.trim().toUpperCase();
  await request<{ deleted: boolean; code: string }>(
    `/api/v1/rooms/${encodeURIComponent(normalized)}`,
    { method: 'DELETE', token: loadSession(normalized)?.token },
  );
}

/** Joins as the cookie-identified guest; language locks for the meeting. */
export function joinRoomAsGuest(code: string, language: Language): Promise<JoinRoomResult> {
  return request<JoinRoomResult>(`/api/v1/rooms/${encodeURIComponent(code)}/join`, {
    method: 'POST',
    body: { language },
  });
}

/** Short-lived room-scoped Socket.IO credential, issued after guest validation. */
export function issueSocketCredential(code: string): Promise<{ token: string; expiresAt: string }> {
  return request<{ token: string; expiresAt: string }>(
    `/api/v1/rooms/${encodeURIComponent(code)}/socket-credential`,
    { method: 'POST', body: {} },
  );
}

export async function updateMember(
  code: string,
  memberId: string,
  patch: UpdateMemberInput,
  token: string,
): Promise<Member> {
  const result = await request<{ member: Member }>(
    `/api/v1/rooms/${encodeURIComponent(code)}/members/${encodeURIComponent(memberId)}`,
    {
      method: 'PATCH',
      token,
      body: {
        ...patch,
        ...(patch.voicePreset !== undefined ? { voicePreset: patch.voicePreset } : {}),
      },
    },
  );
  return result.member;
}

export function leaveRoom(
  code: string,
  memberId: string,
  token: string,
): Promise<{ memberId: string; leftAt: string }> {
  return request<{ memberId: string; leftAt: string }>(
    `/api/v1/rooms/${encodeURIComponent(code)}/members/${encodeURIComponent(memberId)}`,
    {
      method: 'DELETE',
      token,
    },
  );
}

async function sendAndParseError(response: Response): Promise<void> {
  if (response.ok) return;
  const text = await response.text();
  let data: ErrorResponse;
  try {
    data = text ? (JSON.parse(text) as ErrorResponse) : {};
  } catch {
    data = {};
  }
  throw new ApiError(
    response.status,
    data.code ?? 'REQUEST_FAILED',
    data.message ?? 'The request failed. Please try again.',
  );
}

export async function sendRoomMessage(
  code: string,
  token: string,
  input: {
    clientId: string;
    text?: string;
    audio?: Blob;
    durationSeconds?: number;
    turnToken?: number;
  },
): Promise<RoomState> {
  const form = new FormData();
  form.set('clientId', input.clientId);
  if (input.turnToken !== undefined) form.set('turnToken', String(input.turnToken));
  if (input.text !== undefined) form.set('text', input.text);
  if (input.durationSeconds !== undefined)
    form.set('durationSeconds', String(input.durationSeconds));
  if (input.audio !== undefined) {
    form.set('file', input.audio, 'recording.webm');
  }
  let response: Response;
  try {
    response = await fetch(`${httpBaseUrl()}/api/v1/rooms/${encodeURIComponent(code)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'include',
      body: form,
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the server. Check your connection and try again.',
    );
  }
  if (!response.ok) {
    await sendAndParseError(response);
  }
  return ((await response.json()) as { state: RoomState }).state;
}

export interface TaskResult {
  task: Task | null;
  state: RoomState;
}

export function createTask(
  code: string,
  token: string,
  input: { sourceMessageId?: string; action: string; location?: string; headcount?: number },
): Promise<TaskResult> {
  return request<TaskResult>(`/api/v1/rooms/${encodeURIComponent(code)}/tasks`, {
    method: 'POST',
    token,
    body: input,
  });
}

export function updateTask(
  code: string,
  token: string,
  taskId: string,
  patch: { action?: string; location?: string; headcount?: number; status?: string },
): Promise<TaskResult> {
  return request<TaskResult>(
    `/api/v1/rooms/${encodeURIComponent(code)}/tasks/${encodeURIComponent(taskId)}`,
    { method: 'PATCH', token, body: patch },
  );
}

export function respondTask(
  code: string,
  token: string,
  taskId: string,
  action: 'accept' | 'undo' | 'done',
): Promise<TaskResult> {
  return request<TaskResult>(
    `/api/v1/rooms/${encodeURIComponent(code)}/tasks/${encodeURIComponent(taskId)}/respond`,
    { method: 'POST', token, body: { action } },
  );
}

/** One request returns both variants: canonical English + native translation (or null). */
export function summarizeRoom(code: string, token: string): Promise<BilingualSummary> {
  return request<BilingualSummary>(`/api/v1/rooms/${encodeURIComponent(code)}/summary`, {
    method: 'POST',
    token,
    body: {},
  });
}

export async function fetchSummaryAudioBlob(
  code: string,
  summaryId: string,
  token: string,
): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(
      `${httpBaseUrl()}/api/v1/rooms/${encodeURIComponent(code)}/summaries/${encodeURIComponent(summaryId)}/audio`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        credentials: 'include',
      },
    );
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the server. Check your connection and try again.',
    );
  }
  await sendAndParseError(response);
  return response.blob();
}

export async function fetchAudioBlob(
  code: string,
  messageId: string,
  kind: 'original' | Language,
  token: string,
): Promise<Blob> {
  const path =
    kind === 'original'
      ? `/api/v1/rooms/${encodeURIComponent(code)}/messages/${encodeURIComponent(messageId)}/audio`
      : `/api/v1/rooms/${encodeURIComponent(code)}/messages/${encodeURIComponent(messageId)}/renditions/${encodeURIComponent(kind)}/audio`;
  let response: Response;
  try {
    response = await fetch(`${httpBaseUrl()}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'include',
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the server. Check your connection and try again.',
    );
  }
  await sendAndParseError(response);
  return response.blob();
}

/** Sarvam voice preview audio for the guest's selected preset (guest cookie auth). */
export async function previewVoiceAudio(
  language: Language,
  voicePreset: 'male' | 'female',
): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(`${httpBaseUrl()}/api/v1/guest-sessions/voice-preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ language, voicePreset }),
    });
  } catch {
    throw new ApiError(
      0,
      'NETWORK_ERROR',
      'Unable to reach the server. Check your connection and try again.',
    );
  }
  await sendAndParseError(response);
  return response.blob();
}
