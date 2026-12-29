import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { io as createClient, type Socket } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';
import type { Member, RoomState } from '../src/rooms/types.js';
import { createTestContext } from './helpers/test-app.js';

interface GuestBody {
  guest: { id: string; name: string; role: string };
  expiresAt: string;
}

interface JoinBody {
  member: Member;
  token?: string;
}

interface GuestRoomsBody {
  created: { code: string; name: string }[];
  active: { code: string; name: string } | null;
  past: { code: string; name: string }[];
}

interface RoomDeletedPayload {
  code: string;
  message: string;
}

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

async function createGuest(app: FastifyInstance, name = 'Guest') {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/guest-sessions',
    payload: { name, role: 'volunteer' },
  });
  expect(response.statusCode).toBe(201);
  return { guest: response.json<GuestBody>().guest, cookie: cookieFrom(response) };
}

async function createRoom(
  app: FastifyInstance,
  name: string,
  cookie?: string,
): Promise<{ code: string; name: string }> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/rooms',
    headers: cookie ? { cookie } : {},
    payload: { name },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ code: string; name: string }>();
}

async function guestJoin(
  app: FastifyInstance,
  code: string,
  cookie: string,
  language = 'en',
): Promise<JoinBody> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    headers: { cookie },
    payload: { language },
  });
  expect(response.statusCode).toBe(200);
  return response.json<JoinBody>();
}

async function legacyJoin(
  app: FastifyInstance,
  code: string,
  name = 'Legacy',
): Promise<{ member: Member; token: string }> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    payload: { id: randomUUID(), name, language: 'en', role: 'organizer' },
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

async function getGuestRooms(app: FastifyInstance, cookie: string) {
  const response = await app.inject({
    method: 'GET',
    url: '/api/v1/guest-sessions/me/rooms',
    headers: { cookie },
  });
  expect(response.statusCode).toBe(200);
  return response.json<GuestRoomsBody>();
}

async function sendText(app: FastifyInstance, code: string, token: string, text: string) {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/messages`,
    headers: auth(token),
    payload: { clientId: randomUUID(), text },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ state: RoomState }>();
}

type ClientSocket = Socket<
  {
    'room:state': (state: RoomState) => void;
    'room:deleted': (payload: RoomDeletedPayload) => void;
  },
  { 'room:join': (payload: { code: string }) => void }
>;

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
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      socket.close();
      reject(error);
    });
  });
}

async function joinSocket(socket: ClientSocket, code: string): Promise<RoomState> {
  const statePromise = new Promise<RoomState>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for room:state')), 3000);
    socket.once('room:state', (state) => {
      clearTimeout(timer);
      resolve(state);
    });
  });
  socket.emit('room:join', { code });
  return statePromise;
}

describe('room deletion with connected guests', () => {
  it('owner deletes: guests get room:deleted, sockets disconnect, room 404s, session + unrelated room survive', async () => {
    const { app, store } = createTestContext();
    const sockets: ClientSocket[] = [];
    try {
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });

      const owner = await createGuest(app, 'Owner');
      const room = await createRoom(app, 'Doomed room', owner.cookie);
      const ownerJoin = await guestJoin(app, room.code, owner.cookie, 'en');

      const g1 = await createGuest(app, 'Guest One');
      const g2 = await createGuest(app, 'Guest Two');
      const j1 = await guestJoin(app, room.code, g1.cookie, 'hi');
      const j2 = await guestJoin(app, room.code, g2.cookie, 'te');

      const unrelated = await createRoom(app, 'Unrelated room');
      const unrelatedMember = await legacyJoin(app, unrelated.code, 'Unrelated Member');

      const s1 = await connectSocket(baseUrl, j1.token ?? '');
      const s2 = await connectSocket(baseUrl, j2.token ?? '');
      sockets.push(s1, s2);
      expect((await joinSocket(s1, room.code)).code).toBe(room.code);
      expect((await joinSocket(s2, room.code)).code).toBe(room.code);

      const events1: string[] = [];
      const events2: string[] = [];
      const deleted1 = new Promise<RoomDeletedPayload>((resolve) => {
        s1.on('room:deleted', (p) => {
          events1.push('deleted');
          resolve(p);
        });
      });
      const deleted2 = new Promise<RoomDeletedPayload>((resolve) => {
        s2.on('room:deleted', (p) => {
          events2.push('deleted');
          resolve(p);
        });
      });
      const disconnected1 = new Promise<void>((resolve) =>
        s1.once('disconnect', () => {
          events1.push('disconnect');
          resolve();
        }),
      );
      const disconnected2 = new Promise<void>((resolve) =>
        s2.once('disconnect', () => {
          events2.push('disconnect');
          resolve();
        }),
      );

      vi.spyOn(store, 'deleteRoom').mockRejectedValueOnce(new Error('Database unavailable'));
      const failed = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.code}`,
        headers: { cookie: owner.cookie },
      });
      expect(failed.statusCode).toBe(500);
      expect((await joinSocket(s1, room.code)).code).toBe(room.code);
      expect((await joinSocket(s2, room.code)).code).toBe(room.code);
      expect(events1).toEqual([]);
      expect(events2).toEqual([]);

      const del = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.code}`,
        headers: { cookie: owner.cookie },
      });
      expect(del.statusCode).toBe(200);
      expect(del.json()).toEqual({ deleted: true, code: room.code });

      expect(await deleted1).toEqual({ code: room.code, message: 'This room was deleted' });
      expect(await deleted2).toEqual({ code: room.code, message: 'This room was deleted' });
      await disconnected1;
      await disconnected2;
      expect(events1).toEqual(['deleted', 'disconnect']);
      expect(events2).toEqual(['deleted', 'disconnect']);
      expect(ownerJoin.member.id).toBe(owner.guest.id);

      // Subsequent HTTP calls against the deleted room 404.
      expect(
        (await app.inject({ method: 'GET', url: `/api/v1/rooms/${room.code}`, headers: auth(j1.token ?? '') }))
          .statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/v1/rooms/${room.code}/messages`,
            headers: auth(j1.token ?? ''),
            payload: { clientId: randomUUID(), text: 'hello?' },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: `/api/v1/rooms/${room.code}/tasks`,
            headers: auth(j2.token ?? ''),
            payload: { action: 'x' },
          })
        ).statusCode,
      ).toBe(404);
      // Stale invite code cannot be joined or previewed.
      const lateGuest = await createGuest(app, 'Late');
      expect((await guestJoin404(app, room.code, lateGuest.cookie)).statusCode).toBe(404);
      expect(
        (await app.inject({ method: 'GET', url: `/api/v1/rooms/${room.code}/preview` })).statusCode,
      ).toBe(404);

      // Guest sessions untouched and still valid.
      const me = await app.inject({
        method: 'GET',
        url: '/api/v1/guest-sessions/me',
        headers: { cookie: g1.cookie },
      });
      expect(me.statusCode).toBe(200);
      const myRooms = await getGuestRooms(app, g1.cookie);
      const allCodes = [
        ...myRooms.created.map((r) => r.code),
        ...(myRooms.active ? [myRooms.active.code] : []),
        ...myRooms.past.map((r) => r.code),
      ];
      expect(allCodes).not.toContain(room.code);

      // Unrelated room intact.
      const unrelatedState = await roomState(app, unrelated.code, unrelatedMember.token);
      expect(unrelatedState.code).toBe(unrelated.code);
    } finally {
      for (const s of sockets) s.close();
      await app.close();
    }
  });

  it('rejects non-owner (403), unauthenticated (401), legacy null-creator (403), missing room (404)', async () => {
    const { app } = createTestContext();
    try {
      const owner = await createGuest(app, 'Owner');
      const room = await createRoom(app, 'Guarded room', owner.cookie);
      const ownerJoin = await guestJoin(app, room.code, owner.cookie);

      const outsider = await createGuest(app, 'Outsider');
      const outsiderJoin = await guestJoin(app, room.code, outsider.cookie);

      // Non-owner guest cookie -> 403, room intact.
      const nonOwner = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.code}`,
        headers: { cookie: outsider.cookie },
      });
      expect(nonOwner.statusCode).toBe(403);
      expect(nonOwner.json<{ code: string }>().code).toBe('FORBIDDEN');
      expect((await roomState(app, room.code, ownerJoin.token ?? '')).code).toBe(room.code);

      // Non-owner bearer -> 403.
      const nonOwnerBearer = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.code}`,
        headers: auth(outsiderJoin.token ?? ''),
      });
      expect(nonOwnerBearer.statusCode).toBe(403);

      // Unauthenticated -> 401 (no credentials, and bad bearer).
      expect(
        (await app.inject({ method: 'DELETE', url: `/api/v1/rooms/${room.code}` })).statusCode,
      ).toBe(401);
      expect(
        (
          await app.inject({
            method: 'DELETE',
            url: `/api/v1/rooms/${room.code}`,
            headers: auth('not-a-token'),
          })
        ).statusCode,
      ).toBe(401);

      // Missing room with valid owner credentials -> 404.
      expect(
        (
          await app.inject({
            method: 'DELETE',
            url: `/api/v1/rooms/ZZZZZZ`,
            headers: { cookie: owner.cookie },
          })
        ).statusCode,
      ).toBe(404);

      // Legacy room (null creator) -> 403 even for an authenticated member.
      const legacy = await createRoom(app, 'Legacy room');
      const legacyMember = await legacyJoin(app, legacy.code);
      const legacyDelete = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${legacy.code}`,
        headers: auth(legacyMember.token),
      });
      expect(legacyDelete.statusCode).toBe(403);
      expect((await roomState(app, legacy.code, legacyMember.token)).code).toBe(legacy.code);

      // Bearer of the creator also works.
      const byBearer = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.code}`,
        headers: auth(ownerJoin.token ?? ''),
      });
      expect(byBearer.statusCode).toBe(200);
      expect(byBearer.json()).toEqual({ deleted: true, code: room.code });
    } finally {
      await app.close();
    }
  });
});

async function guestJoin404(app: FastifyInstance, code: string, cookie: string) {
  return app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    headers: { cookie },
    payload: { language: 'en' },
  });
}

describe('GET /guest-sessions/me/rooms dedup', () => {
  it('created > active > past, each room once; deletion removes it; active switches on join', async () => {
    const { app } = createTestContext();
    try {
      const guest = await createGuest(app, 'Main Guest');
      const otherA = await createGuest(app, 'Other A');
      const otherB = await createGuest(app, 'Other B');
      const otherC = await createGuest(app, 'Other C');

      // Past room C: guest joins, then leaves it by joining B.
      const roomC = await createRoom(app, 'Room C', otherA.cookie);
      await guestJoin(app, roomC.code, guest.cookie);

      // Active room B: created by another, joined last among B/C.
      const roomB = await createRoom(app, 'Room B', otherB.cookie);
      await guestJoin(app, roomB.code, guest.cookie);

      // Created room A: guest creates but does not join (so B stays active).
      const roomA = await createRoom(app, 'Room A', guest.cookie);

      const rooms = await getGuestRooms(app, guest.cookie);
      expect(rooms.created).toEqual([{ code: roomA.code, name: 'Room A' }]);
      expect(rooms.active).toEqual({ code: roomB.code, name: 'Room B' });
      expect(rooms.past).toEqual([{ code: roomC.code, name: 'Room C' }]);

      // Unauthenticated -> 401.
      expect(
        (await app.inject({ method: 'GET', url: '/api/v1/guest-sessions/me/rooms' })).statusCode,
      ).toBe(401);

      // Joining D switches active; B moves to past (most recent first).
      const roomD = await createRoom(app, 'Room D', otherC.cookie);
      await guestJoin(app, roomD.code, guest.cookie);
      const afterSwitch = await getGuestRooms(app, guest.cookie);
      expect(afterSwitch.created.map((r) => r.code)).toEqual([roomA.code]);
      expect(afterSwitch.active?.code).toBe(roomD.code);
      expect(afterSwitch.past.map((r) => r.code)).toEqual([roomB.code, roomC.code]);

      // Deleting the created room removes it from every section.
      const del = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${roomA.code}`,
        headers: { cookie: guest.cookie },
      });
      expect(del.statusCode).toBe(200);
      const afterDelete = await getGuestRooms(app, guest.cookie);
      const all = [
        ...afterDelete.created.map((r) => r.code),
        ...(afterDelete.active ? [afterDelete.active.code] : []),
        ...afterDelete.past.map((r) => r.code),
      ];
      expect(all).not.toContain(roomA.code);
      expect(new Set(all).size).toBe(all.length);
      expect(afterDelete.active?.code).toBe(roomD.code);
    } finally {
      await app.close();
    }
  });
});

describe('RoomState.hasPriorActivity', () => {
  it('first member false, late joiner true, reconnecting member keeps boundary semantics', async () => {
    const { app } = createTestContext();
    try {
      const owner = await createGuest(app, 'First');
      const room = await createRoom(app, 'Activity room', owner.cookie);
      const first = await guestJoin(app, room.code, owner.cookie, 'en');

      // First member, no messages yet.
      expect((await roomState(app, room.code, first.token ?? '')).hasPriorActivity).toBe(false);

      await sendText(app, room.code, first.token ?? '', 'hello room');

      // Original member: boundary preserved at 0, pre-join activity none.
      expect((await roomState(app, room.code, first.token ?? '')).hasPriorActivity).toBe(false);

      // Late joiner: messages exist at/below their join boundary.
      const late = await createGuest(app, 'Late');
      const lateJoin = await guestJoin(app, room.code, late.cookie, 'en');
      const lateState = await roomState(app, room.code, lateJoin.token ?? '');
      expect(lateState.hasPriorActivity).toBe(true);
      expect(lateState.messages).toHaveLength(0);

      // More activity after late join; idempotent rejoin preserves boundary.
      await sendText(app, room.code, first.token ?? '', 'again');
      const lateRejoin = await guestJoin(app, room.code, late.cookie, 'en');
      expect((await roomState(app, room.code, lateRejoin.token ?? '')).hasPriorActivity).toBe(true);
      expect((await roomState(app, room.code, first.token ?? '')).hasPriorActivity).toBe(false);
    } finally {
      await app.close();
    }
  });
});
