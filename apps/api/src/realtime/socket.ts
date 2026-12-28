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

interface ClientToServerEvents {
  'room:join': (payload: unknown) => void;
}

interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'member:joined': (payload: MemberChangePayload) => void;
  'member:updated': (payload: MemberChangePayload) => void;
  'member:left': (payload: MemberLeftPayload) => void;
  'room:error': (payload: RoomErrorPayload) => void;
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
  });

  const filterStateForSocket = (state: RoomState, session: SocketSession | undefined): RoomState =>
    session === undefined
      ? state
      : {
          ...state,
          messages: state.messages.filter((m) => (m.roomSeq ?? 0) > session.historyAfterSeq),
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
