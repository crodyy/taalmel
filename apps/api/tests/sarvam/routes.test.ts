import { describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { AppError } from '../../src/errors/app-error.js';
import type { RoomService } from '../../src/rooms/service.js';
import type { StoredMember } from '../../src/rooms/types.js';
import type { SarvamClientPort } from '../../src/sarvam/client.js';
import { aiRoutes } from '../../src/sarvam/routes.js';
import { sarvamNotConfigured } from '../../src/sarvam/errors.js';
import { createHash } from 'node:crypto';

function makeMockRoomService(token: string | null): RoomService {
  const authenticateRoomMember = vi.fn(async (_code: string, providedToken: string | null): Promise<StoredMember> => {
    if (providedToken !== token) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or missing token');
    }
    return {
      roomId: 'room-1',
      memberId: 'member-1',
      name: 'Riya',
      language: 'hi',
      role: 'organizer',
      voicePreset: null,
      sessionTokenHash: createHash('sha256').update(token ?? '').digest('hex'),
      joinedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      leftAt: null,
      guestId: null,
      listeningLanguage: 'hi',
      historyAfterSeq: 0,
    };
  });

  return {
    authenticateRoomMember,
    close: vi.fn(),
    createRoom: vi.fn(),
    findRoomByCode: vi.fn(),
    findMember: vi.fn(),
    insertMember: vi.fn(),
    findActiveMemberByTokenHash: vi.fn(),
    listActiveMembers: vi.fn(),
    countActiveMembers: vi.fn(),
    reactivateMember: vi.fn(),
    updateMember: vi.fn(),
    markMemberLeft: vi.fn(),
  } as unknown as RoomService;
}

function makeMockSarvamClient(): SarvamClientPort {
  return {
    speechToText: { transcribe: vi.fn(async () => ({ transcript: 'नमस्ते', language_code: 'hi-IN', language_probability: 0.97, request_id: 'req_tts' })) },
    text: { translate: vi.fn(async () => ({ translated_text: 'Hello', source_language_code: 'hi-IN', request_id: 'req_tr' })) },
    textToSpeech: { convert: vi.fn(async () => ({ audios: ['UklGRiAAB'], request_id: 'req_ts' })) },
    chat: { completionsV2: vi.fn(async () => ({ id: 'chat_1', choices: [{ message: { role: 'assistant', content: JSON.stringify({ is_actionable: false, action: null, location: null, headcount: null, time: null }) }, finish_reason: 'stop' }], created: 123, model: 'sarvam-105b', object: 'chat.completion' })) },
  } as unknown as SarvamClientPort;
}

async function buildTestApp(sarvamClient: SarvamClientPort | null, token: string | null = 'valid-token'): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(multipart, { limits: { fields: 10, fileSize: 25 * 1024 * 1024, files: 1, headerPairs: 2000 } });
  await app.register(aiRoutes, {
    prefix: '/api/v1',
    roomService: makeMockRoomService(token),
    sarvamClient,
    sarvamConfig: { apiKey: 'key', isConfigured: true, timeoutSeconds: 45, maxRetries: 2 },
  });
  return app;
}

function authHeader(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

describe('POST /api/v1/rooms/:code/ai/transcribe', () => {
  it('requires authentication before any provider call', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), null);

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/transcribe',
        headers: authHeader('wrong-token'),
      });

      expect(response.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('returns SARVAM_NOT_CONFIGURED when no API key', async () => {
    const app = await buildTestApp(null, 'valid-token');

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/transcribe',
        headers: authHeader('valid-token'),
      });

      expect(response.statusCode).toBe(503);
      expect(response.json<{ code: string }>().code).toBe('SARVAM_NOT_CONFIGURED');
    } finally {
      await app.close();
    }
  });

  it('returns 400+ when no audio file is provided', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), 'valid-token');

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/transcribe',
        headers: { ...authHeader('valid-token'), 'content-type': 'multipart/form-data' },
        payload: {},
      });

      expect(response.statusCode).toBeGreaterThanOrEqual(400);
    } finally {
      await app.close();
    }
  });

  it('returns transcript and detected language', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), 'valid-token');

    // Use content-type header with multipart body payload (compatible with
    // @fastify/multipart v10.1.10 / fastify v5.12.10). The
    // multipart:true option is not supported in this version.
    const boundary = '----taalmel-test-boundary';
    const multipartBody = [
      '--' + boundary,
      'Content-Disposition: form-data; name="file"; filename="message.wav"',
      'Content-Type: audio/wav',
      '',
      'fake-wav-bytes',
      '--' + boundary + '--',
    ].join('\r\n') + '\r\n';

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/transcribe',
        headers: { ...authHeader('valid-token'), 'content-type': 'multipart/form-data; boundary=' + boundary },
        payload: multipartBody,
      });

      expect(response.statusCode).toBe(200);
      const body = response.json<{
        transcript: string;
        detectedLanguage: string | null;
        languageProbability: number | null;
        providerRequestId: string | null;
      }>();
      expect(body.transcript).toBe('नमस्ते');
      expect(body.detectedLanguage).toBe('hi-IN');
      expect(body.languageProbability).toBe(0.97);
      expect(body.providerRequestId).toBe('req_tts');
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/v1/rooms/:code/ai/translate', () => {
  it('requires authentication', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), null);

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/translate',
        headers: authHeader('wrong-token'),
        payload: { text: 'Hello', sourceLanguageCode: 'en-IN', targetLanguageCode: 'hi-IN', style: 'formal' },
      });

      expect(response.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('returns translated text and model used', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), 'valid-token');

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/translate',
        headers: authHeader('valid-token'),
        payload: { text: 'नमस्ते', sourceLanguageCode: 'hi-IN', targetLanguageCode: 'en-IN', style: 'formal' },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json<{
        translatedText: string;
        sourceLanguageCode: string;
        targetLanguageCode: string;
        model: string;
        providerRequestId: string | null;
      }>();
      expect(body.translatedText).toBe('Hello');
      expect(body.model).toBe('sarvam-translate:v1');
    } finally {
      await app.close();
    }
  });

  it('rejects invalid payloads', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), 'valid-token');

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/translate',
        headers: authHeader('valid-token'),
        payload: { text: '', sourceLanguageCode: 'en-IN', targetLanguageCode: 'hi-IN', style: 'formal' },
      });

      expect(response.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/v1/rooms/:code/ai/synthesize', () => {
  it('requires authentication', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), null);

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/synthesize',
        headers: authHeader('wrong-token'),
        payload: { text: 'नमस्ते', languageCode: 'hi-IN', speaker: 'simran_hi_customer' },
      });

      expect(response.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('returns binary WAV audio with correct content type', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), 'valid-token');

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/synthesize',
        headers: authHeader('valid-token'),
        payload: { text: 'नमस्ते', languageCode: 'hi-IN', speaker: 'simran_hi_customer' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toBe('audio/wav');
      expect(response.body.length).toBeGreaterThan(0);
    } finally {
      await app.close();
    }
  });

  it('rejects missing speaker', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), 'valid-token');

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/synthesize',
        headers: authHeader('valid-token'),
        payload: { text: 'नमस्ते', languageCode: 'hi-IN', speaker: '' },
      });

      expect(response.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/v1/rooms/:code/ai/task-draft', () => {
  it('requires authentication', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), null);

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/task-draft',
        headers: authHeader('wrong-token'),
        payload: { transcript: 'Hello', sourceLanguageCode: 'en-IN' },
      });

      expect(response.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('returns validated task draft', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), 'valid-token');

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/task-draft',
        headers: authHeader('valid-token'),
        payload: { transcript: 'Please send two volunteers.', sourceLanguageCode: 'en-IN' },
      });

      expect(response.statusCode).toBe(200);
      const body = response.json<{
        isActionable: boolean;
        action: string | null;
        location: string | null;
        headcount: number | null;
        time: string | null;
        providerRequestId: string | null;
      }>();
      expect(body.isActionable).toBe(false);
      expect(body.action).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('rejects invalid payloads', async () => {
    const app = await buildTestApp(makeMockSarvamClient(), 'valid-token');

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/rooms/ABCDEF/ai/task-draft',
        headers: authHeader('valid-token'),
        payload: { transcript: '', sourceLanguageCode: 'en-IN' },
      });

      expect(response.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });
});

describe('sarvamNotConfigured error', () => {
  it('returns 503 with clear code', () => {
    const error = sarvamNotConfigured();
    expect(error.statusCode).toBe(503);
    expect(error.code).toBe('SARVAM_NOT_CONFIGURED');
  });
});
