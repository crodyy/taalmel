import type { FastifyInstance } from 'fastify';
import { io as createClient, type Socket } from 'socket.io-client';
import { describe, expect, it, vi } from 'vitest';
import type { Language, Member, RoomState, TaskView } from '../src/rooms/types.js';
import { createTestContext } from './helpers/test-app.js';
import { createMockSarvamClient } from './helpers/sarvam-mock.js';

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
  const r = await app.inject({ method: 'POST', url: '/api/v1/rooms', payload: { name: 'Loc room' } });
  expect(r.statusCode).toBe(201);
  return r.json<{ code: string }>().code;
}
async function createGuest(app: FastifyInstance, name: string) {
  const r = await app.inject({
    method: 'POST',
    url: '/api/v1/guest-sessions',
    payload: { name, role: 'volunteer' },
  });
  expect(r.statusCode).toBe(201);
  return { guest: r.json<GuestBody>().guest, cookie: cookieFrom(r) };
}
async function guestJoin(app: FastifyInstance, code: string, cookie: string, language: Language) {
  const r = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    headers: { cookie },
    payload: { language },
  });
  expect(r.statusCode).toBe(200);
  const body = r.json<JoinBody>();
  return { member: body.member, token: body.token ?? '' };
}
async function roomState(app: FastifyInstance, code: string, token: string): Promise<RoomState> {
  const r = await app.inject({ method: 'GET', url: `/api/v1/rooms/${code}`, headers: auth(token) });
  expect(r.statusCode).toBe(200);
  return r.json<RoomState>();
}
async function setupGuest(app: FastifyInstance, code: string, name: string, language: Language) {
  const g = await createGuest(app, name);
  const joined = await guestJoin(app, code, g.cookie, language);
  return { ...joined, cookie: g.cookie, guest: g.guest };
}
function taskOf(state: RoomState, id: string): TaskView {
  const t = state.tasks.find((x) => x.id === id);
  expect(t).toBeTruthy();
  return t!;
}
function translateCallsFor(mock: { translate: ReturnType<typeof vi.fn> }, input: string): number {
  return mock.translate.mock.calls.filter(
    (c) => (c[0] as { input: string }).input === input,
  ).length;
}

const BN_ACTION = 'মূল গেটে দুইজন সাহায্যকারী দরকার';
const BN_LOCATION = 'মূল গেট';
const BN_ACTION2 = 'মঞ্চের কাছে তিনজন সাহায্যকারী দরকার';

describe('published task localization', () => {
  it('serves original to same-language listener and translated to Hindi listener, cached, incl. late joiner and socket broadcast', async () => {
    const mock = createMockSarvamClient();
    const { app } = createTestContext({}, { sarvamClient: mock.client });
    const sockets: Socket[] = [];
    try {
      const baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const code = await createRoom(app);
      const bn = await setupGuest(app, code, 'Bengali creator', 'bn');
      const hi = await setupGuest(app, code, 'Hindi listener', 'hi');

      // Hindi socket joined before publish: receives cache-localized broadcast.
      const hiSocket = createClient(baseUrl, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        auth: { token: hi.token },
      }) as unknown as Socket;
      sockets.push(hiSocket);
      await new Promise<void>((resolve, reject) => {
        hiSocket.once('connect', () => resolve());
        hiSocket.once('connect_error', (e: Error) => reject(e));
      });
      const hiBroadcast = new Promise<RoomState>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no room:state broadcast')), 3000);
        hiSocket.on('room:state', (s: RoomState) => {
          if (s.tasks.some((t) => t.status === 'published')) {
            clearTimeout(timer);
            resolve(s);
          }
        });
      });
      hiSocket.emit('room:join', { code });
      await new Promise((r) => setTimeout(r, 200));

      const created = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/tasks`,
        headers: auth(bn.token),
        payload: { action: BN_ACTION, location: BN_LOCATION, headcount: 2 },
      });
      expect(created.statusCode).toBe(201);
      const draft = created.json<{ task: TaskView }>().task;
      expect(draft).toMatchObject({
        status: 'draft',
        sourceLanguage: 'bn',
        textLanguage: 'bn',
        localized: false,
      });
      // Drafts are never localized / never sent to translate.
      expect(translateCallsFor(mock, BN_ACTION)).toBe(0);
      expect(taskOf(await roomState(app, code, bn.token), draft.id).action).toBe(BN_ACTION);
      expect(translateCallsFor(mock, BN_ACTION)).toBe(0);

      const published = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${code}/tasks/${draft.id}`,
        headers: auth(bn.token),
        payload: { status: 'published' },
      });
      expect(published.statusCode).toBe(200);

      // Bengali listener: original.
      expect(taskOf(await roomState(app, code, bn.token), draft.id)).toMatchObject({
        action: BN_ACTION,
        location: BN_LOCATION,
        sourceLanguage: 'bn',
        textLanguage: 'bn',
        localized: false,
      });

      // Hindi listener: translated via mock `[hi-IN] ...`.
      const hiTask = taskOf(await roomState(app, code, hi.token), draft.id);
      expect(hiTask).toMatchObject({
        action: `[hi-IN] ${BN_ACTION}`,
        location: `[hi-IN] ${BN_LOCATION}`,
        sourceLanguage: 'bn',
        textLanguage: 'hi',
        localized: true,
      });

      // Socket broadcast delivered localized text from cache.
      const broadcastTask = taskOf(await hiBroadcast, draft.id);
      expect(broadcastTask.action).toBe(`[hi-IN] ${BN_ACTION}`);
      expect(broadcastTask.localized).toBe(true);

      // Cache: rebuilds do not re-translate the same language+content.
      const before = translateCallsFor(mock, BN_ACTION);
      expect(before).toBeGreaterThan(0);
      await roomState(app, code, hi.token);
      await roomState(app, code, hi.token);
      expect(translateCallsFor(mock, BN_ACTION)).toBe(before);

      // Late-joining Hindi guest gets the translation on join state.
      const lateHi = await setupGuest(app, code, 'Late Hindi', 'hi');
      expect(taskOf(await roomState(app, code, lateHi.token), draft.id)).toMatchObject({
        action: `[hi-IN] ${BN_ACTION}`,
        textLanguage: 'hi',
        localized: true,
      });

      // Run/respond preserved for the localized task.
      const responded = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/tasks/${draft.id}/respond`,
        headers: auth(hi.token),
        payload: { action: 'accept' },
      });
      expect(responded.statusCode).toBe(200);

      // Content edit re-translates: editing a draft before publish uses the
      // new content (published->published is not a legal transition), once.
      const created2 = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/tasks`,
        headers: auth(bn.token),
        payload: { action: BN_ACTION, location: BN_LOCATION, headcount: 1 },
      });
      expect(created2.statusCode).toBe(201);
      const draft2 = created2.json<{ task: TaskView }>().task;
      const edited = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${code}/tasks/${draft2.id}`,
        headers: auth(bn.token),
        payload: { action: BN_ACTION2, status: 'published' },
      });
      expect(edited.statusCode).toBe(200);
      const hiEdited = taskOf(await roomState(app, code, hi.token), draft2.id);
      expect(hiEdited).toMatchObject({
        action: `[hi-IN] ${BN_ACTION2}`,
        textLanguage: 'hi',
        localized: true,
      });
      expect(translateCallsFor(mock, BN_ACTION2)).toBe(1);
      await roomState(app, code, hi.token);
      expect(translateCallsFor(mock, BN_ACTION2)).toBe(1);
      expect(taskOf(await roomState(app, code, hi.token), draft.id).responses).toHaveLength(1);
    } finally {
      for (const s of sockets) s.close();
      await app.close();
    }
  });

  it('falls back to labeled original text when translation fails, task still respondable', async () => {
    const translate = vi.fn(async () => {
      throw new Error('translate boom');
    });
    const mock = createMockSarvamClient({ translate });
    const { app } = createTestContext({}, { sarvamClient: mock.client });
    try {
      const code = await createRoom(app);
      const bn = await setupGuest(app, code, 'Bengali creator', 'bn');
      const hi = await setupGuest(app, code, 'Hindi listener', 'hi');
      const created = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/tasks`,
        headers: auth(bn.token),
        payload: { action: BN_ACTION, location: BN_LOCATION, headcount: 1 },
      });
      expect(created.statusCode).toBe(201);
      const draft = created.json<{ task: TaskView }>().task;
      // Draft still never sent to translate even though translate would fail.
      expect(translateCallsFor(mock, BN_ACTION)).toBe(0);

      const published = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${code}/tasks/${draft.id}`,
        headers: auth(bn.token),
        payload: { status: 'published' },
      });
      expect(published.statusCode).toBe(200);

      expect(taskOf(await roomState(app, code, hi.token), draft.id)).toMatchObject({
        action: BN_ACTION,
        location: BN_LOCATION,
        sourceLanguage: 'bn',
        textLanguage: 'bn',
        localized: false,
      });

      const responded = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/tasks/${draft.id}/respond`,
        headers: auth(hi.token),
        payload: { action: 'accept' },
      });
      expect(responded.statusCode).toBe(200);
      expect(responded.json<{ task: TaskView }>().task?.responses).toHaveLength(1);
    } finally {
      await app.close();
    }
  });
});
