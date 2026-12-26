import Fastify, { LogController, type FastifyInstance } from 'fastify';
import type { Env } from './config/env.js';
import { createLoggerOptions } from './lib/logger.js';
import { registerErrorHandler } from './middleware/error-handler.js';
import { registerRequestId, REQUEST_ID_HEADER, resolveRequestId } from './middleware/request-id.js';
import { registerSecurity } from './plugins/security.js';
import { createRealtime } from './realtime/socket.js';
import { roomRoutes } from './routes/rooms.js';
import { healthRoutes } from './routes/health.js';
import { generateRoomCode, generateSessionToken } from './rooms/session.js';
import { RoomService } from './rooms/service.js';
import type { RoomStore } from './rooms/types.js';

export interface BuildAppOptions {
  roomStore: RoomStore;
  generateRoomCode?: () => string;
  generateSessionToken?: () => string;
}

export function buildApp(env: Env, options: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger: createLoggerOptions(env),
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    requestIdHeader: false,
    genReqId: (request) => resolveRequestId(request.headers[REQUEST_ID_HEADER]),
  });

  const roomService = new RoomService({
    store: options.roomStore,
    generateCode: options.generateRoomCode ?? generateRoomCode,
    generateToken: options.generateSessionToken ?? generateSessionToken,
  });
  const realtime = createRealtime(app, env, roomService);

  registerRequestId(app);
  registerErrorHandler(app);
  registerSecurity(app, env);
  app.register(healthRoutes, { prefix: '/api/v1' });
  app.register(roomRoutes, {
    prefix: '/api/v1',
    roomService,
    publisher: realtime.publisher,
  });

  app.addHook('onClose', async () => {
    await realtime.close();
    await roomService.close();
  });

  return app;
}
