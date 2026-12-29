import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { io as createClient, type Socket } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';
import type { Member, RoomState } from '../src/rooms/types.js';
import type { RoomService } from '../src/rooms/service.js';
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

async function createRoom(app: FastifyInstance): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/rooms',
    payload: { name: 'Gate Crew' },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ code: string }>().code;
}

async function legacyJoin(
  app: FastifyInstance,
  code: string,
  overrides: Partial<Member> = {},
): Promise<{ member: Member; token: string }> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    payload: { id: randomUUID(), name: 'Legacy', language: 'en', role: 'organizer', ...overrides },
  });
  expect(response.statusCode).toBe(200);
  const body = response.json<JoinBody>();
  return { member: body.member, token: body.token ?? '' };
}

async function createGuest(
  app: FastifyInstance,
  name = 'Guest One',
): Promise<{ guest: GuestBody['guest']; cookie: string }> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/guest-sessions',
    payload: { name, role: 'volunteer' },
  });
  expect(response.statusCode).toBe(201);
  const setCookie = String(
    Array.isArray(response.headers['set-cookie'])
      ? response.headers['set-cookie'].join('; ')
      : (response.headers['set-cookie'] ?? ''),
  );
  expect(setCookie).toContain('HttpOnly');
  expect(setCookie).toContain('SameSite=Lax');
  expect(setCookie).not.toContain('Domain=');
  return { guest: response.json<GuestBody>().guest, cookie: cookieFrom(response) };
}

async function guestJoin(
  app: FastifyInstance,
  code: string,
  cookie: string,
  language: string,
): Promise<{ response: Awaited<ReturnType<FastifyInstance['inject']>>; body: JoinBody }> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    headers: { cookie },
    payload: { language },
  });
  return { response, body: response.json<JoinBody>() };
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

async function sendAudio(
  service: RoomService,
  app: FastifyInstance,
  code: string,
  token: string,
): Promise<string> {
  const session = (await service.authenticateSocketToken(token)).session;
  const floor = await service.acquireFloor(session);
  expect(floor.granted).toBe(true);
  const turnToken = floor.granted ? floor.turnToken : 0;
  const boundary = '----taalmel-guest-test';
  const head = Buffer.from(
    [
      `--${boundary}`,
      'Content-Disposition: form-data; name="clientId"',
      '',
      randomUUID(),
      `--${boundary}`,
      'Content-Disposition: form-data; name="turnToken"',
      '',
      String(turnToken),
      `--${boundary}`,
      'Content-Disposition: form-data; name="voice"; filename="message.wav"',
      'Content-Type: audio/wav',
      '',
    ].join('\r\n') + '\r\n',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  const sent = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/messages`,
    headers: { ...auth(token), 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([head, Buffer.from('fake-wav-bytes'), tail]),
  });
  expect(sent.statusCode).toBe(202);
  await service.processPendingMessages();
  const state = await roomState(app, code, token);
  return state.messages.at(-1)!.id;
}

describe('guest session cookie', () => {
  it('issues a host-only HttpOnly cookie and resolves /kids me, revokes on DELETE', async () => {
    const { app } = createTestContext();
    const { guest, cookie } = await createGuest(app);

    const me = await app.inject({
      method: 'GET',
      url: '/api/v1/guest-sessions/me',
      headers: { cookie },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json<GuestBody>().guest.id).toBe(guest.id);

    const anon = await app.inject({ method: 'GET', url: '/api/v1/guest-sessions/me' });
    expect(anon.statusCode).toBe(401);
    expect(anon.json<{ code: string }>().code).toBe('GUEST_SESSION_REQUIRED');

    const removed = await app.inject({
      method: 'DELETE',
      url: '/api/v1/guest-sessions/me',
      headers: { cookie },
    });
    expect(removed.statusCode).toBe(204);

    const after = await app.inject({
      method: 'GET',
      url: '/api/v1/guest-sessions/me',
      headers: { cookie },
    });
    expect(after.statusCode).toBe(401);
  });
});

describe('guest join history boundary', () => {
  it('hides pre-join messages from state and media, shows post-join ones', async () => {
    const mock = createMockSarvamClient();
    const { app, service } = createTestContext({}, { sarvamClient: mock.client });
    const code = await createRoom(app);
    const legacyEn = await legacyJoin(app, code, { name: 'Lead', language: 'en' });
    await legacyJoin(app, code, { name: 'Hindi ear', language: 'hi' });

    const beforeId = await sendAudio(service, app, code, legacyEn.token);

    const { guest, cookie } = await createGuest(app);
    const joined = await guestJoin(app, code, cookie, 'hi');
    expect(joined.response.statusCode).toBe(200);
    expect(joined.body.member.id).toBe(guest.id);
    const guestToken = joined.body.token ?? '';
    expect(guestToken).toBeTruthy();

    // HTTP state: pre-join message excluded.
    const state = await roomState(app, code, guestToken);
    expect(state.messages.map((m) => m.id)).not.toContain(beforeId);

    // Direct media URLs: pre-join original + rendition → 404.
    const originalBefore = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${code}/messages/${beforeId}/audio`,
      headers: auth(guestToken),
    });
    expect(originalBefore.statusCode).toBe(404);
    const renditionBefore = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${code}/messages/${beforeId}/renditions/hi/audio`,
      headers: auth(guestToken),
    });
    expect(renditionBefore.statusCode).toBe(404);

    // Post-join message is visible and playable (original + own-language rendition).
    const afterId = await sendAudio(service, app, code, legacyEn.token);
    const stateAfter = await roomState(app, code, guestToken);
    expect(stateAfter.messages.map((m) => m.id)).toContain(afterId);
    const originalAfter = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${code}/messages/${afterId}/audio`,
      headers: auth(guestToken),
    });
    expect(originalAfter.statusCode).toBe(200);
    const renditionAfter = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${code}/messages/${afterId}/renditions/hi/audio`,
      headers: auth(guestToken),
    });
    expect(renditionAfter.statusCode).toBe(200);

    // Another language's rendition is not the guest's → 403.
    const wrongLanguage = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${code}/messages/${afterId}/renditions/en/audio`,
      headers: auth(guestToken),
    });
    expect(wrongLanguage.statusCode).toBe(403);
  });

  it('keeps the recap available to a late-joining guest, filtering source ids to accessible messages only', async () => {
    const completionsV2 = vi.fn(async (request: { messages: Array<{ content: string }> }) => {
      const userPrompt = request.messages[1]?.content ?? '';
      const ids = [...userPrompt.matchAll(/- id: ([^ |]+)/g)].map((match) => match[1] ?? '');
      return chatCompletion(
        JSON.stringify({
          headline: 'Crew catch-up',
          overview: 'Recent room updates.',
          key_updates: ['Work is underway.'],
          decisions: [],
          action_items: [],
          source_message_ids: ids,
        }),
      );
    });
    const mock = createMockSarvamClient({ completionsV2 });
    const { app, service } = createTestContext({}, { sarvamClient: mock.client });
    const code = await createRoom(app);
    const legacy = await legacyJoin(app, code, { name: 'Lead', language: 'en' });

    // Second guest joins before any message: boundary 0, sees everything.
    const earlyGuest = await createGuest(app, 'Early Guest');
    const earlyJoined = await guestJoin(app, code, earlyGuest.cookie, 'hi');
    expect(earlyJoined.response.statusCode).toBe(200);

    const beforeId = await sendAudio(service, app, code, legacy.token);

    const { cookie } = await createGuest(app);
    const joined = await guestJoin(app, code, cookie, 'hi');
    expect(joined.response.statusCode).toBe(200);
    const afterId = await sendAudio(service, app, code, legacy.token);

    // Late joiner gets the hi recap (generates + caches it), response-filtered.
    const guestSummary = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${code}/summary`,
      headers: auth(joined.body.token ?? ''),
      payload: {},
    });
    expect(guestSummary.statusCode).toBe(200);
    const guestBody = guestSummary.json<{
      english: { sourceMessageIds: string[]; sourceMessageCount: number };
      native: { sourceMessageIds: string[]; sourceMessageCount: number; cached: boolean } | null;
    }>();
    // Both variants are filtered to the late joiner's history boundary.
    for (const variant of [guestBody.english, guestBody.native]) {
      expect(variant?.sourceMessageIds).not.toContain(beforeId);
      expect(variant?.sourceMessageIds).toContain(afterId);
      expect(variant?.sourceMessageCount).toBe(variant?.sourceMessageIds.length);
    }

    // The early guest reuses the same cached hi summary unfiltered — the
    // response filter did not mutate the shared cache.
    const earlySummary = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${code}/summary`,
      headers: auth(earlyJoined.body.token ?? ''),
      payload: {},
    });
    expect(earlySummary.statusCode).toBe(200);
    const earlyBody = earlySummary.json<{
      english: { sourceMessageIds: string[] };
      native: { sourceMessageIds: string[]; cached: boolean } | null;
    }>();
    expect(earlyBody.native?.cached).toBe(true);
    expect(earlyBody.native?.sourceMessageIds).toContain(beforeId);
    expect(earlyBody.native?.sourceMessageIds).toContain(afterId);
    expect(earlyBody.english.sourceMessageIds).toContain(beforeId);
  });
});

describe('guest membership switch and language lock', () => {
  it('switches rooms atomically: old membership inactive, same guest id', async () => {
    const { app } = createTestContext();
    const codeA = await createRoom(app);
    const codeB = await createRoom(app);
    const { guest, cookie } = await createGuest(app);

    const joinA = await guestJoin(app, codeA, cookie, 'hi');
    expect(joinA.response.statusCode).toBe(200);
    const tokenA = joinA.body.token ?? '';

    const joinB = await guestJoin(app, codeB, cookie, 'hi');
    expect(joinB.response.statusCode).toBe(200);
    expect(joinB.body.member.id).toBe(guest.id);

    const oldRoom = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${codeA}`,
      headers: auth(tokenA),
    });
    expect(oldRoom.statusCode).toBe(401);

    const preview = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${codeA}/preview`,
    });
    expect(preview.json<{ memberCount: number }>().memberCount).toBe(0);
  });

  it('locks the listening language: PATCH and rejoin with another language → 409', async () => {
    const { app } = createTestContext();
    const code = await createRoom(app);
    const { guest, cookie } = await createGuest(app);
    const joined = await guestJoin(app, code, cookie, 'hi');
    expect(joined.response.statusCode).toBe(200);
    const token = joined.body.token ?? '';

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/v1/rooms/${code}/members/${guest.id}`,
      headers: auth(token),
      payload: { language: 'te' },
    });
    expect(patched.statusCode).toBe(409);
    expect(patched.json<{ code: string }>().code).toBe('LANGUAGE_LOCKED');

    const rejoinedOther = await guestJoin(app, code, cookie, 'te');
    expect(rejoinedOther.response.statusCode).toBe(409);

    const rejoinedSame = await guestJoin(app, code, cookie, 'hi');
    expect(rejoinedSame.response.statusCode).toBe(200);
    expect(rejoinedSame.body.member.language).toBe('hi');
  });
});

describe('socket credential', () => {
  it('issues a short-lived room credential after guest validation and scopes socket state by the boundary', async () => {
    const mock = createMockSarvamClient();
    const { app, service } = createTestContext({}, { sarvamClient: mock.client });
    const code = await createRoom(app);
    const legacy = await legacyJoin(app, code, { name: 'Lead', language: 'en' });
    const beforeId = await sendAudio(service, app, code, legacy.token);

    const { cookie } = await createGuest(app);
    const joined = await guestJoin(app, code, cookie, 'hi');
    expect(joined.response.statusCode).toBe(200);
    const afterId = await sendAudio(service, app, code, legacy.token);

    const issued = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${code}/socket-credential`,
      headers: { cookie },
      payload: {},
    });
    expect(issued.statusCode).toBe(200);
    const credential = issued.json<{ token: string; expiresAt: string }>();
    expect(credential.token).toBeTruthy();
    expect(new Date(credential.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
    const socket: Socket = createClient(baseUrl, {
      auth: { token: credential.token },
      transports: ['websocket'],
    });
    try {
      const state = await new Promise<RoomState>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out waiting for room:state')), 5000);
        socket.on('connect', () => socket.emit('room:join', { code }));
        socket.on('room:state', (next: RoomState) => {
          clearTimeout(timer);
          resolve(next);
        });
        socket.on('connect_error', (err: Error) => {
          clearTimeout(timer);
          reject(err);
        });
      });
      const ids = state.messages.map((m) => m.id);
      expect(ids).not.toContain(beforeId);
      expect(ids).toContain(afterId);
    } finally {
      socket.disconnect();
      await app.close();
    }
  });

  it('revokes the old-room socket immediately when the guest switches rooms from a second tab', async () => {
    const mock = createMockSarvamClient();
    const { app, service } = createTestContext({}, { sarvamClient: mock.client });
    const codeA = await createRoom(app);
    const codeB = await createRoom(app);
    const legacy = await legacyJoin(app, codeA, { name: 'Lead', language: 'en' });

    const { cookie } = await createGuest(app);
    const joinedA = await guestJoin(app, codeA, cookie, 'hi');
    expect(joinedA.response.statusCode).toBe(200);

    const issued = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${codeA}/socket-credential`,
      headers: { cookie },
      payload: {},
    });
    expect(issued.statusCode).toBe(200);
    const credential = issued.json<{ token: string }>().token;

    const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
    // Tab 1: socket connected to room A.
    const tab1: Socket = createClient(baseUrl, {
      auth: { token: credential },
      transports: ['websocket'],
    });
    const statesAfterSwitch: string[][] = [];
    let switched = false;
    const errors: string[] = [];
    tab1.on('room:state', (state: RoomState) => {
      if (switched) statesAfterSwitch.push(state.messages.map((m) => m.id));
    });
    tab1.on('room:error', (payload: { code: string }) => errors.push(payload.code));

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out tab1 join')), 5000);
        tab1.on('connect', () => tab1.emit('room:join', { code: codeA }));
        tab1.on('room:state', () => {
          clearTimeout(timer);
          resolve();
        });
        tab1.on('connect_error', (err: Error) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      // Tab 2 (same guest cookie, no socket): switch to room B.
      const joinedB = await guestJoin(app, codeB, cookie, 'hi');
      expect(joinedB.response.statusCode).toBe(200);
      switched = true;

      // Old-room socket is revoked immediately.
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out waiting for revocation')), 5000);
        const check = () => {
          if (errors.includes('MEMBER_LEFT')) {
            clearTimeout(timer);
            resolve();
          }
        };
        tab1.on('room:error', check);
        check();
      });

      // A new message in room A must not reach the revoked tab-1 socket.
      const lateId = await sendAudio(service, app, codeA, legacy.token);
      await new Promise((resolve) => setTimeout(resolve, 500));
      for (const ids of statesAfterSwitch) {
        expect(ids).not.toContain(lateId);
      }
    } finally {
      tab1.disconnect();
      await app.close();
    }
  });
});
