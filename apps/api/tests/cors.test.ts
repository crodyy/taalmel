import { describe, expect, it } from 'vitest';
import { createTestApp } from './helpers/test-app.js';

describe('CORS configuration', () => {
  it('allows each configured origin and exposes the request ID header', async () => {
    const app = createTestApp({
      WEB_ORIGINS: 'https://app.example.com, https://admin.example.com',
    });

    try {
      for (const origin of ['https://app.example.com', 'https://admin.example.com']) {
        const response = await app.inject({
          method: 'GET',
          url: '/api/v1/health',
          headers: { origin },
        });

        expect(response.statusCode).toBe(200);
        expect(response.headers['access-control-allow-origin']).toBe(origin);

        const exposedHeaders = response.headers['access-control-expose-headers'];
        expect(typeof exposedHeaders).toBe('string');
        expect(String(exposedHeaders).toLowerCase()).toContain('x-request-id');
      }
    } finally {
      await app.close();
    }
  });

  it('does not allow origins outside the configured list', async () => {
    const app = createTestApp({ WEB_ORIGINS: 'https://app.example.com' });

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { origin: 'https://evil.example.com' },
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it('answers preflight requests for configured origins', async () => {
    const app = createTestApp({ WEB_ORIGINS: 'https://app.example.com' });

    try {
      const response = await app.inject({
        method: 'OPTIONS',
        url: '/api/v1/health',
        headers: {
          origin: 'https://app.example.com',
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'content-type,x-request-id',
        },
      });

      expect(response.statusCode).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe('https://app.example.com');

      const allowedMethods = response.headers['access-control-allow-methods'];
      expect(typeof allowedMethods).toBe('string');
      expect(String(allowedMethods)).toContain('GET');

      const allowedHeaders = response.headers['access-control-allow-headers'];
      expect(typeof allowedHeaders).toBe('string');
      expect(String(allowedHeaders).toLowerCase()).toContain('content-type');
      expect(String(allowedHeaders).toLowerCase()).toContain('x-request-id');
    } finally {
      await app.close();
    }
  });
});
