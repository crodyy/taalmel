import type { OutgoingHttpHeaders } from 'node:http';
import { describe, expect, it } from 'vitest';
import type { ErrorResponse } from '../src/middleware/error-handler.js';
import { createTestApp } from './helpers/test-app.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function readRequestId(headers: OutgoingHttpHeaders): string {
  const value = headers['x-request-id'];
  if (typeof value !== 'string') {
    throw new Error('Expected an x-request-id response header');
  }

  return value;
}

describe('request ID handling', () => {
  it('generates a UUID when no request ID is supplied', async () => {
    const app = createTestApp();

    try {
      const response = await app.inject({ method: 'GET', url: '/api/v1/health' });

      expect(readRequestId(response.headers)).toMatch(UUID_PATTERN);
    } finally {
      await app.close();
    }
  });

  it('accepts and echoes a valid incoming request ID', async () => {
    const app = createTestApp();

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { 'x-request-id': 'client-trace_123.abc-XYZ' },
      });

      expect(readRequestId(response.headers)).toBe('client-trace_123.abc-XYZ');
    } finally {
      await app.close();
    }
  });

  it.each(['contains spaces', 'x'.repeat(129), 'invalid/slash', ''])(
    'replaces invalid incoming request ID %j with a UUID',
    async (incoming) => {
      const app = createTestApp();

      try {
        const response = await app.inject({
          method: 'GET',
          url: '/api/v1/health',
          headers: { 'x-request-id': incoming },
        });

        const requestId = readRequestId(response.headers);
        expect(requestId).not.toBe(incoming);
        expect(requestId).toMatch(UUID_PATTERN);
      } finally {
        await app.close();
      }
    },
  );

  it('propagates the request ID through error responses', async () => {
    const app = createTestApp();

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/missing',
        headers: { 'x-request-id': 'trace-error' },
      });

      expect(response.statusCode).toBe(404);
      expect(readRequestId(response.headers)).toBe('trace-error');
      expect(response.json<ErrorResponse>().requestId).toBe('trace-error');
    } finally {
      await app.close();
    }
  });
});
