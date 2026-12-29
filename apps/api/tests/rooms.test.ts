import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import type { ErrorResponse } from '../src/middleware/error-handler.js';
import type { Member, RoomStore } from '../src/rooms/types.js';
import { DuplicateRoomCodeError as DuplicateCodeError } from '../src/rooms/types.js';
import { createTestContext, MemoryRoomStore } from './helpers/test-app.js';

interface JoinResponse {
  member: Member;
  token?: string;
}

interface CreatedRoomResponse {
  code: string;
  name: string;
}

interface PreviewResponse {
  code: string;
  name: string;
  memberCount: number;
}

interface StateResponse {
  code: string;
  name: string;
  members: Member[];
  messages: unknown[];
  tasks: unknown[];
}

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

async function createRoom(
  app: FastifyInstance,
  name = 'Main Gate Crew',
): Promise<CreatedRoomResponse> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/rooms',
    payload: { name },
  });
  expect(response.statusCode).toBe(201);
  return response.json<CreatedRoomResponse>();
}

async function joinMember(
  app: FastifyInstance,
  code: string,
  overrides: Partial<Member> = {},
  token?: string,
): Promise<{ response: Awaited<ReturnType<FastifyInstance['inject']>>; body: JoinResponse }> {
  const member: Member = {
    id: randomUUID(),
    name: 'Riya',
    language: 'hi',
    role: 'organizer',
    ...overrides,
  };
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    headers: token ? auth(token) : {},
    payload: member,
  });
  return { response, body: response.json<JoinResponse>() };
}

describe('POST /api/v1/rooms', () => {
  it('creates a room with a server-generated six-character code', async () => {
    const { app } = createTestContext();

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        payload: { name: '  Main Gate Crew  ' },
      });

      expect(response.statusCode).toBe(201);
      const body = response.json<CreatedRoomResponse>();
      expect(body.name).toBe('Main Gate Crew');
      expect(body.code).toMatch(/^[A-Z0-9]{6}$/);
    } finally {
      await app.close();
    }
  });

  it('rejects invalid room creation input', async () => {
    const { app } = createTestContext();

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        payload: { name: '   ' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json<ErrorResponse>().code).toBe('VALIDATION_ERROR');
    } finally {
      await app.close();
    }
  });

  it('generates unique invite codes across rooms', async () => {
    const { app } = createTestContext();

    try {
      const codes = new Set<string>();
      for (let index = 0; index < 20; index += 1) {
        const room = await createRoom(app, `Room ${String(index)}`);
        codes.add(room.code);
      }
      expect(codes.size).toBe(20);
    } finally {
      await app.close();
    }
  });

  it('retries when a generated invite code collides', async () => {
    class CollisionStore extends MemoryRoomStore implements RoomStore {
      private collisionsRemaining = 2;

      override async createRoom(input: { code: string; name: string }) {
        if (this.collisionsRemaining > 0) {
          this.collisionsRemaining -= 1;
          throw new DuplicateCodeError(input.code);
        }
        return super.createRoom(input);
      }
    }

    const codes = ['AAAAAA', 'BBBBBB', 'CCCCCC'];
    let index = 0;
    const { app } = createTestContext(
      {},
      {
        store: new CollisionStore(),
        generateRoomCode: () => {
          const code = codes[index] ?? 'ZZZZZZ';
          index += 1;
          return code;
        },
      },
    );

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms',
        payload: { name: 'Retry room' },
      });

      expect(response.statusCode).toBe(201);
      expect(response.json<CreatedRoomResponse>().code).toBe('CCCCCC');
      expect(index).toBe(3);
    } finally {
      await app.close();
    }
  });
});

describe('room previews and invalid codes', () => {
  it('returns limited unauthenticated invite information', async () => {
    const { app } = createTestContext();

    try {
      const room = await createRoom(app, 'Gate');
      const first = await joinMember(app, room.code, { name: 'Riya' });
      expect(first.response.statusCode).toBe(200);
      await joinMember(app, room.code, { name: 'Ravi', language: 'te', role: 'volunteer' });

      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}/preview`,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json<PreviewResponse>();
      expect(body).toEqual({ code: room.code, name: 'Gate', memberCount: 2 });
      expect(body).not.toHaveProperty('members');
    } finally {
      await app.close();
    }
  });

  it('returns 404 for unknown rooms and 400 for malformed codes', async () => {
    const { app } = createTestContext();

    try {
      const unknownPreview = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/ZZZZZZ/preview',
      });
      expect(unknownPreview.statusCode).toBe(404);
      expect(unknownPreview.json<ErrorResponse>().code).toBe('ROOM_NOT_FOUND');

      const unknownRoom = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/ZZZZZZ',
      });
      expect(unknownRoom.statusCode).toBe(404);

      const malformed = await app.inject({
        method: 'GET',
        url: '/api/v1/rooms/BAD/preview',
      });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.json<ErrorResponse>().code).toBe('VALIDATION_ERROR');
    } finally {
      await app.close();
    }
  });
});

describe('member registration and sessions', () => {
  it('registers a member and stores only the session token hash', async () => {
    const { app, store } = createTestContext();

    try {
      const room = await createRoom(app);
      const memberId = randomUUID();
      const { response, body } = await joinMember(app, room.code, {
        id: memberId,
        name: 'Riya',
        language: 'hi',
        role: 'organizer',
      });

      expect(response.statusCode).toBe(200);
      expect(body.member).toEqual({
        id: memberId,
        name: 'Riya',
        language: 'hi',
        role: 'organizer',
        voicePreset: null,
      });
      expect(typeof body.token).toBe('string');
      expect(body.token?.length ?? 0).toBeGreaterThan(20);

      const roomRecord = await store.findRoomByCode(room.code);
      expect(roomRecord).not.toBeNull();
      const stored = await store.findMember(roomRecord?.id ?? '', memberId);
      expect(stored).not.toBeNull();
      const expectedHash = createHash('sha256')
        .update(body.token ?? '', 'utf8')
        .digest('hex');
      expect(stored?.sessionTokenHash).toBe(expectedHash);
      expect(stored?.sessionTokenHash).not.toBe(body.token);
    } finally {
      await app.close();
    }
  });

  it('requires the issued token when re-registering an existing member id', async () => {
    const { app } = createTestContext();

    try {
      const room = await createRoom(app);
      const memberId = randomUUID();
      const first = await joinMember(app, room.code, { id: memberId, name: 'Riya' });
      const token = first.body.token;
      expect(token).toBeDefined();

      const withoutToken = await joinMember(app, room.code, {
        id: memberId,
        name: 'Impostor',
        language: 'en',
        role: 'volunteer',
      });
      expect(withoutToken.response.statusCode).toBe(401);
      expect(withoutToken.response.json<ErrorResponse>().code).toBe('UNAUTHENTICATED');

      const wrongToken = await joinMember(
        app,
        room.code,
        { id: memberId, name: 'Impostor' },
        'not-the-token',
      );
      expect(wrongToken.response.statusCode).toBe(401);

      const duplicate = await joinMember(
        app,
        room.code,
        { id: memberId, name: 'Impostor', language: 'en', role: 'volunteer' },
        token,
      );
      expect(duplicate.response.statusCode).toBe(200);
      expect(duplicate.body.member).toEqual(first.body.member);
      expect(duplicate.body.token).toBeUndefined();

      const preview = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}/preview`,
      });
      expect(preview.json<PreviewResponse>().memberCount).toBe(1);
    } finally {
      await app.close();
    }
  });

  it('returns the authoritative room state to authenticated members', async () => {
    const { app } = createTestContext();

    try {
      const room = await createRoom(app, 'Gate');
      const joined = await joinMember(app, room.code, { name: 'Riya' });
      const token = joined.body.token ?? '';

      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}`,
        headers: auth(token),
      });

      expect(response.statusCode).toBe(200);
      expect(response.json<StateResponse>()).toEqual({
        code: room.code,
        name: 'Gate',
        members: [joined.body.member],
        messages: [],
        tasks: [],
        revision: expect.any(Number),
        floor: null,
        hasPriorActivity: false,
      });
    } finally {
      await app.close();
    }
  });

  it('rejects missing, invalid and cross-room sessions', async () => {
    const { app } = createTestContext();

    try {
      const roomA = await createRoom(app, 'Room A');
      const roomB = await createRoom(app, 'Room B');
      const memberA = await joinMember(app, roomA.code, { name: 'A' });
      const tokenA = memberA.body.token ?? '';

      const missing = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomA.code}`,
      });
      expect(missing.statusCode).toBe(401);

      const invalid = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomA.code}`,
        headers: auth('invalid-token'),
      });
      expect(invalid.statusCode).toBe(401);

      const crossRoom = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${roomB.code}`,
        headers: auth(tokenA),
      });
      expect(crossRoom.statusCode).toBe(403);
      expect(crossRoom.json<ErrorResponse>().code).toBe('FORBIDDEN');
    } finally {
      await app.close();
    }
  });
});

describe('member profile updates and leaving', () => {
  it('lets a member update their own listening language and profile fields', async () => {
    const { app } = createTestContext();

    try {
      const room = await createRoom(app);
      const joined = await joinMember(app, room.code, {
        name: 'Riya',
        language: 'hi',
        role: 'organizer',
      });
      const token = joined.body.token ?? '';
      const memberId = joined.body.member.id;

      const response = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${room.code}/members/${memberId}`,
        headers: auth(token),
        payload: { language: 'te', name: 'Riya K', role: 'volunteer' },
      });

      expect(response.statusCode).toBe(200);
      // Role is server-assigned (first joiner = organizer) and profile
      // updates cannot change it.
      expect(response.json<{ member: Member }>().member).toEqual({
        id: memberId,
        name: 'Riya K',
        language: 'te',
        role: 'organizer',
        voicePreset: null,
      });

      const state = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}`,
        headers: auth(token),
      });
      expect(state.json<StateResponse>().members[0]?.language).toBe('te');
    } finally {
      await app.close();
    }
  });

  it('rejects unauthorized profile updates and invalid payloads', async () => {
    const { app } = createTestContext();

    try {
      const room = await createRoom(app);
      const first = await joinMember(app, room.code, { name: 'Riya' });
      const second = await joinMember(app, room.code, { name: 'Ravi' });
      const tokenFirst = first.body.token ?? '';
      const tokenSecond = second.body.token ?? '';

      const noToken = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${room.code}/members/${first.body.member.id}`,
        payload: { language: 'en' },
      });
      expect(noToken.statusCode).toBe(401);

      const wrongMember = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${room.code}/members/${first.body.member.id}`,
        headers: auth(tokenSecond),
        payload: { language: 'en' },
      });
      expect(wrongMember.statusCode).toBe(403);

      const emptyPatch = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${room.code}/members/${first.body.member.id}`,
        headers: auth(tokenFirst),
        payload: {},
      });
      expect(emptyPatch.statusCode).toBe(400);

      const invalidLanguage = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${room.code}/members/${first.body.member.id}`,
        headers: auth(tokenFirst),
        payload: { language: 'fr' },
      });
      expect(invalidLanguage.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('marks an explicitly leaving member inactive and notifies the room', async () => {
    const { app } = createTestContext();

    try {
      const room = await createRoom(app);
      const leaving = await joinMember(app, room.code, { name: 'Riya' });
      const staying = await joinMember(app, room.code, { name: 'Ravi' });
      const leavingToken = leaving.body.token ?? '';
      const stayingToken = staying.body.token ?? '';

      const response = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.code}/members/${leaving.body.member.id}`,
        headers: auth(leavingToken),
      });
      expect(response.statusCode).toBe(200);
      expect(response.json<{ memberId: string; leftAt: string }>()).toMatchObject({
        memberId: leaving.body.member.id,
      });

      const preview = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}/preview`,
      });
      expect(preview.json<PreviewResponse>().memberCount).toBe(1);

      const state = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}`,
        headers: auth(stayingToken),
      });
      expect(state.json<StateResponse>().members.map((member) => member.id)).toEqual([
        staying.body.member.id,
      ]);

      const leftSession = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}`,
        headers: auth(leavingToken),
      });
      expect(leftSession.statusCode).toBe(401);

      const secondLeave = await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.code}/members/${leaving.body.member.id}`,
        headers: auth(leavingToken),
      });
      expect(secondLeave.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('preserves identity across refreshes and reactivates after explicit leave', async () => {
    const { app, store } = createTestContext();

    try {
      const room = await createRoom(app);
      const memberId = randomUUID();
      const joined = await joinMember(app, room.code, {
        id: memberId,
        name: 'Riya',
        language: 'hi',
        role: 'volunteer',
      });
      const token = joined.body.token ?? '';

      const refreshed = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}`,
        headers: auth(token),
      });
      expect(refreshed.statusCode).toBe(200);
      expect(refreshed.json<StateResponse>().members[0]?.id).toBe(memberId);

      await app.inject({
        method: 'DELETE',
        url: `/api/v1/rooms/${room.code}/members/${memberId}`,
        headers: auth(token),
      });

      const rejoined = await joinMember(
        app,
        room.code,
        { id: memberId, name: 'Riya Again', language: 'te', role: 'organizer' },
        token,
      );
      expect(rejoined.response.statusCode).toBe(200);
      expect(rejoined.body.token).toBeUndefined();
      expect(rejoined.body.member).toEqual({
        id: memberId,
        name: 'Riya Again',
        language: 'te',
        role: 'organizer',
        voicePreset: null,
      });

      const restored = await app.inject({
        method: 'GET',
        url: `/api/v1/rooms/${room.code}`,
        headers: auth(token),
      });
      expect(restored.statusCode).toBe(200);
      expect(restored.json<StateResponse>().members).toHaveLength(1);

      const roomRecord = await store.findRoomByCode(room.code);
      const stored = await store.findMember(roomRecord?.id ?? '', memberId);
      expect(stored?.leftAt).toBeNull();
    } finally {
      await app.close();
    }
  });
});
