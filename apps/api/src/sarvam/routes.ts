import type { FastifyPluginCallback } from 'fastify';
import type { RoomService } from '../rooms/service.js';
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
import { createLogger } from '../lib/logger.js';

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
  const logger = createLogger({ LOG_LEVEL: 'info' });

  app.post(
    '/rooms/:code/ai/transcribe',
    async (request, reply) => {
      const { code } = parseInput(roomParamsSchema, request.params);
      const token = bearerTokenFromHeader(request.headers.authorization);

      // Authenticate before any provider call.
      await roomService.authenticateRoomMember(code, token);

      if (!sarvamClient || !sarvamConfig.isConfigured) {
        throw sarvamNotConfigured();
      }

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

      const result = await transcribeAudio(sarvamClient, {
        audio,
        filename: upload.filename,
        contentType: upload.mimetype,
        ...(keyterms !== undefined ? { keyterms } : {}),
      });

      logger.info({
        operation: 'speech-to-text',
        model: 'saaras:v4',
        requestId: result.providerRequestId,
        elapsedMs: 0,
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
      const { code } = parseInput(roomParamsSchema, request.params);
      const token = bearerTokenFromHeader(request.headers.authorization);

      await roomService.authenticateRoomMember(code, token);

      if (!sarvamClient || !sarvamConfig.isConfigured) {
        throw sarvamNotConfigured();
      }

      const body = parseInput(translateBodySchema, request.body);

      const result = await translateText(sarvamClient, {
        text: body.text,
        sourceLanguageCode: body.sourceLanguageCode,
        targetLanguageCode: body.targetLanguageCode,
        style: body.style,
      });

      logger.info({
        operation: 'translate',
        model: result.model,
        requestId: result.providerRequestId,
        elapsedMs: 0,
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
      const { code } = parseInput(roomParamsSchema, request.params);
      const token = bearerTokenFromHeader(request.headers.authorization);

      await roomService.authenticateRoomMember(code, token);

      if (!sarvamClient || !sarvamConfig.isConfigured) {
        throw sarvamNotConfigured();
      }

      const body = parseInput(synthesizeBodySchema, request.body);

      const result = await synthesizeSpeech(sarvamClient, {
        text: body.text,
        languageCode: body.languageCode,
        speaker: body.speaker,
      });

      logger.info({
        operation: 'text-to-speech',
        model: 'bulbul:v4-flash',
        requestId: result.providerRequestId,
        elapsedMs: 0,
      });

      return reply.type('audio/wav').send(result.audio);
    },
  );

  app.post(
    '/rooms/:code/ai/task-draft',
    async (request, reply) => {
      const { code } = parseInput(roomParamsSchema, request.params);
      const token = bearerTokenFromHeader(request.headers.authorization);

      await roomService.authenticateRoomMember(code, token);

      if (!sarvamClient || !sarvamConfig.isConfigured) {
        throw sarvamNotConfigured();
      }

      const body = parseInput(taskDraftBodySchema, request.body);

      const result = await extractTaskDraft(sarvamClient, {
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

      logger.info({
        operation: 'task-extraction',
        model: 'sarvam-105b',
        requestId: result.providerRequestId,
        elapsedMs: 0,
      });

      return reply.send({
        ...validated,
        providerRequestId: result.providerRequestId,
      });
    },
  );

  done();
};

function bearerTokenFromHeader(authorization: string | undefined): string | null {
  if (typeof authorization !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1] ?? null;
}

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
