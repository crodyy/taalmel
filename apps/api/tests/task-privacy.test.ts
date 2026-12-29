import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { io as createClient, type Socket } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';
import type { Language, Member, RoomState, TaskView } from '../src/rooms/types.js';
import { createTestContext } from './helpers/test-app.js';
import { chatCompletion, createMockSarvamClient } from './helpers/sarvam-mock.js';

interface GuestBody {
  guest: { id: string; name: string; role: string };
  expiresAt: string;
}
interface JoinBody {
  member: Member;
  token?: string;
}
interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'member:joined': (payload: { member: Member; state: RoomState }) => void;
  'member:updated': (payload: { member: Member; state: RoomState }) => void;
  'member:left': (payload: { memberId: string; state: RoomState }) => void;
  'room:error': (payload: { code: string; message: string }) => void;
}
interface ClientToServerEvents {
  'room:join': (payload: { code: string }) => void;
}
type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}
function cookieFrom(response: { headers: Record<string, unknown> }): string {
  const raw = response.headers['set-cookie'] as string | string[] | undefined;
  const header = Array.isArray(raw) ? raw.join('; ') : (raw ?? '');
  const match = /tm_guest=([^;]+)/.exec(header);
  expect(match).toBeTruthy();
  return `tm_guest=${match![1]}`;
}
async function createRoom(app: FastifyInstance, name = 'Privacy room'): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/api/v1/rooms', payload: { name } });
  expect(response.statusCode).toBe(201);
  return response.json<{ code: string }>().code;
}
async function createGuest(app: FastifyInstance, name: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/guest-sessions',
    payload: { name, role: 'volunteer' },
  });
  expect(response.statusCode).toBe(201);
  return {
    guest: response.json<GuestBody>().guest,
    cookie: cookieFrom(response),
  };
}
async function guestJoin(app: FastifyInstance, code: string, cookie: string, language: Language) {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    headers: { cookie },
    payload: { language },
  });
  expect(response.statusCode).toBe(200);
  const body = response.json<JoinBody>();
  return { member: body.member, token: body.token ?? '' };
}
async function roomState(app: FastifyInstance, code: string, token: string): Promise<RoomState> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/v1/rooms/${code}`,
    headers: auth(token),
  });
  expect(response.statusCode).toBe(200);
  return response.json<RoomState>();
}
function waitForEvent<K extends keyof ServerToClientEvents>(
  socket: ClientSocket,
  event: K,
  timeoutMs = 3000,
): Promise<Parameters<ServerToClientEvents[K]>[0]> {
  const source = socket as unknown as {
    on(n: string, l: (p: unknown) => void): void;
    off(n: string, l: (p: unknown) => void): void;
  };
  return new Promise((resolve, reject) => {
    const handler = (payload: unknown) => {
      clearTimeout(timer);
      source.off(event, handler);
      resolve(payload as Parameters<ServerToClientEvents[K]>[0]);
    };
    const timer = setTimeout(() => {
      source.off(event, handler);
      reject(new Error(`Timed out waiting for ${String(event)}`));
    }, timeoutMs);
    source.on(event, handler);
  });
}
function connectSocket(baseUrl: string, token: string): Promise<ClientSocket> {
  const socket = createClient(baseUrl, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    auth: { token },
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Timed out connecting socket'));
    }, 3000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (e) => {
      clearTimeout(timer);
      socket.close();
      reject(e);
    });
  });
}
async function joinSocket(socket: ClientSocket, code: string): Promise<RoomState> {
  const p = waitForEvent(socket, 'room:state');
  socket.emit('room:join', { code });
  return p;
}
function collect(socket: ClientSocket): string[] {
  const seen: string[] = [];
  const raw = socket as unknown as { on(n: string, l: (p: unknown) => void): void };
  for (const ev of ['room:state', 'member:joined', 'member:updated', 'member:left'] as const) {
    raw.on(ev, (p) => seen.push(JSON.stringify(p)));
  }
  return seen;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('task draft privacy end to end', () => {
  it('keeps manual and auto-extracted drafts creator-only over HTTP and sockets until publish', async () => {
    const completionsV2 = vi.fn(async () =>
      chatCompletion(
        JSON.stringify({
          is_actionable: true,
          action: 'AUTO-DRAFT-SECRET',
          location: 'Auto vault',
          headcount: 2,
          time: null,
        }),
      ),
    );
    const mock = createMockSarvamClient({ completionsV2 });
    const { app } = createTestContext({}, { sarvamClient: mock.client });
    const sockets: ClientSocket[] = [];
    try {
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const code = await createRoom(app);
      const creatorGuest = await createGuest(app, 'Creator');
      const otherGuest = await createGuest(app, 'Participant');
      const creator = await guestJoin(app, code, creatorGuest.cookie, 'en');
      const other = await guestJoin(app, code, otherGuest.cookie, 'hi');

      const creatorSocket = await connectSocket(baseUrl, creator.token);
      const otherSocket = await connectSocket(baseUrl, other.token);
      sockets.push(creatorSocket, otherSocket);
      const otherSeen = collect(otherSocket);
      const creatorSeen = collect(creatorSocket);
      await joinSocket(creatorSocket, code);
      const otherJoinState = await joinSocket(otherSocket, code);
      expect(otherJoinState.tasks).toHaveLength(0);

      // Manual draft.
      const created = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/tasks`,
        headers: auth(creator.token),
        payload: { action: 'MANUAL-DRAFT-SECRET', location: 'Vault', headcount: 1 },
      });
      expect(created.statusCode).toBe(201);
      const draft = created.json<{ task: TaskView }>().task;
      expect(draft.status).toBe('draft');

      // Socket broadcast of the create reaches other filtered, creator unfiltered.
      await sleep(300);
      expect(otherSeen.join('\n')).not.toContain('MANUAL-DRAFT-SECRET');
      expect(creatorSeen.join('\n')).toContain('MANUAL-DRAFT-SECRET');
      expect((await roomState(app, code, creator.token)).tasks.map((t) => t.action)).toContain(
        'MANUAL-DRAFT-SECRET',
      );
      expect((await roomState(app, code, other.token)).tasks).toHaveLength(0);

      // Auto-extracted draft from a spoken/text message.
      const sent = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/messages`,
        headers: auth(creator.token),
        payload: { clientId: randomUUID(), text: 'Need two people at the vault, go now' },
      });
      expect(sent.statusCode).toBe(201);
      await sleep(300);
      expect((await roomState(app, code, creator.token)).tasks.map((t) => t.action)).toContain(
        'AUTO-DRAFT-SECRET',
      );
      expect((await roomState(app, code, other.token)).tasks.map((t) => t.action)).not.toContain(
        'AUTO-DRAFT-SECRET',
      );
      expect(otherSeen.join('\n')).not.toContain('AUTO-DRAFT-SECRET');

      // Non-owner cannot edit, publish, or dismiss the draft.
      for (const payload of [
        { action: 'Hijacked', status: 'draft' },
        { status: 'published' },
        { status: 'cancelled' },
      ]) {
        const res = await app.inject({
          method: 'PATCH',
          url: `/api/v1/rooms/${code}/tasks/${draft.id}`,
          headers: auth(other.token),
          payload,
        });
        expect(res.statusCode).toBe(403);
      }

      // Late joiner never sees drafts over HTTP or socket.
      const lateGuest = await createGuest(app, 'Late');
      const late = await guestJoin(app, code, lateGuest.cookie, 'ta');
      expect((await roomState(app, code, late.token)).tasks.map((t) => t.action)).not.toContain(
        'MANUAL-DRAFT-SECRET',
      );
      const lateSocket = await connectSocket(baseUrl, late.token);
      sockets.push(lateSocket);
      const lateState = await joinSocket(lateSocket, code);
      expect(lateState.tasks.map((t) => t.action)).not.toContain('MANUAL-DRAFT-SECRET');
      expect(lateState.tasks.map((t) => t.action)).not.toContain('AUTO-DRAFT-SECRET');

      // After publish everyone sees the (formerly draft) task.
      const publishedStatePromise = waitForEvent(otherSocket, 'room:state');
      const published = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${code}/tasks/${draft.id}`,
        headers: auth(creator.token),
        payload: { status: 'published' },
      });
      expect(published.statusCode).toBe(200);
      const broadcast = await publishedStatePromise;
      expect(broadcast.tasks.map((t) => t.id)).toContain(draft.id);
      expect((await roomState(app, code, other.token)).tasks.map((t) => t.id)).toContain(draft.id);
      expect((await roomState(app, code, late.token)).tasks.map((t) => t.id)).toContain(draft.id);
    } finally {
      for (const s of sockets) s.close();
      await app.close();
    }
  });

  it('never emits a room-A draft to room-A remainers or room-B sockets on room switch', async () => {
    const { app } = createTestContext({}, { sarvamClient: null });
    const sockets: ClientSocket[] = [];
    try {
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const roomA = await createRoom(app, 'Room A');
      const roomB = await createRoom(app, 'Room B');
      const switcherGuest = await createGuest(app, 'Switcher');
      const aMateGuest = await createGuest(app, 'A Mate');
      const bMateGuest = await createGuest(app, 'B Mate');
      const switcherA = await guestJoin(app, roomA, switcherGuest.cookie, 'en');
      const aMate = await guestJoin(app, roomA, aMateGuest.cookie, 'hi');
      const bMate = await guestJoin(app, roomB, bMateGuest.cookie, 'en');

      const aSocket = await connectSocket(baseUrl, aMate.token);
      const bSocket = await connectSocket(baseUrl, bMate.token);
      sockets.push(aSocket, bSocket);
      const aSeen = collect(aSocket);
      const bSeen = collect(bSocket);
      await joinSocket(aSocket, roomA);
      await joinSocket(bSocket, roomB);

      const created = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomA}/tasks`,
        headers: auth(switcherA.token),
        payload: { action: 'SWITCH-DRAFT-SECRET', location: 'A vault', headcount: 1 },
      });
      expect(created.statusCode).toBe(201);
      await sleep(300);

      // Switch rooms: triggers member:left broadcast with old-room state to A.
      const leftPromise = waitForEvent(aSocket, 'member:left');
      const joinedPromise = waitForEvent(bSocket, 'member:joined');
      const switchResult = await guestJoin(app, roomB, switcherGuest.cookie, 'en');
      expect(switchResult.member.id).toBe(switcherGuest.guest.id);
      await Promise.allSettled([leftPromise, joinedPromise]);
      await sleep(300);

      expect(aSeen.join('\n')).not.toContain('SWITCH-DRAFT-SECRET');
      expect(bSeen.join('\n')).not.toContain('SWITCH-DRAFT-SECRET');
      // Sanity: the draft still exists, visible only to its creator in room A state terms.
      expect((await roomState(app, roomA, aMate.token)).tasks).toHaveLength(0);
    } finally {
      for (const s of sockets) s.close();
      await app.close();
    }
  });
});
