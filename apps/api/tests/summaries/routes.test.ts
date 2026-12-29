import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { Member } from '../../src/rooms/types.js';
import { createTestContext } from '../helpers/test-app.js';
import {
  chatCompletion,
  createMockSarvamClient,
  type MockSarvamClient,
} from '../helpers/sarvam-mock.js';

interface JoinBody {
  member: Member;
  token?: string;
}

interface BilingualBody {
  english: SummaryBody;
  native: SummaryBody | null;
}

interface SummaryBody {
  summaryId: string;
  language: string;
  windowMinutes: number;
  text: string;
  sourceMessageCount: number;
  sourceMessageIds: string[];
  generatedAt: string;
  audioReady: boolean;
  cached: boolean;
}

function auth(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

async function createRoom(app: FastifyInstance, name = 'Main Gate Crew'): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/rooms',
    payload: { name },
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
  expect(body.token).toBeTruthy();
  return { member: body.member, token: body.token ?? '' };
}

async function sendMessage(
  app: FastifyInstance,
  code: string,
  token: string,
  text: string,
): Promise<void> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/messages`,
    headers: auth(token),
    payload: { clientId: randomUUID(), text },
  });
  expect(response.statusCode).toBe(201);
}

async function createPublishedTask(
  app: FastifyInstance,
  code: string,
  token: string,
  input: { action: string; location?: string; headcount?: number },
): Promise<string> {
  const created = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/tasks`,
    headers: auth(token),
    payload: input,
  });
  expect(created.statusCode).toBe(201);
  const taskId = created.json<{ task: { id: string } }>().task.id;

  const published = await app.inject({
    method: 'PATCH',
    url: `/api/v1/rooms/${code}/tasks/${taskId}`,
    headers: auth(token),
    payload: { status: 'published' },
  });
  expect(published.statusCode).toBe(200);
  return taskId;
}

function summaryCompletions(): ReturnType<typeof vi.fn> {
  return vi.fn(async (request: { messages: Array<{ content: string }> }) => {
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
}

async function summarize(
  app: FastifyInstance,
  code: string,
  token: string,
  payload?: Record<string, unknown>,
): Promise<BilingualBody> {
  const response = await app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/summary`,
    headers: auth(token),
    ...(payload !== undefined ? { payload } : {}),
  });
  expect(response.statusCode).toBe(200);
  return response.json<BilingualBody>();
}

function clearSarvamMock(mock: MockSarvamClient): void {
  mock.completionsV2.mockClear();
  mock.translate.mockClear();
  mock.convert.mockClear();
  mock.transcribe.mockClear();
}

async function requestAudio(
  app: FastifyInstance,
  code: string,
  token: string,
  summaryId: string,
): Promise<Awaited<ReturnType<FastifyInstance['inject']>>> {
  return app.inject({
    method: 'POST',
    url: `/api/v1/rooms/${code}/summaries/${summaryId}/audio`,
    headers: auth(token),
  });
}

describe('POST /api/v1/rooms/:code/summary', () => {
  it('requires authentication', async () => {
    const { app } = createTestContext({}, { sarvamClient: createMockSarvamClient().client });

    try {
      const code = await createRoom(app);
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/summary`,
      });
      expect(response.statusCode).toBe(401);
      expect(response.json<{ code: string }>().code).toBe('UNAUTHENTICATED');
    } finally {
      await app.close();
    }
  });

  it('returns an empty-activity summary for an empty room without calling Sarvam', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const hindi = await joinMember(app, code, { name: 'Riya', language: 'hi' });

      const first = await summarize(app, code, hindi.token);
      expect(first.native).toMatchObject({
        language: 'hi',
        windowMinutes: 30,
        sourceMessageCount: 0,
        sourceMessageIds: [],
        audioReady: false,
        cached: false,
      });
      expect(first.english).toMatchObject({ language: 'en', sourceMessageCount: 0 });
      expect(first.native?.text).toContain('30');
      expect(mock.completionsV2).not.toHaveBeenCalled();
      expect(mock.translate).not.toHaveBeenCalled();
      expect(mock.convert).not.toHaveBeenCalled();

      const second = await summarize(app, code, hindi.token);
      expect(second.native?.summaryId).toBe(first.native?.summaryId);
      expect(second.english.summaryId).toBe(first.english.summaryId);
      expect(second.native?.cached).toBe(true);
      expect(second.english.cached).toBe(true);
      expect(mock.completionsV2).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('uses the authenticated member profile language rather than a request body value', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const hindi = await joinMember(app, code, { name: 'Riya', language: 'hi' });
      await sendMessage(app, code, hindi.token, 'मुख्य द्वार पर दो स्वयंसेवक चाहिए।');

      const result = await summarize(app, code, hindi.token, { language: 'en' });

      expect(result.native?.language).toBe('hi');
      expect(result.english.language).toBe('en');
      expect(mock.translate).toHaveBeenCalledTimes(1);
      expect(mock.translate.mock.calls[0]?.[0]).toMatchObject({
        source_language_code: 'en-IN',
        target_language_code: 'hi-IN',
        model: 'sarvam-translate:v1',
        mode: 'formal',
      });
      expect(result.native?.text).toContain('[hi-IN]');
      expect(result.native?.sourceMessageCount).toBe(1);
      expect(result.native?.sourceMessageIds).toHaveLength(1);
      expect(result.native?.audioReady).toBe(false);
      expect(result.native?.cached).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('skips translation for English members and sends mixed-language transcripts to 105B', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const english = await joinMember(app, code, { name: 'Asha', language: 'en' });
      const hindi = await joinMember(app, code, { name: 'Riya', language: 'hi' });
      await sendMessage(app, code, hindi.token, 'मुख्य द्वार पर दो स्वयंसेवक चाहिए।');
      await sendMessage(app, code, english.token, 'Stage decoration must finish by 5pm.');
      clearSarvamMock(mock);

      const result = await summarize(app, code, english.token);

      expect(result.english.language).toBe('en');
      expect(result.native).toBeNull();
      expect(mock.translate).not.toHaveBeenCalled();
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      const request = mock.completionsV2.mock.calls[0]?.[0] as {
        model: string;
        messages: Array<{ content: string }>;
      };
      expect(request.model).toBe('sarvam-105b');
      const userPrompt = request.messages[1]?.content ?? '';
      expect(userPrompt).toContain('मुख्य द्वार पर दो स्वयंसेवक चाहिए।');
      expect(userPrompt).toContain('Stage decoration must finish by 5pm.');
      expect(userPrompt).toContain('Riya');
      expect(userPrompt).toContain('Asha');
      expect(result.english.text).toContain('Crew catch-up');
      expect(result.english.text).toContain('Summary of the last 30 minutes');
      expect(result.english.sourceMessageIds).toHaveLength(2);
    } finally {
      await app.close();
    }
  });

  it('supports task-only catch-up and excludes cancelled tasks and private drafts', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const organizer = await joinMember(app, code, { name: 'Riya', language: 'en' });
      const taskId = await createPublishedTask(app, code, organizer.token, {
        action: 'Main gate volunteers',
        location: 'Main gate',
        headcount: 2,
      });

      const draft = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/tasks`,
        headers: auth(organizer.token),
        payload: { action: 'Private draft plan', location: 'Secret room' },
      });
      expect(draft.statusCode).toBe(201);

      const result = await summarize(app, code, organizer.token);

      expect(mock.completionsV2).not.toHaveBeenCalled();
      expect(mock.translate).not.toHaveBeenCalled();
      expect(result.english.sourceMessageCount).toBe(0);
      expect(result.english.text).toContain('Main gate volunteers at Main gate');
      expect(result.english.text).toContain('0 of 2 positions accepted, 2 pending');
      expect(result.english.text).not.toContain('Private draft plan');
      expect(result.english.text).not.toContain('Secret room');

      await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${code}/tasks/${taskId}`,
        headers: auth(organizer.token),
        payload: { status: 'cancelled' },
      });
      const afterCancel = await summarize(app, code, organizer.token);
      expect(afterCancel.english.cached).toBe(false);
      expect(afterCancel.english.text).not.toContain('Main gate volunteers');
    } finally {
      await app.close();
    }
  });

  it('reuses cache when unchanged, separates languages and regenerates on new messages', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const english = await joinMember(app, code, { name: 'Asha', language: 'en' });
      const hindi = await joinMember(app, code, { name: 'Riya', language: 'hi' });
      await sendMessage(app, code, hindi.token, 'नमस्ते, कल की तैयारी शुरू करें।');
      clearSarvamMock(mock);

      const first = await summarize(app, code, english.token);
      expect(first.english.cached).toBe(false);
      expect(first.native).toBeNull();
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);

      const second = await summarize(app, code, english.token);
      expect(second.english.cached).toBe(true);
      expect(second.english.summaryId).toBe(first.english.summaryId);
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);

      const hindiSummary = await summarize(app, code, hindi.token);
      expect(hindiSummary.native?.language).toBe('hi');
      expect(hindiSummary.native?.cached).toBe(false);
      expect(hindiSummary.native?.summaryId).not.toBe(first.english.summaryId);
      expect(hindiSummary.english.summaryId).toBe(first.english.summaryId);
      // Canonical English is generated once and shared; Hindi only translates.
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      expect(mock.translate).toHaveBeenCalledTimes(1);
      expect(hindiSummary.native?.text).toContain('[hi-IN]');

      // Each language has its own cached entry, off the shared canonical.
      const hindiCached = await summarize(app, code, hindi.token);
      expect(hindiCached.native?.cached).toBe(true);
      expect(hindiCached.native?.summaryId).toBe(hindiSummary.native?.summaryId);
      expect(hindiCached.english.cached).toBe(true);

      await sendMessage(app, code, hindi.token, 'मुख्य द्वार पर दो स्वयंसेवक चाहिए।');
      clearSarvamMock(mock);
      const afterMessage = await summarize(app, code, english.token);
      expect(afterMessage.english.cached).toBe(false);
      expect(afterMessage.english.summaryId).toBe(first.english.summaryId);
      expect(afterMessage.english.sourceMessageCount).toBe(2);
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it('regenerates and invalidates audio when a task response changes', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const organizer = await joinMember(app, code, { name: 'Riya', language: 'en' });
      const volunteer = await joinMember(app, code, { name: 'Ravi', language: 'en' });
      const taskId = await createPublishedTask(app, code, organizer.token, {
        action: 'Main gate volunteers',
        location: 'Main gate',
        headcount: 2,
      });
      await sendMessage(app, code, organizer.token, 'Please help at the main gate.');
      clearSarvamMock(mock);

      const first = await summarize(app, code, organizer.token);
      const firstAudio = await requestAudio(app, code, organizer.token, first.english.summaryId);
      expect(firstAudio.statusCode).toBe(200);
      expect(mock.convert).toHaveBeenCalledTimes(1);

      const withAudio = await summarize(app, code, organizer.token);
      expect(withAudio.english.cached).toBe(true);
      expect(withAudio.english.audioReady).toBe(true);

      const accepted = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/tasks/${taskId}/respond`,
        headers: auth(volunteer.token),
        payload: { action: 'accept' },
      });
      expect(accepted.statusCode).toBe(200);

      const afterAccept = await summarize(app, code, organizer.token);
      expect(afterAccept.english.cached).toBe(false);
      expect(afterAccept.english.audioReady).toBe(false);
      expect(afterAccept.english.text).toContain('Ravi has accepted.');
      expect(mock.completionsV2).toHaveBeenCalledTimes(2);

      const secondAudio = await requestAudio(app, code, organizer.token, afterAccept.english.summaryId);
      expect(secondAudio.statusCode).toBe(200);
      expect(mock.convert).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/v1/rooms/:code/summaries/:summaryId/audio', () => {
  it('returns cached WAV audio for the matching member language and reuses it', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const english = await joinMember(app, code, { name: 'Asha', language: 'en' });
      await sendMessage(app, code, english.token, 'Stage decoration must finish by 5pm.');
      clearSarvamMock(mock);
      const summary = await summarize(app, code, english.token);

      const audioResponse = await requestAudio(app, code, english.token, summary.english.summaryId);
      expect(audioResponse.statusCode).toBe(200);
      expect(audioResponse.headers['content-type']).toContain('audio/wav');
      expect(audioResponse.rawPayload.equals(Buffer.from('RIFF-test-wav'))).toBe(true);
      expect(mock.convert).toHaveBeenCalledTimes(1);
      expect(mock.convert.mock.calls[0]?.[0]).toMatchObject({
        model: 'bulbul:v4-flash',
        language_code: 'en-IN',
        speaker: 'amelia_en_conversational',
        output_audio_codec: 'wav',
      });

      const cachedAudio = await requestAudio(app, code, english.token, summary.english.summaryId);
      expect(cachedAudio.statusCode).toBe(200);
      expect(cachedAudio.rawPayload.equals(Buffer.from('RIFF-test-wav'))).toBe(true);
      expect(mock.convert).toHaveBeenCalledTimes(1);

      const cachedSummary = await summarize(app, code, english.token);
      expect(cachedSummary.english.audioReady).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('allows any room member to play the canonical English summary audio', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const english = await joinMember(app, code, { name: 'Asha', language: 'en' });
      const hindi = await joinMember(app, code, { name: 'Riya', language: 'hi' });
      const gujarati = await joinMember(app, code, { name: 'Geeta', language: 'gu' });
      await sendMessage(app, code, hindi.token, 'नमस्ते');
      clearSarvamMock(mock);

      // One bilingual request from the Gujarati member carries both variants.
      const bilingual = await summarize(app, code, gujarati.token);
      expect(bilingual.english.language).toBe('en');
      expect(bilingual.native?.language).toBe('gu');
      expect(bilingual.native?.summaryId).not.toBe(bilingual.english.summaryId);
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      expect(mock.translate).toHaveBeenCalledTimes(1);

      // Gujarati, Hindi and English members can all play the English audio.
      for (const member of [gujarati, hindi, english]) {
        const audio = await requestAudio(app, code, member.token, bilingual.english.summaryId);
        expect(audio.statusCode).toBe(200);
        expect(audio.headers['content-type']).toContain('audio/wav');
      }
      // Synthesized once (English), then served from cache for the others.
      expect(mock.convert).toHaveBeenCalledTimes(1);
      expect(mock.convert.mock.calls[0]?.[0]).toMatchObject({
        model: 'bulbul:v4-flash',
        language_code: 'en-IN',
        speaker: 'amelia_en_conversational',
      });

      // Gujarati member plays their own native summary audio.
      const gujaratiAudio = await requestAudio(app, code, gujarati.token, bilingual.native?.summaryId ?? '');
      expect(gujaratiAudio.statusCode).toBe(200);
      expect(mock.convert.mock.calls[1]?.[0]).toMatchObject({ language_code: 'gu-IN' });

      // ...but not another language's native summary (Hindi).
      const hindiBilingual = await summarize(app, code, hindi.token);
      const forbidden = await requestAudio(app, code, gujarati.token, hindiBilingual.native?.summaryId ?? '');
      expect(forbidden.statusCode).toBe(403);
      expect(forbidden.json<{ code: string }>().code).toBe('SUMMARY_LANGUAGE_MISMATCH');

      // Non-members cannot access summary audio at all.
      const outsider = await joinMember(app, await createRoom(app, 'Other Room'), {
        name: 'Outsider',
        language: 'gu',
      });
      const denied = await requestAudio(app, code, outsider.token, bilingual.english.summaryId);
      expect(denied.statusCode).toBe(403);
      expect(denied.json<{ code: string }>().code).toBe('FORBIDDEN');
      const unauthenticated = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/summaries/${bilingual.english.summaryId}/audio`,
      });
      expect(unauthenticated.statusCode).toBe(401);

      // Changing listening language still invalidates old native summaries,
      // while the canonical English summary remains playable.
      const updated = await app.inject({
        method: 'PATCH',
        url: `/api/v1/rooms/${code}/members/${gujarati.member.id}`,
        headers: auth(gujarati.token),
        payload: { language: 'hi' },
      });
      expect(updated.statusCode).toBe(200);
      const oldNative = await requestAudio(app, code, gujarati.token, bilingual.native?.summaryId ?? '');
      expect(oldNative.statusCode).toBe(403);
      expect(oldNative.json<{ code: string }>().code).toBe('SUMMARY_LANGUAGE_MISMATCH');
      const stillEnglish = await requestAudio(app, code, gujarati.token, bilingual.english.summaryId);
      expect(stillEnglish.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('denies audio from another room or summary owned by another room', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const roomA = await createRoom(app, 'Room A');
      const roomB = await createRoom(app, 'Room B');
      const memberA = await joinMember(app, roomA, { name: 'Riya', language: 'en' });
      const memberB = await joinMember(app, roomB, { name: 'Ravi', language: 'en' });
      await sendMessage(app, roomA, memberA.token, 'Hello from room A');
      const summaryA = await summarize(app, roomA, memberA.token);

      const crossRoomCall = await requestAudio(app, roomB, memberB.token, summaryA.english.summaryId);
      expect(crossRoomCall.statusCode).toBe(404);
      expect(crossRoomCall.json<{ code: string }>().code).toBe('SUMMARY_NOT_FOUND');

      const wrongRoomToken = await requestAudio(app, roomA, memberB.token, summaryA.english.summaryId);
      expect(wrongRoomToken.statusCode).toBe(403);
      expect(wrongRoomToken.json<{ code: string }>().code).toBe('FORBIDDEN');

      const summaryWithWrongToken = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${roomA}/summary`,
        headers: auth(memberB.token),
      });
      expect(summaryWithWrongToken.statusCode).toBe(403);
      expect(summaryWithWrongToken.json<{ code: string }>().code).toBe('FORBIDDEN');
    } finally {
      await app.close();
    }
  });

  it('validates summary IDs and requires authentication', async () => {
    const { app } = createTestContext({}, { sarvamClient: createMockSarvamClient().client });

    try {
      const code = await createRoom(app);
      const member = await joinMember(app, code, { name: 'Riya', language: 'en' });

      const missingAuth = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/summaries/${randomUUID()}/audio`,
      });
      expect(missingAuth.statusCode).toBe(401);

      const invalidId = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/summaries/not-a-uuid/audio`,
        headers: auth(member.token),
      });
      expect(invalidId.statusCode).toBe(400);
      expect(invalidId.json<{ code: string }>().code).toBe('VALIDATION_ERROR');

      const unknownId = await requestAudio(app, code, member.token, randomUUID());
      expect(unknownId.statusCode).toBe(404);
      expect(unknownId.json<{ code: string }>().code).toBe('SUMMARY_NOT_FOUND');
    } finally {
      await app.close();
    }
  });

  it('keeps the summary text available when TTS fails and allows retry', async () => {
    const mock: MockSarvamClient = createMockSarvamClient({
      completionsV2: summaryCompletions(),
    });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const member = await joinMember(app, code, { name: 'Riya', language: 'en' });
      await sendMessage(app, code, member.token, 'Stage decoration must finish by 5pm.');
      clearSarvamMock(mock);
      mock.convert
        .mockRejectedValueOnce(Object.assign(new Error('tts down'), { statusCode: 503 }))
        .mockResolvedValueOnce({
          audios: [Buffer.from('RIFF-test-wav').toString('base64')],
          request_id: 'req_retry',
        });
      const summary = await summarize(app, code, member.token);
      expect(summary.english.text).toContain('Crew catch-up');

      const failedAudio = await requestAudio(app, code, member.token, summary.english.summaryId);
      expect(failedAudio.statusCode).toBe(502);
      expect(failedAudio.json<{ code: string }>().code).toBe('SARVAM_UNAVAILABLE');

      const stillAvailable = await summarize(app, code, member.token);
      expect(stillAvailable.english.cached).toBe(true);
      expect(stillAvailable.english.summaryId).toBe(summary.english.summaryId);
      expect(stillAvailable.english.text).toBe(summary.english.text);
      expect(stillAvailable.english.audioReady).toBe(false);
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);

      const retry = await requestAudio(app, code, member.token, summary.english.summaryId);
      expect(retry.statusCode).toBe(200);
      expect(retry.rawPayload.equals(Buffer.from('RIFF-test-wav'))).toBe(true);
      expect(mock.convert).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it('shares one canonical English generation across en/te/hi and reuses cached translations', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const english = await joinMember(app, code, { name: 'Asha', language: 'en' });
      const telugu = await joinMember(app, code, { name: 'Teja', language: 'te' });
      const hindi = await joinMember(app, code, { name: 'Riya', language: 'hi' });
      await sendMessage(app, code, english.token, 'Stage decoration must finish by 5pm.');
      clearSarvamMock(mock);

      const en = await summarize(app, code, english.token);
      expect(en.english.language).toBe('en');
      expect(en.native).toBeNull();
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      expect(mock.translate).not.toHaveBeenCalled();

      const te = await summarize(app, code, telugu.token);
      expect(te.native?.language).toBe('te');
      expect(te.native?.text).toContain('[te-IN]');
      expect(te.english.summaryId).toBe(en.english.summaryId);
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      expect(mock.translate).toHaveBeenCalledTimes(1);

      const hi = await summarize(app, code, hindi.token);
      expect(hi.native?.language).toBe('hi');
      expect(hi.native?.text).toContain('[hi-IN]');
      expect(hi.english.summaryId).toBe(en.english.summaryId);
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      expect(mock.translate).toHaveBeenCalledTimes(2);

      // Repeats reuse the canonical generation and each cached translation.
      const en2 = await summarize(app, code, english.token);
      const te2 = await summarize(app, code, telugu.token);
      const hi2 = await summarize(app, code, hindi.token);
      expect(en2.english.cached).toBe(true);
      expect(te2.native?.cached).toBe(true);
      expect(hi2.native?.cached).toBe(true);
      expect(te2.native?.summaryId).toBe(te.native?.summaryId);
      expect(hi2.native?.summaryId).toBe(hi.native?.summaryId);
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      expect(mock.translate).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it('never caches invalid model output; a later valid response generates and caches normally', async () => {
    let invalid = true;
    const completionsV2 = vi.fn(async (request: { messages: Array<{ content: string }> }) => {
      const userPrompt = request.messages[1]?.content ?? '';
      const ids = [...userPrompt.matchAll(/- id: ([^ |]+)/g)].map((match) => match[1] ?? '');
      return chatCompletion(
        JSON.stringify({
          headline: 'Crew catch-up',
          overview: invalid ? 'x'.repeat(501) : 'Recent room updates.',
          key_updates: [],
          decisions: [],
          action_items: [],
          source_message_ids: ids,
        }),
      );
    });
    const mock = createMockSarvamClient({ completionsV2 });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const member = await joinMember(app, code, { name: 'Asha', language: 'en' });
      await sendMessage(app, code, member.token, 'Stage decoration must finish by 5pm.');
      clearSarvamMock(mock);

      const rejected = await app.inject({
        method: 'POST',
        url: `/api/v1/rooms/${code}/summary`,
        headers: auth(member.token),
      });
      expect(rejected.statusCode).toBe(502);
      expect(rejected.json<{ code: string }>().code).toBe('SUMMARY_INVALID_SCHEMA');

      invalid = false;
      const recovered = await summarize(app, code, member.token);
      expect(recovered.english.cached).toBe(false);
      expect(recovered.english.text).toContain('Crew catch-up');

      const cached = await summarize(app, code, member.token);
      expect(cached.english.cached).toBe(true);
      expect(cached.english.summaryId).toBe(recovered.english.summaryId);
    } finally {
      await app.close();
    }
  });

  it('falls back to the readable English recap when translation fails, without caching the failure', async () => {
    const mock = createMockSarvamClient({ completionsV2: summaryCompletions() });
    const { app } = createTestContext({}, { sarvamClient: mock.client });

    try {
      const code = await createRoom(app);
      const english = await joinMember(app, code, { name: 'Asha', language: 'en' });
      const telugu = await joinMember(app, code, { name: 'Teja', language: 'te' });
      await sendMessage(app, code, english.token, 'Stage decoration must finish by 5pm.');
      clearSarvamMock(mock);

      const en = await summarize(app, code, english.token);
      expect(en.english.language).toBe('en');

      mock.translate.mockRejectedValueOnce(new Error('translate down'));
      const fallback = await summarize(app, code, telugu.token);
      expect(fallback.native).toBeNull();
      expect(fallback.english.language).toBe('en');
      expect(fallback.english.text).toBe(en.english.text);
      expect(fallback.english.summaryId).toBe(en.english.summaryId);

      // Failure was not cached: the next Telugu request translates successfully.
      const translated = await summarize(app, code, telugu.token);
      expect(translated.native?.language).toBe('te');
      expect(translated.native?.text).toContain('[te-IN]');
      expect(translated.native?.cached).toBe(false);
      expect(translated.english.summaryId).toBe(en.english.summaryId);
      expect(mock.completionsV2).toHaveBeenCalledTimes(1);
      expect(mock.translate).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });
});
