import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import type { Member, TaskView } from '../src/rooms/types.js';
import { createTestContext } from './helpers/test-app.js';

interface JoinBody {
  member: Member;
  token?: string;
}

interface StateBody {
  members: Member[];
  messages: { id: string }[];
  tasks: TaskView[];
}

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function createRoom(app: FastifyInstance): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/rooms',
    payload: { name: 'Main Gate Crew' },
  });
  expect(response.statusCode).toBe(201);
  return response.json<{ code: string }>().code;
}

async function joinMember(
  app: FastifyInstance,
  code: string,
  overrides: Partial<Member> = {},
): Promise<{ member: Member; token: string }> {
  const payload: Member = {
    id: randomUUID(),
    name: 'Riya',
    language: 'en',
    role: 'organizer',
    ...overrides,
  };
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/join`,
    payload,
  });
  expect(response.statusCode).toBe(200);
  const body = response.json<JoinBody>();
  return { member: body.member, token: body.token ?? '' };
}

async function roomState(app: FastifyInstance, code: string, token: string): Promise<StateBody> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/v1/rooms/${code}`,
    headers: auth(token),
  });
  expect(response.statusCode).toBe(200);
  return response.json<StateBody>();
}

async function sendTextMessage(
  app: FastifyInstance,
  code: string,
  token: string,
  text: string,
): Promise<string> {
  const sent = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/messages`,
    headers: auth(token),
    payload: { clientId: randomUUID(), text },
  });
  expect(sent.statusCode).toBe(201);
  const state = await roomState(app, code, token);
  const message = state.messages.at(-1);
  expect(message).toBeTruthy();
  return message!.id;
}

describe('manual task draft lifecycle', () => {
  it('creates a private draft from a message via POST, edits it, publishes, and hides it from others until publish', async () => {
    const { app } = createTestContext();
    const code = await createRoom(app);
    const creator = await joinMember(app, code);
    const other = await joinMember(app, code, { name: 'Arjun', language: 'hi' });
    const sourceMessageId = await sendTextMessage(
      app,
      code,
      creator.token,
      'Need two volunteers at the main gate',
    );

    // Manual "+ Create request" path: existing task POST creates the draft.
    const created = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${code}/tasks`,
      headers: auth(creator.token),
      payload: {
        sourceMessageId,
        action: 'Volunteers needed',
        location: 'Main gate',
        headcount: 2,
      },
    });
    expect(created.statusCode).toBe(201);
    const draft = created.json<{ task: TaskView }>().task;
    expect(draft.status).toBe('draft');
    expect(draft.sourceMessageId).toBe(sourceMessageId);

    // Private: invisible to the other member, visible to the creator.
    expect((await roomState(app, code, other.token)).tasks).toHaveLength(0);
    expect((await roomState(app, code, creator.token)).tasks).toHaveLength(1);

    // Draft editing keeps status 'draft' (per-keystroke saves from the draft card).
    const edited = await app.inject({
      method: 'PATCH',
      url: `/api/v1/rooms/${code}/tasks/${draft.id}`,
      headers: auth(creator.token),
      payload: {
        action: 'Two volunteers at gate',
        location: 'Main gate',
        headcount: 3,
        status: 'draft',
      },
    });
    expect(edited.statusCode).toBe(200);
    const editedTask = edited.json<{ task: TaskView }>().task;
    expect(editedTask).toMatchObject({
      status: 'draft',
      action: 'Two volunteers at gate',
      headcount: 3,
    });

    // Non-creator cannot edit the draft.
    const forbidden = await app.inject({
      method: 'PATCH',
      url: `/api/v1/rooms/${code}/tasks/${draft.id}`,
      headers: auth(other.token),
      payload: { action: 'Hijack', status: 'draft' },
    });
    expect(forbidden.statusCode).toBe(403);

    // Publish: becomes visible to everyone.
    const published = await app.inject({
      method: 'PATCH',
      url: `/api/v1/rooms/${code}/tasks/${draft.id}`,
      headers: auth(creator.token),
      payload: { status: 'published' },
    });
    expect(published.statusCode).toBe(200);
    expect(published.json<{ task: TaskView }>().task.status).toBe('published');
    expect((await roomState(app, code, other.token)).tasks).toHaveLength(1);

    // A published task cannot move back to draft.
    const unpublished = await app.inject({
      method: 'PATCH',
      url: `/api/v1/rooms/${code}/tasks/${draft.id}`,
      headers: auth(creator.token),
      payload: { status: 'draft' },
    });
    expect(unpublished.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('dismisses a manual draft via cancelled status', async () => {
    const { app } = createTestContext();
    const code = await createRoom(app);
    const creator = await joinMember(app, code);

    const created = await app.inject({
      method: 'POST',
      url: `/api/v1/rooms/${code}/tasks`,
      headers: auth(creator.token),
      payload: { action: 'Volunteers needed', headcount: 1 },
    });
    expect(created.statusCode).toBe(201);
    const draft = created.json<{ task: TaskView }>().task;

    const dismissed = await app.inject({
      method: 'PATCH',
      url: `/api/v1/rooms/${code}/tasks/${draft.id}`,
      headers: auth(creator.token),
      payload: { status: 'cancelled' },
    });
    expect(dismissed.statusCode).toBe(200);
    expect((await roomState(app, code, creator.token)).tasks).toHaveLength(0);
  });
});
