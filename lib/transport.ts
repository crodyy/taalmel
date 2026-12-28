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

export interface SubscribeOptions {
  onStatus?: (status: ConnectionStatus) => void;
  onError?: (message: string, code?: string) => void;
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
  join(code: string, member: Member): Promise<Member>;
  updateMember(code: string, member: Member): Promise<Member>;
  leave(code: string, memberId: string): Promise<void>;
  sendMessage(
    code: string,
    sender: Member,
    input: { text?: string; audio?: Blob; duration?: number },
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

interface ClientToServerEvents {
  'room:join': (payload: { code: string }) => void;
}

interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'member:joined': (payload: MemberChangePayload) => void;
  'member:updated': (payload: MemberChangePayload) => void;
  'member:left': (payload: MemberLeftPayload) => void;
  'room:error': (payload: RoomErrorPayload) => void;
}

type RoomSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}

class RealTransport implements Transport {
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
      socket.removeAllListeners();
      socket.disconnect();
    };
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
    input: { text?: string; audio?: Blob; duration?: number },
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
    return sendRoomMessage(normalized, session.token, {
      clientId: uid(),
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
