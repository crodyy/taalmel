import Fastify, { LogController, type FastifyInstance } from 'fastify';
import type { Env } from './config/env.js';
import { createLoggerOptions } from './lib/logger.js';
import { registerErrorHandler } from './middleware/error-handler.js';
import { registerRequestId, REQUEST_ID_HEADER, resolveRequestId } from './middleware/request-id.js';
import { registerSecurity } from './plugins/security.js';
import { healthRoutes } from './routes/health.js';

export function buildApp(env: Env): FastifyInstance {
  const app = Fastify({
    logger: createLoggerOptions(env),
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    requestIdHeader: false,
    genReqId: (request) => resolveRequestId(request.headers[REQUEST_ID_HEADER]),
  });

  registerRequestId(app);
  registerErrorHandler(app);
  registerSecurity(app, env);
  app.register(healthRoutes, { prefix: '/api/v1' });

  return app;
}
