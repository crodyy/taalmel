import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createDatabasePool } from './db/pool.js';
import { createLogger } from './lib/logger.js';
import { PostgresRoomStore } from './rooms/postgres-store.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;
const ENV_FILE_PATH = fileURLToPath(new URL('../.env', import.meta.url));

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error && typeof error.code === 'string';
}

function loadEnvFileIfPresent(): void {
  try {
    process.loadEnvFile(ENV_FILE_PATH);
  } catch (error) {
    if (isErrnoException(error) && error.code === 'ENOENT') {
      return;
    }

    throw error;
  }
}

function reportFatalStartupError(error: unknown): void {
  const logger = createLogger({ LOG_LEVEL: 'error' });
  logger.fatal({ err: error }, 'Failed to start Taalmel API');
  process.exitCode = 1;
}

function registerShutdownHandlers(app: FastifyInstance): void {
  let shuttingDown = false;

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    app.log.info({ signal }, 'Graceful shutdown started');

    const timeout = setTimeout(() => {
      app.log.error({ timeoutMs: SHUTDOWN_TIMEOUT_MS }, 'Graceful shutdown timed out');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    try {
      await app.close();
      clearTimeout(timeout);
      app.log.info('Graceful shutdown complete');
    } catch (error) {
      clearTimeout(timeout);
      app.log.error({ err: error }, 'Graceful shutdown failed');
      process.exitCode = 1;
    }
  };

  process.once('SIGINT', (signal) => {
    void shutdown(signal);
  });
  process.once('SIGTERM', (signal) => {
    void shutdown(signal);
  });
}

async function start(): Promise<void> {
  loadEnvFileIfPresent();
  const env = loadEnv();
  const pool = createDatabasePool(env.DATABASE_URL);
  const roomStore = new PostgresRoomStore(pool);
  const app = buildApp(env, { roomStore, enableMessageWorker: true });

  registerShutdownHandlers(app);

  try {
    const address = await app.listen({ host: env.HOST, port: env.PORT });
    app.log.info({ address }, 'Taalmel API listening');
  } catch (error) {
    app.log.error({ err: error }, 'Failed to bind server');

    try {
      await app.close();
    } catch (closeError) {
      app.log.error({ err: closeError }, 'Failed to close application after startup failure');
    }

    process.exitCode = 1;
  }
}

void start().catch(reportFatalStartupError);
