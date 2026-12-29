import { Server, type Socket } from 'socket.io';
import type { FastifyInstance } from 'fastify';
import type { Env } from '../config/env.js';
import { AppError } from '../errors/app-error.js';
import { parseInput, socketJoinPayloadSchema } from '../rooms/schemas.js';
import type { RoomService, SocketSession } from '../rooms/service.js';
import type { Member, RoomState } from '../rooms/types.js';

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

interface FloorGrantedPayload {
  memberId: string;
  turnToken: number;
  expiresAt: string;
  revision: number;
}

interface FloorReleasedPayload {
  memberId: string;
  turnToken: number;
  revision: number;
  reason: string;
}

interface RenditionFailedPayload {
  messageId: string;
  language: string;
  errorCode: string;
}

interface RoomDeletedPayload {
  code: string;
  message: string;
}

type FloorAcquireAck =
  | { ok: true; turnToken: number; expiresAt: string; revision: number }
  | { ok: false; code: 'FLOOR_HELD'; holderMemberId: string; expiresAt: string; retryAfterMs: number }
  | { ok: false; code: string; message: string };

type FloorReleaseAck =
  | { ok: true; revision: number }
  | { ok: false; code: string; message: string };

interface ClientToServerEvents {
  'room:join': (payload: unknown) => void;
  'floor:acquire': (payload: unknown, ack: (result: FloorAcquireAck) => void) => void;
  'floor:release': (payload: unknown, ack: (result: FloorReleaseAck) => void) => void;
  'floor:cancel': (payload: unknown, ack: (result: FloorReleaseAck) => void) => void;
}

interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'member:joined': (payload: MemberChangePayload) => void;
  'member:updated': (payload: MemberChangePayload) => void;
  'member:left': (payload: MemberLeftPayload) => void;
  'room:error': (payload: RoomErrorPayload) => void;
  'floor:granted': (payload: FloorGrantedPayload) => void;
  'floor:released': (payload: FloorReleasedPayload) => void;
  'floor:expired': (payload: FloorReleasedPayload) => void;
  'rendition:failed': (payload: RenditionFailedPayload) => void;
  'room:deleted': (payload: RoomDeletedPayload) => void;
}

interface InterServerEvents {
  ping: () => void;
}

interface SocketData {
  session?: SocketSession;
}

type TaalmelSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

export interface RealtimePublisher {
  publishMemberJoined(code: string, member: Member, state: RoomState): void;
  publishMemberUpdated(code: string, member: Member, state: RoomState): void;
  publishMemberLeft(code: string, memberId: string, state: RoomState): Promise<void>;
  publishState(code: string, state: RoomState): void;
  publishRenditionFailed(
    code: string,
    memberId: string,
    payload: RenditionFailedPayload,
  ): void;
  publishRoomDeleted(code: string): Promise<void>;
  disconnectRoomSockets(code: string): Promise<void>;
}

export interface Realtime {
  publisher: RealtimePublisher;
  close(): Promise<void>;
}

function roomChannel(code: string): string {
  return `taalmel:room:${code}`;
}

function authTokenFromHandshake(socket: TaalmelSocket): string | null {
  const auth: unknown = socket.handshake.auth;

  if (
    typeof auth === 'object' &&
    auth !== null &&
    'token' in auth &&
    typeof (auth as { token?: unknown }).token === 'string'
  ) {
    return (auth as { token: string }).token;
  }

  return null;
}

function errorPayload(error: unknown): RoomErrorPayload {
  if (error instanceof AppError) {
    return { code: error.code, message: error.message };
  }

  return { code: 'INTERNAL_ERROR', message: 'Unable to join this room' };
}

export function createRealtime(
  app: FastifyInstance,
  env: Pick<Env, 'WEB_ORIGINS'>,
  roomService: RoomService,
): Realtime {
  const io = new Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>(
    app.server,
    {
      serveClient: false,
      cors: {
        origin: env.WEB_ORIGINS,
        methods: ['GET', 'POST'],
        credentials: true,
      },
      connectionStateRecovery: {
        maxDisconnectionDuration: 2 * 60 * 1000,
        skipMiddlewares: false,
      },
    },
  );

  io.use((socket, next) => {
    void (async () => {
      try {
        const token = authTokenFromHandshake(socket);
        const authenticated = await roomService.authenticateSocketToken(token);
        socket.data.session = authenticated.session;
        next();
      } catch (error) {
        if (error instanceof AppError && error.statusCode === 401) {
          next(new Error('UNAUTHENTICATED'));
          return;
        }

        app.log.error({ err: error }, 'Socket authentication failed');
        next(new Error('INTERNAL_ERROR'));
      }
    })();
  });

  io.on('connection', (socket) => {
    socket.on('room:join', (payload) => {
      void (async () => {
        try {
          const parsed = parseInput(socketJoinPayloadSchema, payload);
          const session = socket.data.session;

          if (session === undefined) {
            throw new AppError(401, 'UNAUTHENTICATED', 'A valid member session is required');
          }

          const result = await roomService.joinSocketRoom(parsed.code, session);
          await socket.join(roomChannel(result.room.code));
          socket.emit('room:state', result.state);
        } catch (error) {
          const payloadForClient = errorPayload(error);
          if (payloadForClient.code === 'INTERNAL_ERROR') {
            app.log.error({ err: error }, 'Socket room join failed');
          }
          socket.emit('room:error', payloadForClient);
        }
      })();
    });

    socket.on('floor:acquire', (payload, ack) => {
      void (async () => {
        try {
          const session = socket.data.session;
          if (session === undefined) {
            ack({ ok: false, code: 'UNAUTHENTICATED', message: 'A valid member session is required' });
            return;
          }
          const clientRequestId =
            typeof payload === 'object' &&
            payload !== null &&
            'clientRequestId' in (payload as Record<string, unknown>) &&
            typeof (payload as { clientRequestId?: unknown }).clientRequestId === 'string'
              ? (payload as { clientRequestId: string }).clientRequestId
              : undefined;
          const result = await roomService.acquireFloor(session, clientRequestId);
          if (!result.granted) {
            ack({
              ok: false,
              code: 'FLOOR_HELD',
              holderMemberId: result.holderMemberId,
              expiresAt: result.expiresAt,
              retryAfterMs: result.retryAfterMs,
            });
            return;
          }
          ack({
            ok: true,
            turnToken: result.turnToken,
            expiresAt: result.expiresAt,
            revision: result.revision,
          });
          const channel = roomChannel(session.roomCode);
          if (result.previousExpired !== undefined) {
            io.to(channel).emit('floor:expired', {
              memberId: result.previousExpired.memberId,
              turnToken: result.previousExpired.turnToken,
              revision: result.revision,
              reason: 'expired',
            });
          }
          io.to(channel).emit('floor:granted', {
            memberId: session.memberId,
            turnToken: result.turnToken,
            expiresAt: result.expiresAt,
            revision: result.revision,
          });
        } catch (error) {
          app.log.error({ err: error }, 'Socket floor acquire failed');
          const payloadForClient = errorPayload(error);
          ack({ ok: false, code: payloadForClient.code, message: payloadForClient.message });
        }
      })();
    });

    const floorReleaseHandler =
      (reason: 'released' | 'cancelled') =>
      (payload: unknown, ack: (result: FloorReleaseAck) => void) => {
        void (async () => {
          try {
            const session = socket.data.session;
            if (session === undefined) {
              ack({ ok: false, code: 'UNAUTHENTICATED', message: 'A valid member session is required' });
              return;
            }
            const turnToken =
              typeof payload === 'object' && payload !== null && 'turnToken' in payload
                ? (payload as { turnToken?: unknown }).turnToken
                : undefined;
            if (typeof turnToken !== 'number' || !Number.isInteger(turnToken)) {
              ack({ ok: false, code: 'STALE_TURN', message: 'A valid turn token is required' });
              return;
            }
            const result = await roomService.releaseFloor(session, turnToken, reason);
            if (!result.released) {
              ack({ ok: false, code: 'STALE_TURN', message: 'This turn is no longer yours' });
              return;
            }
            ack({ ok: true, revision: result.revision });
            io.to(roomChannel(session.roomCode)).emit('floor:released', {
              memberId: session.memberId,
              turnToken,
              revision: result.revision,
              reason,
            });
          } catch (error) {
            app.log.error({ err: error }, 'Socket floor release failed');
            const payloadForClient = errorPayload(error);
            ack({ ok: false, code: payloadForClient.code, message: payloadForClient.message });
          }
        })();
      };

    socket.on('floor:release', floorReleaseHandler('released'));
    socket.on('floor:cancel', floorReleaseHandler('cancelled'));
  });

  const filterStateForSocket = (state: RoomState, session: SocketSession | undefined): RoomState => {
    // Task drafts are private to their creator. Broadcast payloads may carry
    // drafts (null-viewer buildState) solely so this filter can deliver each
    // draft to its owner; a socket without a session never receives drafts.
    const visible = state.tasks.filter(
      (t) => t.status !== 'draft' || (session !== undefined && t.createdBy === session.memberId),
    );
    // Cache-only per-listener localization for published tasks; a cache miss
    // keeps the broadcast original (buildState on join/HTTP warms the cache).
    const tasks =
      session === undefined
        ? visible
        : visible.map((t) => roomService.getCachedTaskLocalization(t, session.listeningLanguage));
    if (session === undefined) {
      return { ...state, tasks, hasPriorActivity: false };
    }
    return {
      ...state,
      tasks,
      // Broadcast builds are null-viewer (false); recompute per socket:
      // prior activity exists iff a message sits at/below this socket's
      // boundary in the broadcast payload (which carries all messages).
      hasPriorActivity:
        session.historyAfterSeq > 0 &&
        state.messages.some((m) => (m.roomSeq ?? 0) <= session.historyAfterSeq),
      messages: state.messages
        .filter((m) => (m.roomSeq ?? 0) > session.historyAfterSeq)
        .map((m) => {
          const isSender = m.senderId === session.memberId;
          return {
            ...m,
            renditions: m.renditions.filter((r) => r.language === session.listeningLanguage),
            ...(isSender
              ? {
                  renditionStatuses: m.renditions.map((r) => ({
                    language: r.language,
                    status: r.status,
                  })),
                }
              : {}),
          };
        }),
    };
  };

  const emitToRoom = async (
    code: string,
    send: (socket: TaalmelSocket) => void,
  ): Promise<void> => {
    const sockets = await io.in(roomChannel(code)).fetchSockets();
    for (const socket of sockets) {
      try {
        send(socket as unknown as TaalmelSocket);
      } catch (error) {
        app.log.error({ err: error }, 'Socket emit failed');
      }
    }
  };

  const publisher: RealtimePublisher = {
    publishMemberJoined(code, member, state) {
      void emitToRoom(code, (socket) => {
        socket.emit('member:joined', {
          member,
          state: filterStateForSocket(state, socket.data.session),
        });
      });
    },

    publishMemberUpdated(code, member, state) {
      void emitToRoom(code, (socket) => {
        socket.emit('member:updated', {
          member,
          state: filterStateForSocket(state, socket.data.session),
        });
      });
    },

    publishState(code, state) {
      void emitToRoom(code, (socket) => {
        socket.emit('room:state', filterStateForSocket(state, socket.data.session));
      });
    },

    publishRenditionFailed(code, memberId, payload) {
      void emitToRoom(code, (socket) => {
        if (socket.data.session?.memberId === memberId) {
          socket.emit('rendition:failed', payload);
        }
      });
    },

    publishRoomDeleted(code) {
      // Emitted while the room channel still exists (before the route
      // deletes rows and disconnects sockets). Socket.IO emit is sync
      // enqueue; the awaited route sequence preserves emit→delete→disconnect.
      io.in(roomChannel(code)).emit('room:deleted', {
        code,
        message: 'This room was deleted',
      });
      return Promise.resolve();
    },

    disconnectRoomSockets(code) {
      io.in(roomChannel(code)).disconnectSockets(true);
      return Promise.resolve();
    },

    async publishMemberLeft(code, memberId, state) {
      const channel = roomChannel(code);
      const sockets = await io.in(channel).fetchSockets();
      for (const socket of sockets) {
        socket.emit('member:left', {
          memberId,
          state: filterStateForSocket(state, socket.data.session),
        });
        if (socket.data.session?.memberId === memberId) {
          socket.leave(channel);
          socket.emit('room:error', {
            code: 'MEMBER_LEFT',
            message: 'You have left this room',
          });
        }
      }
    },
  };

  app.addHook('preClose', () => {
    io.disconnectSockets(true);
  });

  return {
    publisher,
    async close() {
      await io.close();
    },
  };
}
