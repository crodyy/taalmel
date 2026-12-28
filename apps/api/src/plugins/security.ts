import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import type { FastifyInstance } from 'fastify';
import type { Env } from '../config/env.js';
import { REQUEST_ID_HEADER } from '../middleware/request-id.js';

const ALLOWED_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const ALLOWED_HEADERS = ['Content-Type', 'Authorization', 'X-Request-Id'];

export function registerSecurity(app: FastifyInstance, env: Pick<Env, 'WEB_ORIGINS'>): void {
  app.register(helmet, { global: true });

  app.register(cors, {
    origin: env.WEB_ORIGINS,
    methods: ALLOWED_METHODS,
    allowedHeaders: ALLOWED_HEADERS,
    exposedHeaders: [REQUEST_ID_HEADER],
    credentials: true,
    maxAge: 600,
  });
}
