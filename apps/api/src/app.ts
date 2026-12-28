import Fastify, { LogController, type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import type { Env } from './config/env.js';
import { loadSarvamConfig, type SarvamConfig } from './sarvam/config.js';
import { createSarvamClient, type SarvamClientPort } from './sarvam/client.js';
import { createLoggerOptions } from './lib/logger.js';
import { registerErrorHandler } from './middleware/error-handler.js';
import { registerRequestId, REQUEST_ID_HEADER, resolveRequestId } from './middleware/request-id.js';
import { registerSecurity } from './plugins/security.js';
import { createRealtime } from './realtime/socket.js';
import { roomRoutes } from './routes/rooms.js';
import { aiRoutes } from './sarvam/routes.js';
import { healthRoutes } from './routes/health.js';
import { generateRoomCode, generateSessionToken } from './rooms/session.js';
import { RoomService } from './rooms/service.js';
import type { RoomStore } from './rooms/types.js';

export interface BuildAppOptions {
  roomStore: RoomStore;
  generateRoomCode?: () => string;
  generateSessionToken?: () => string;
  sarvamClient?: SarvamClientPort | null;
  now?: () => number;
  enableMessageWorker?: boolean;
}

export function buildApp(
  env: Env,
  options: BuildAppOptions,
): FastifyInstance & { roomService: RoomService } {
  const app = Fastify({
    logger: createLoggerOptions(env),
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    requestIdHeader: false,
    genReqId: (request) => resolveRequestId(request.headers[REQUEST_ID_HEADER]),
  });

  const sarvamConfig: SarvamConfig = loadSarvamConfig({
    apiKey: env.SARVAM_API_KEY,
    timeoutSeconds: env.SARVAM_TIMEOUT_SECONDS,
    maxRetries: env.SARVAM_MAX_RETRIES,
  });
  const sarvamClient =
    options.sarvamClient !== undefined
      ? options.sarvamClient
      : createSarvamClient(sarvamConfig);

  const roomService = new RoomService({
    store: options.roomStore,
    generateCode: options.generateRoomCode ?? generateRoomCode,
    generateToken: options.generateSessionToken ?? generateSessionToken,
    sarvamClient,
    logger: app.log,
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
  const realtime = createRealtime(app, env, roomService);

  roomService.setMessageEventHandler(async (event) => {
    if (event.type === 'state') {
      const state = await roomService.getStateForRoom(event.roomCode);
      realtime.publisher.publishState(event.roomCode, state);
    } else {
      realtime.publisher.publishRenditionFailed(event.roomCode, event.memberId, {
        messageId: event.messageId,
        language: event.language,
        errorCode: event.errorCode,
      });
    }
  });

  if (options.enableMessageWorker === true) {
    const timer = setInterval(() => {
      void roomService.processPendingMessages(5).catch(() => undefined);
    }, 1000);
    timer.unref();
    app.addHook('onClose', () => {
      clearInterval(timer);
    });
  }

  registerRequestId(app);
  registerErrorHandler(app);
  registerSecurity(app, env);

  app.register(multipart, {
    limits: {
      fields: 10,
      fileSize: 25 * 1024 * 1024, // 25 MB
      files: 1,
      headerPairs: 2000,
    },
  });

  // Conservative rate limiting so a room member cannot consume unlimited
  // Sarvam API credits. 30 requests per minute per client IP.
  app.register(rateLimit, {
    max: 30,
    timeWindow: 60 * 1000,
  });

  app.register(healthRoutes, { prefix: '/api/v1' });
  app.register(roomRoutes, {
    prefix: '/api/v1',
    roomService,
    publisher: realtime.publisher,
    guestCookieSecure: env.NODE_ENV === 'production',
    webOrigins: env.WEB_ORIGINS,
  });
  app.register(aiRoutes, {
    prefix: '/api/v1',
    roomService,
    sarvamClient,
    sarvamConfig,
  });

  app.addHook('onClose', async () => {
    await realtime.close();
    await roomService.close();
  });

  return Object.assign(app, { roomService });
}
