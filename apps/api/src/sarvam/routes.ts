import type { FastifyPluginCallback } from 'fastify';
import type { RoomService } from '../rooms/service.js';
import { extractBearerToken } from '../rooms/session.js';
import type { SarvamClientPort } from './client.js';
import type { SarvamConfig } from './config.js';
import { AppError } from '../errors/app-error.js';
import {
  parseInput,
  roomParamsSchema,
  translateBodySchema,
  synthesizeBodySchema,
  taskDraftBodySchema,
  taskDraftResponseSchema,
} from './schemas.js';
import { transcribeAudio } from './services/transcription.js';
import { translateText } from './services/translation.js';
import { synthesizeSpeech } from './services/synthesis.js';
import { extractTaskDraft } from './services/task-extraction.js';
import { sarvamNotConfigured } from './errors.js';
import { GUEST_COOKIE_NAME, parseCookieHeader } from '../rooms/session.js';
import { ttsSpeakerFor } from './speakers.js';
import { voicePreviewBodySchema } from './schemas.js';
import type { Language } from '../rooms/types.js';

// Fixed short sample per language for the Profile voice preview (same lines
// the client used with device speech synthesis before server preview).
const VOICE_PREVIEW_SAMPLES: Record<Language, string> = {
  hi: 'नमस्ते, Taalmel में आपका स्वागत है',
  bn: 'নমস্কার, Taalmel-এ স্বাগতম',
  ta: 'வணக்கம், Taalmel-க்கு வரவேற்கிறோம்',
  te: 'నమస్కారం, Taalmel కు స్వాగతం',
  mr: 'नमस्कार, Taalmel मध्ये स्वागत आहे',
  gu: 'નમસ્કાર, Taalmel માં સ્વાગત છે',
  kn: 'ನಮಸ್ಕಾರ, Taalmel ಗೆ ಸ್ವಾಗತ',
  ml: 'നമസ്കാരം, Taalmel-ലേക്ക് സ്വാഗതം',
  pa: 'ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ, Taalmel ਵਿੱਚ ਸਵਾਗਤ ਹੈ',
  or: 'ନମସ୍କାର, Taalmel କୁ ସ୍ୱାଗତ',
  en: 'Welcome to Taalmel',
};

export interface AiRoutesOptions {
  roomService: RoomService;
  sarvamClient: SarvamClientPort | null;
  sarvamConfig: SarvamConfig;
}

export const aiRoutes: FastifyPluginCallback<AiRoutesOptions> = (
  app,
  options,
  done,
) => {
  const { roomService, sarvamClient, sarvamConfig } = options;

  // Authenticate before any provider call, then fail fast if Sarvam is not configured.
  async function requireSarvam(code: string, authorization: string | undefined): Promise<void> {
    await roomService.authenticateRoomMember(code, extractBearerToken(authorization));
    if (!sarvamClient || !sarvamConfig.isConfigured) {
      throw sarvamNotConfigured();
    }
  }

  // Guest-cookie-authenticated Sarvam voice preview for Profile settings.
  // Speaker is derived server-side from language + preset (verified matrix).
  app.post('/guest-sessions/voice-preview', async (request, reply) => {
    const startedAt = Date.now();
    const guestToken = parseCookieHeader(request.headers.cookie, GUEST_COOKIE_NAME);
    await roomService.getGuestSession(guestToken);
    if (!sarvamClient || !sarvamConfig.isConfigured) {
      throw sarvamNotConfigured();
    }
    const body = parseInput(voicePreviewBodySchema, request.body);
    const result = await synthesizeSpeech(sarvamClient, {
      text: VOICE_PREVIEW_SAMPLES[body.language],
      languageCode: body.language,
      speaker: ttsSpeakerFor(body.language, body.voicePreset),
    });
    request.log.info({
      operation: 'voice-preview',
      model: 'bulbul:v4-flash',
      language: body.language,
      voicePreset: body.voicePreset,
      requestId: result.providerRequestId,
      elapsedMs: Date.now() - startedAt,
    });
    return reply.type('audio/wav').send(result.audio);
  });

  app.post(
    '/rooms/:code/ai/transcribe',
    async (request, reply) => {
      const startedAt = Date.now();
      const { code } = parseInput(roomParamsSchema, request.params);
      await requireSarvam(code, request.headers.authorization);

      const upload = await request.file();
      if (!upload) {
        throw new AppError(400, 'MISSING_AUDIO_FILE', 'Multipart audio field `file` is required');
      }

      // @fastify/multipart gives a Node.js readable stream; buffer it safely.
      const chunks: Buffer[] = [];
      const stream = upload.file as unknown as NodeJS.ReadableStream;
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
      }
      const audio = Buffer.concat(chunks);

      const keyterms = parseKeyterms(upload.fields.keyterms);

      const result = await transcribeAudio(sarvamClient!, {
        audio,
        filename: upload.filename,
        contentType: upload.mimetype,
        ...(keyterms !== undefined ? { keyterms } : {}),
      });

      request.log.info({
        operation: 'speech-to-text',
        model: 'saaras:v4',
        requestId: result.providerRequestId,
        elapsedMs: Date.now() - startedAt,
      });

      return reply.send({
        transcript: result.transcript,
        detectedLanguage: result.languageCode,
        languageProbability: result.languageProbability,
        providerRequestId: result.providerRequestId,
      });
    },
  );

  app.post(
    '/rooms/:code/ai/translate',
    async (request, reply) => {
      const startedAt = Date.now();
      const { code } = parseInput(roomParamsSchema, request.params);
      await requireSarvam(code, request.headers.authorization);

      const body = parseInput(translateBodySchema, request.body);

      const result = await translateText(sarvamClient!, {
        text: body.text,
        sourceLanguageCode: body.sourceLanguageCode,
        targetLanguageCode: body.targetLanguageCode,
        style: body.style,
      });

      request.log.info({
        operation: 'translate',
        model: result.model,
        requestId: result.providerRequestId,
        elapsedMs: Date.now() - startedAt,
      });

      return reply.send({
        translatedText: result.translatedText,
        sourceLanguageCode: result.sourceLanguageCode,
        targetLanguageCode: result.targetLanguageCode,
        model: result.model,
        providerRequestId: result.providerRequestId,
      });
    },
  );

  app.post(
    '/rooms/:code/ai/synthesize',
    async (request, reply) => {
      const startedAt = Date.now();
      const { code } = parseInput(roomParamsSchema, request.params);
      await requireSarvam(code, request.headers.authorization);

      const body = parseInput(synthesizeBodySchema, request.body);

      const result = await synthesizeSpeech(sarvamClient!, {
        text: body.text,
        languageCode: body.languageCode,
        speaker: body.speaker,
      });

      request.log.info({
        operation: 'text-to-speech',
        model: 'bulbul:v4-flash',
        requestId: result.providerRequestId,
        elapsedMs: Date.now() - startedAt,
      });

      return reply.type('audio/wav').send(result.audio);
    },
  );

  app.post(
    '/rooms/:code/ai/task-draft',
    async (request, reply) => {
      const startedAt = Date.now();
      const { code } = parseInput(roomParamsSchema, request.params);
      await requireSarvam(code, request.headers.authorization);

      const body = parseInput(taskDraftBodySchema, request.body);

      const result = await extractTaskDraft(sarvamClient!, {
        transcript: body.transcript,
        sourceLanguageCode: body.sourceLanguageCode,
      });

      const validated = taskDraftResponseSchema.parse({
        isActionable: result.isActionable,
        action: result.action,
        location: result.location,
        headcount: result.headcount,
        time: result.time,
      });

      request.log.info({
        operation: 'task-extraction',
        model: 'sarvam-105b',
        requestId: result.providerRequestId,
        elapsedMs: Date.now() - startedAt,
      });

      return reply.send({
        ...validated,
        providerRequestId: result.providerRequestId,
      });
    },
  );

  done();
};

function parseKeyterms(value: unknown): string[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const raw = typeof value === 'string' ? value : JSON.stringify(value);
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
      return parsed;
    }
  } catch {
    // fall through to invalid
  }
  throw new AppError(400, 'INVALID_KEYTERMS', 'keyterms must be a JSON-encoded array of strings');
}
