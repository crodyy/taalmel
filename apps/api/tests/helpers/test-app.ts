import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { loadEnv, type Env } from '../../src/config/env.js';

export function createTestEnv(overrides: NodeJS.ProcessEnv = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}

export function createTestApp(overrides: NodeJS.ProcessEnv = {}): FastifyInstance {
  return buildApp(createTestEnv(overrides));
}
