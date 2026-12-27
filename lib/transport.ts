import { io, type Socket } from 'socket.io-client';
import {
  ApiError,
  apiBaseUrl,
  createRoom as createRoomApi,
  fetchAudioBlob,
  fetchRoom,
  joinRoom as joinRoomApi,
  leaveRoom as leaveRoomApi,
  previewRoom,
  sendRoomMessage,
  updateMember as updateMemberApi,
  type RoomPreview,
} from './api';
import { clearSession, loadSession, saveSession, uid } from './profile';
import type { Language, Member, RoomState, Task } from './types';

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
  ): Promise<void>;
  fetchAudioUrl(code: string, messageId: string, kind: 'original' | Language): Promise<string>;
  updateTask(code: string, task: Task): void;
  respond(code: string, taskId: string, memberId: string, action: 'accept' | 'undo' | 'done'): void;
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

    const socket: RoomSocket = io(apiBaseUrl(), {
      autoConnect: true,
      reconnection: true,
      auth: (done) => {
        const current = loadSession(normalized);
        done({ token: current?.token ?? '' });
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
  ): Promise<void> {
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
    await sendRoomMessage(normalized, session.token, {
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

  // Tasks arrive in a later milestone; this keeps the interface stable.
  updateTask(_code: string, _task: Task): void {}

  respond(
    _code: string,
    _taskId: string,
    _memberId: string,
    _action: 'accept' | 'undo' | 'done',
  ): void {}
}

export const transport: Transport = new RealTransport();
