import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { createLoggerOptions } from '../src/lib/logger.js';

describe('structured logging', () => {
  it('emits JSON logs with service metadata and redacts sensitive data', () => {
    const lines: string[] = [];
    const logger = pino(createLoggerOptions({ LOG_LEVEL: 'info' }), {
      write(message: string) {
        lines.push(message);
      },
    });

    logger.info(
      {
        req: {
          headers: {
            authorization: 'Bearer super-secret-token',
            cookie: 'session=secret-cookie',
            'x-api-key': 'secret-api-key',
          },
        },
        res: {
          headers: {
            'set-cookie': 'session=secret-set-cookie',
          },
        },
        password: 'hunter2',
        token: 'secret-token',
        nested: {
          password: 'nested-hunter2',
          secret: 'nested-secret',
          visible: 'ok',
        },
        visible: 'safe',
      },
      'request completed',
    );

    expect(lines).toHaveLength(1);
    const line = lines[0];
    if (line === undefined) {
      throw new Error('Expected a log line');
    }

    const entry: unknown = JSON.parse(line);
    expect(entry).not.toBeNull();
    expect(entry).toMatchObject({
      level: 30,
      service: 'taalmel-api',
      msg: 'request completed',
      password: '[REDACTED]',
      token: '[REDACTED]',
      nested: {
        password: '[REDACTED]',
        secret: '[REDACTED]',
        visible: 'ok',
      },
      visible: 'safe',
      req: {
        headers: {
          authorization: '[REDACTED]',
          cookie: '[REDACTED]',
          'x-api-key': '[REDACTED]',
        },
      },
      res: {
        headers: {
          'set-cookie': '[REDACTED]',
        },
      },
    });

    const record = entry as Record<string, unknown>;
    expect(typeof record['time']).toBe('string');
    expect(line).not.toContain('super-secret-token');
    expect(line).not.toContain('secret-cookie');
    expect(line).not.toContain('secret-api-key');
    expect(line).not.toContain('secret-set-cookie');
    expect(line).not.toContain('hunter2');
    expect(line).not.toContain('nested-secret');
  });
});
