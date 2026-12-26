import pino, { type Logger, type LoggerOptions } from 'pino';
import { SERVICE_NAME } from '../config/constants.js';
import type { Env } from '../config/env.js';

export const LOG_REDACTION_PATHS = [
  'req.headers.*',
  'res.headers.*',
  'password',
  '*.password',
  'token',
  '*.token',
  'secret',
  '*.secret',
  'apiKey',
  '*.apiKey',
  'api_key',
  '*.api_key',
] as const;

export function createLoggerOptions(config: Pick<Env, 'LOG_LEVEL'>): LoggerOptions {
  return {
    level: config.LOG_LEVEL,
    base: { service: SERVICE_NAME },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [...LOG_REDACTION_PATHS],
      censor: '[REDACTED]',
    },
  };
}

export function createLogger(config: Pick<Env, 'LOG_LEVEL'>): Logger {
  return pino(createLoggerOptions(config));
}
