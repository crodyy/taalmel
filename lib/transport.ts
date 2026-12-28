import { io, type Socket } from 'socket.io-client';
import {
  ApiError,
  apiBaseUrl,
  createRoom as createRoomApi,
  createGuestSession as createGuestSessionApi,
  createTask as createTaskApi,
  fetchGuestSessionMe as fetchGuestSessionMeApi,
  fetchAudioBlob,
  fetchRoom,
  fetchSummaryAudioBlob,
  httpBaseUrl,
  issueSocketCredential as issueSocketCredentialApi,
  joinRoom as joinRoomApi,
  joinRoomAsGuest as joinRoomAsGuestApi,
  leaveRoom as leaveRoomApi,
  previewRoom,
  respondTask as respondTaskApi,
  sendRoomMessage,
  summarizeRoom,
  updateMember as updateMemberApi,
  updateTask as updateTaskApi,
  type RoomPreview,
} from './api';
import { clearSession, loadSession, saveSession, uid } from './profile';
import type { Language, Member, RoomState, RoomSummary, Task } from './types';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface FloorGrantedEvent {
  memberId: string;
  turnToken: number;
  expiresAt: string;
  revision: number;
}

export interface FloorReleasedEvent {
  memberId: string;
  turnToken: number;
  revision: number;
  reason: string;
}

export type FloorEvent =
  | ({ kind: 'granted' } & FloorGrantedEvent)
  | ({ kind: 'released' } & FloorReleasedEvent)
  | ({ kind: 'expired' } & FloorReleasedEvent);

export interface RenditionFailedEvent {
  messageId: string;
  language: Language;
  errorCode: string;
}

export type AcquireFloorResult =
  | { turnToken: number; expiresAt: string; revision: number }
  | { held: true; holderMemberId: string; expiresAt: string; retryAfterMs: number };

export interface FloorEndResult {
  released: boolean;
  revision?: number;
}

export interface SubscribeOptions {
  onStatus?: (status: ConnectionStatus) => void;
  onError?: (message: string, code?: string) => void;
  onFloor?: (event: FloorEvent) => void;
  onRenditionFailed?: (event: RenditionFailedEvent) => void;
}

/**
 * Transport seam: UI talks only to this interface.
 * Milestone 3 implements room lifecycle and member sync over REST + Socket.IO.
 * Messaging/task methods remain placeholders for later milestones.
 */
export interface Transport {
  createRoom(name: string): Promise<{ code: string; name: string }>;
  previewRoom(code: string): Promise<RoomPreview>;
  load(code: string): Promise<RoomState>;
  subscribe(code: string, cb: (s: RoomState) => void, options?: SubscribeOptions): () => void;
  acquireFloor(code: string): Promise<AcquireFloorResult>;
  releaseFloor(code: string, turnToken: number): Promise<FloorEndResult>;
  cancelFloor(code: string, turnToken: number): Promise<FloorEndResult>;
  join(code: string, member: Member): Promise<Member>;
  updateMember(code: string, member: Member): Promise<Member>;
  leave(code: string, memberId: string): Promise<void>;
  sendMessage(
    code: string,
    sender: Member,
    input: { text?: string; audio?: Blob; duration?: number; clientId?: string; turnToken?: number },
  ): Promise<RoomState>;
  fetchAudioUrl(code: string, messageId: string, kind: 'original' | Language): Promise<string>;
  summarize(code: string): Promise<RoomSummary>;
  fetchSummaryAudio(code: string, summaryId: string): Promise<Blob>;
  updateTask(code: string, task: Task): Promise<RoomState>;
  createTask(
    code: string,
    input: {
      sourceMessageId?: string;
      action: string;
      location?: string;
      headcount?: number;
    },
  ): Promise<RoomState>;
  respond(
    code: string,
    taskId: string,
    memberId: string,
    action: 'accept' | 'undo' | 'done',
  ): Promise<RoomState>;
}

interface MemberChangePayload {
  member: Member;
  state: RoomState;
}

interface MemberLeftPayload {
  memberId: string;
  state: RoomState;
}

interface RoomErrorPayload {
  code: string;
  message: string;
}

type FloorAcquireAck =
  | { ok: true; turnToken: number; expiresAt: string; revision: number }
  | { ok: false; code: 'FLOOR_HELD'; holderMemberId: string; expiresAt: string; retryAfterMs: number }
  | { ok: false; code: string; message: string };

type FloorEndAck =
  | { ok: true; revision: number }
  | { ok: false; code: 'STALE_TURN'; message: string }
  | { ok: false; code: string; message: string };

interface ClientToServerEvents {
  'room:join': (payload: { code: string }) => void;
  'floor:acquire': (
    payload: { clientRequestId?: string },
    callback: (ack: FloorAcquireAck) => void,
  ) => void;
  'floor:release': (payload: { turnToken: number }, callback: (ack: FloorEndAck) => void) => void;
  'floor:cancel': (payload: { turnToken: number }, callback: (ack: FloorEndAck) => void) => void;
}

interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'member:joined': (payload: MemberChangePayload) => void;
  'member:updated': (payload: MemberChangePayload) => void;
  'member:left': (payload: MemberLeftPayload) => void;
  'room:error': (payload: RoomErrorPayload) => void;
  'floor:granted': (payload: FloorGrantedEvent) => void;
  'floor:released': (payload: FloorReleasedEvent) => void;
  'floor:expired': (payload: FloorReleasedEvent) => void;
  'rendition:failed': (payload: RenditionFailedEvent) => void;
}

type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

class RealTransport implements Transport {
  /** Single active subscription at a time in this app; floor methods reuse its socket. */
  private activeSocket: RoomSocket | null = null;
  private activeCode = '';

  createRoom(name: string) {
    return createRoomApi(name);
  }

  previewRoom(code: string) {
    return previewRoom(normalizeCode(code));
  }

  async load(code: string): Promise<RoomState> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }
    return fetchRoom(normalized, session.token);
  }

  subscribe(code: string, cb: (s: RoomState) => void, options?: SubscribeOptions): () => void {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      options?.onStatus?.('disconnected');
      options?.onError?.('Your session for this channel is missing. Please join again.');
      return () => {};
    }

    let credential: { token: string; expiresAt: string } | null = null;
    const socket: RoomSocket = io(apiBaseUrl(), {
      autoConnect: true,
      reconnection: true,
      auth: (done) => {
        void (async () => {
          if (
            credential !== null &&
            new Date(credential.expiresAt).getTime() > Date.now() + 30000
          ) {
            done({ token: credential.token });
            return;
          }
          try {
            credential = await issueSocketCredentialApi(normalized);
            done({ token: credential.token });
          } catch {
            const current = loadSession(normalized);
            done({ token: current?.token ?? '' });
          }
        })();
      },
    });

    let disposed = false;
    this.activeSocket = socket;
    this.activeCode = normalized;
    options?.onStatus?.('connecting');

    socket.on('connect', () => {
      if (disposed) return;
      options?.onStatus?.('connected');
      socket.emit('room:join', { code: normalized });
    });

    socket.on('room:state', (state) => {
      if (!disposed) cb(state);
    });

    socket.on('member:joined', (payload) => {
      if (!disposed) cb(payload.state);
    });

    socket.on('member:updated', (payload) => {
      if (!disposed) cb(payload.state);
    });

    socket.on('member:left', (payload) => {
      if (!disposed) cb(payload.state);
    });

    socket.on('room:error', (payload) => {
      if (!disposed) options?.onError?.(payload.message, payload.code);
    });

    socket.on('floor:granted', (payload) => {
      if (!disposed) options?.onFloor?.({ kind: 'granted', ...payload });
    });
    socket.on('floor:released', (payload) => {
      if (!disposed) options?.onFloor?.({ kind: 'released', ...payload });
    });
    socket.on('floor:expired', (payload) => {
      if (!disposed) options?.onFloor?.({ kind: 'expired', ...payload });
    });
    socket.on('rendition:failed', (payload) => {
      if (!disposed) options?.onRenditionFailed?.(payload);
    });

    socket.on('disconnect', (reason) => {
      if (disposed) return;
      options?.onStatus?.(reason === 'io client disconnect' ? 'disconnected' : 'reconnecting');
    });

    socket.on('connect_error', (error) => {
      if (disposed) return;
      options?.onStatus?.(socket.active ? 'reconnecting' : 'disconnected');
      options?.onError?.(
        error.message === 'UNAUTHENTICATED'
          ? 'Your session is no longer valid. Please join the channel again.'
          : 'Unable to connect to the realtime server. Reconnecting…',
      );
    });

    return () => {
      disposed = true;
      if (this.activeSocket === socket) {
        this.activeSocket = null;
        this.activeCode = '';
      }
      socket.removeAllListeners();
      socket.disconnect();
    };
  }

  private floorSocket(code: string): RoomSocket {
    const normalized = normalizeCode(code);
    if (!this.activeSocket || this.activeCode !== normalized) {
      throw new Error('Not connected to this channel yet. Please try again.');
    }
    return this.activeSocket;
  }

  async acquireFloor(code: string): Promise<AcquireFloorResult> {
    const socket = this.floorSocket(code);
    let ack: FloorAcquireAck;
    try {
      ack = (await socket
        .timeout(5000)
        .emitWithAck('floor:acquire', {})) as FloorAcquireAck;
    } catch {
      throw new Error('Could not take the floor. Please try again.');
    }
    if (ack.ok) {
      return { turnToken: ack.turnToken, expiresAt: ack.expiresAt, revision: ack.revision };
    }
    if (ack.code === 'FLOOR_HELD' && 'holderMemberId' in ack) {
      return {
        held: true,
        holderMemberId: ack.holderMemberId,
        expiresAt: ack.expiresAt,
        retryAfterMs: ack.retryAfterMs,
      };
    }
    throw new Error('message' in ack && ack.message ? ack.message : ack.code);
  }

  private async floorEnd(
    event: 'floor:release' | 'floor:cancel',
    code: string,
    turnToken: number,
  ): Promise<FloorEndResult> {
    const socket = this.floorSocket(code);
    let ack: FloorEndAck;
    try {
      ack = (await socket.timeout(5000).emitWithAck(event, { turnToken })) as FloorEndAck;
    } catch {
      throw new Error('Could not release the floor. Please try again.');
    }
    if (ack.ok) return { released: true, revision: ack.revision };
    if (ack.code === 'STALE_TURN') return { released: false };
    throw new Error('message' in ack && ack.message ? ack.message : ack.code);
  }

  releaseFloor(code: string, turnToken: number): Promise<FloorEndResult> {
    return this.floorEnd('floor:release', code, turnToken);
  }

  cancelFloor(code: string, turnToken: number): Promise<FloorEndResult> {
    return this.floorEnd('floor:cancel', code, turnToken);
  }

  async join(code: string, member: Member): Promise<Member> {
    const normalized = normalizeCode(code);
    const existing = loadSession(normalized);

    // Guest path: reuse the browser guest session when the cookie exists,
    // otherwise create one. Falls back to the legacy join only when the
    // server does not expose guest sessions yet (404).
    try {
      let hasGuest = false;
      try {
        await fetchGuestSessionMeApi();
        hasGuest = true;
      } catch {
        hasGuest = false;
      }
      if (!hasGuest) {
        await createGuestSessionApi(member.name, member.role);
      }
      const result = await joinRoomAsGuestApi(normalized, member.language);
      const token =
        result.token ??
        (existing && existing.member.id === result.member.id ? existing.token : undefined);
      if (!token) {
        throw new ApiError(500, 'SESSION_ERROR', 'The server did not return a member session token.');
      }
      saveSession(normalized, { member: result.member, token });
      return result.member;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) {
        throw error;
      }
      // Legacy fallback below.
    }

    const existingToken = existing && existing.member.id === member.id ? existing.token : undefined;
    const result = await joinRoomApi(normalized, member, existingToken);
    const token =
      result.token ??
      (existing && existing.member.id === result.member.id ? existing.token : undefined);

    if (!token) {
      throw new ApiError(500, 'SESSION_ERROR', 'The server did not return a member session token.');
    }

    saveSession(normalized, { member: result.member, token });
    return result.member;
  }

  async updateMember(code: string, member: Member): Promise<Member> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }

    const updated = await updateMemberApi(
      normalized,
      member.id,
      { name: member.name, language: member.language, role: member.role },
      session.token,
    );
    saveSession(normalized, { member: updated, token: session.token });
    return updated;
  }

  async leave(code: string, memberId: string): Promise<void> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }

    await leaveRoomApi(normalized, memberId, session.token);
    clearSession(normalized);
  }

  async sendMessage(
    code: string,
    sender: Member,
    input: { text?: string; audio?: Blob; duration?: number; clientId?: string; turnToken?: number },
  ): Promise<RoomState> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }
    void sender;
    const clientId = input.clientId ?? uid();
    if (input.turnToken !== undefined) {
      // Lead owns lib/api.ts `sendRoomMessage` (no turnToken field yet), so the
      // floor-token multipart send lives here until that helper grows the field.
      // Audio accepted → 202; duplicate resend → 200. Both carry `{ state }`.
      const form = new FormData();
      form.set('clientId', clientId);
      form.set('turnToken', String(input.turnToken));
      if (input.duration !== undefined) form.set('durationSeconds', String(input.duration));
      if (input.audio !== undefined) form.set('file', input.audio, 'recording.webm');
      let response: Response;
      try {
        response = await fetch(
          `${httpBaseUrl()}/api/v1/rooms/${encodeURIComponent(normalized)}/messages`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${session.token}` },
            credentials: 'include',
            body: form,
          },
        );
      } catch {
        throw new ApiError(0, 'NETWORK_ERROR', 'Unable to reach the server. Check your connection and try again.');
      }
      if (!response.ok) {
        const text = await response.text();
        let codeOr = 'REQUEST_FAILED';
        let message = 'The request failed. Please try again.';
        try {
          const data = text ? (JSON.parse(text) as { code?: string; message?: string }) : {};
          if (data.code) codeOr = data.code;
          if (data.message) message = data.message;
        } catch {
          // keep defaults
        }
        throw new ApiError(response.status, codeOr, message);
      }
      return ((await response.json()) as { state: RoomState }).state;
    }
    return sendRoomMessage(normalized, session.token, {
      clientId,
      ...(input.text !== undefined ? { text: input.text } : {}),
      ...(input.audio !== undefined ? { audio: input.audio } : {}),
      ...(input.duration !== undefined ? { durationSeconds: input.duration } : {}),
    });
  }

  async fetchAudioUrl(
    code: string,
    messageId: string,
    kind: 'original' | Language,
  ): Promise<string> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }
    const blob = await fetchAudioBlob(normalized, messageId, kind, session.token);
    return URL.createObjectURL(blob);
  }

  async summarize(code: string): Promise<RoomSummary> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }
    return summarizeRoom(normalized, session.token);
  }

  async fetchSummaryAudio(code: string, summaryId: string): Promise<Blob> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }
    return fetchSummaryAudioBlob(normalized, summaryId, session.token);
  }

  async updateTask(code: string, task: Task): Promise<RoomState> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }
    const result = await updateTaskApi(normalized, session.token, task.id, {
      action: task.action,
      location: task.location,
      headcount: task.headcount,
      status: task.status,
    });
    return result.state;
  }

  async createTask(
    code: string,
    input: {
      sourceMessageId?: string;
      action: string;
      location?: string;
      headcount?: number;
    },
  ): Promise<RoomState> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }
    const created = await createTaskApi(normalized, session.token, input);
    return created.state;
  }

  async respond(
    code: string,
    taskId: string,
    memberId: string,
    action: 'accept' | 'undo' | 'done',
  ): Promise<RoomState> {
    const normalized = normalizeCode(code);
    const session = loadSession(normalized);
    if (!session) {
      throw new ApiError(
        401,
        'UNAUTHENTICATED',
        'Your session for this channel is missing. Please join again.',
      );
    }
    void memberId; // server acts on the authenticated member
    const result = await respondTaskApi(normalized, session.token, taskId, action);
    return result.state;
  }
}

export const transport: Transport = new RealTransport();
