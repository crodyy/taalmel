import type { Language, Member, Role, RoomState } from './types';

const DEFAULT_API_URL = 'http://localhost:4000';

export function apiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  return (configured && configured.length > 0 ? configured : DEFAULT_API_URL).replace(/\/+$/, '');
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
    response = await fetch(`${apiBaseUrl()}${path}`, {
      method: options.method ?? 'GET',
      headers,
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
      body: patch,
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
  input: { clientId: string; text?: string; audio?: Blob; durationSeconds?: number },
): Promise<void> {
  const form = new FormData();
  form.set('clientId', input.clientId);
  if (input.text !== undefined) form.set('text', input.text);
  if (input.durationSeconds !== undefined) form.set('durationSeconds', String(input.durationSeconds));
  if (input.audio !== undefined) {
    form.set('file', input.audio, 'recording.webm');
  }
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}/api/v1/rooms/${encodeURIComponent(code)}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach the server. Check your connection and try again.');
  }
  await sendAndParseError(response);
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
    response = await fetch(`${apiBaseUrl()}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach the server. Check your connection and try again.');
  }
  await sendAndParseError(response);
  return response.blob();
}
