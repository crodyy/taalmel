import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { io as createClient, type Socket } from 'socket.io-client';
import { describe, expect, it } from 'vitest';
import type { Member, RoomState } from '../src/rooms/types.js';
import { createTestContext } from './helpers/test-app.js';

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

interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'member:joined': (payload: MemberChangePayload) => void;
  'member:updated': (payload: MemberChangePayload) => void;
  'member:left': (payload: MemberLeftPayload) => void;
  'room:error': (payload: RoomErrorPayload) => void;
}

interface ClientToServerEvents {
  'room:join': (payload: { code: string }) => void;
}

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

type ServerEventName = keyof ServerToClientEvents;

interface JoinedMember {
  response: Awaited<ReturnType<FastifyInstance['inject']>>;
  body: { member: Member; token?: string };
}

async function createRoom(app: FastifyInstance, name = 'Realtime room') {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/rooms',
    payload: { name },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ code: string; name: string }>();
}

async function joinMember(
  app: FastifyInstance,
  code: string,
  overrides: Partial<Member> = {},
): Promise<JoinedMember> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    payload: {
      id: randomUUID(),
      name: 'Riya',
      language: 'hi',
      role: 'organizer',
      ...overrides,
    },
  });
  return { response, body: response.json<{ member: Member; token?: string }>() };
}

function waitForEvent<K extends ServerEventName>(
  socket: ClientSocket,
  event: K,
  timeoutMs = 2000,
): Promise<Parameters<ServerToClientEvents[K]>[0]> {
  type Payload = Parameters<ServerToClientEvents[K]>[0];
  const source = socket as unknown as {
    on(name: string, listener: (payload: unknown) => void): void;
    off(name: string, listener: (payload: unknown) => void): void;
  };

  return new Promise((resolve, reject) => {
    const handler = (payload: unknown) => {
      clearTimeout(timer);
      source.off(event, handler);
      resolve(payload as Payload);
    };

    const timer = setTimeout(() => {
      source.off(event, handler);
      reject(new Error(`Timed out waiting for ${String(event)}`));
    }, timeoutMs);

    source.on(event, handler);
  });
}

function connectSocket(baseUrl: string, token?: string): Promise<ClientSocket> {
  const options: Parameters<typeof createClient>[1] = {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
  };

  if (token !== undefined) {
    options.auth = { token };
  }

  const socket = createClient(baseUrl, options);

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Timed out connecting socket'));
    }, 2000);

    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      socket.close();
      reject(error);
    });
  });
}

async function joinSocket(socket: ClientSocket, code: string): Promise<RoomState> {
  const statePromise = waitForEvent(socket, 'room:state');
  socket.emit('room:join', { code });
  return statePromise;
}

describe('Socket.IO authentication and room access', () => {
  it('rejects sockets without a valid session token', async () => {
    const { app } = createTestContext();

    try {
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      await expect(connectSocket(baseUrl)).rejects.toThrow('UNAUTHENTICATED');
      await expect(connectSocket(baseUrl, 'invalid-token')).rejects.toThrow('UNAUTHENTICATED');
    } finally {
      await app.close();
    }
  });

  it('accepts a valid session and rejects joining another room', async () => {
    const { app } = createTestContext();
    const sockets: ClientSocket[] = [];

    try {
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const roomA = await createRoom(app, 'A');
      const roomB = await createRoom(app, 'B');
      const memberA = await joinMember(app, roomA.code);
      const token = memberA.body.token ?? '';

      const socket = await connectSocket(baseUrl, token);
      sockets.push(socket);
      const state = await joinSocket(socket, roomA.code);
      expect(state.code).toBe(roomA.code);
      expect(state.members.map((member) => member.id)).toEqual([memberA.body.member.id]);

      const errorPromise = waitForEvent(socket, 'room:error');
      socket.emit('room:join', { code: roomB.code });
      const error = await errorPromise;
      expect(error.code).toBe('FORBIDDEN');
    } finally {
      for (const socket of sockets) socket.close();
      await app.close();
    }
  });
});

describe('realtime member synchronization', () => {
  it('broadcasts member joined, updated and left with authoritative state', async () => {
    const { app } = createTestContext();
    const sockets: ClientSocket[] = [];

    try {
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const room = await createRoom(app);
      const memberA = await joinMember(app, room.code, { name: 'Riya' });
      const tokenA = memberA.body.token ?? '';

      const socketA = await connectSocket(baseUrl, tokenA);
      sockets.push(socketA);
      const initialState = await joinSocket(socketA, room.code);
      expect(initialState.members).toHaveLength(1);

      const joinedPromise = waitForEvent(socketA, 'member:joined');
      const memberB = await joinMember(app, room.code, {
        name: 'Ravi',
        language: 'te',
        role: 'volunteer',
      });
      const joined = await joinedPromise;
      expect(joined.member).toEqual(memberB.body.member);
      expect(joined.state.members.map((member) => member.id)).toEqual([
        memberA.body.member.id,
        memberB.body.member.id,
      ]);

      const tokenB = memberB.body.token ?? '';
      const updatedPromise = waitForEvent(socketA, 'member:updated');
      const updateResponse = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${room.code}/members/${memberB.body.member.id}`,
        headers: { authorization: `Bearer ${tokenB}` },
        payload: { language: 'en' },
      });
      expect(updateResponse.statusCode).toBe(200);
      const updated = await updatedPromise;
      expect(updated.member.language).toBe('en');
      expect(
        updated.state.members.find((member) => member.id === memberB.body.member.id)?.language,
      ).toBe('en');

      const socketB = await connectSocket(baseUrl, tokenB);
      sockets.push(socketB);
      const stateB = await joinSocket(socketB, room.code);
      expect(stateB.members).toHaveLength(2);

      const leftPromise = waitForEvent(socketA, 'member:left');
      const leaveResponse = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.code}/members/${memberB.body.member.id}`,
        headers: { authorization: `Bearer ${tokenB}` },
      });
      expect(leaveResponse.statusCode).toBe(200);
      const left = await leftPromise;
      expect(left.memberId).toBe(memberB.body.member.id);
      expect(left.state.members.map((member) => member.id)).toEqual([memberA.body.member.id]);
    } finally {
      for (const socket of sockets) socket.close();
      await app.close();
    }
  });
});

describe('reconnection and state restoration', () => {
  it('keeps membership on disconnect and restores full state after reauth/rejoin', async () => {
    const { app } = createTestContext();
    const sockets: ClientSocket[] = [];

    try {
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const room = await createRoom(app);
      const memberA = await joinMember(app, room.code, { name: 'Riya' });
      const memberB = await joinMember(app, room.code, { name: 'Ravi', language: 'hi' });
      const tokenA = memberA.body.token ?? '';
      const tokenB = memberB.body.token ?? '';

      const socketA = await connectSocket(baseUrl, tokenA);
      sockets.push(socketA);
      await joinSocket(socketA, room.code);

      const disconnected = new Promise<void>((resolve) => {
        socketA.once('disconnect', () => resolve());
      });
      socketA.close();
      await disconnected;

      const previewWhileOffline = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}/preview`,
      });
      expect(previewWhileOffline.json<{ memberCount: number }>().memberCount).toBe(2);

      const updateResponse = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${room.code}/members/${memberB.body.member.id}`,
        headers: { authorization: `Bearer ${tokenB}` },
        payload: { language: 'te' },
      });
      expect(updateResponse.statusCode).toBe(200);

      const reconnected = await connectSocket(baseUrl, tokenA);
      sockets.push(reconnected);
      const restored = await joinSocket(reconnected, room.code);

      expect(restored.members).toHaveLength(2);
      expect(restored.members.find((member) => member.id === memberA.body.member.id)).toEqual(
        memberA.body.member,
      );
      expect(restored.members.find((member) => member.id === memberB.body.member.id)).toEqual({
        ...memberB.body.member,
        language: 'te',
      });
    } finally {
      for (const socket of sockets) socket.close();
      await app.close();
    }
  });
});
