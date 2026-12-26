import { describe, expect, it } from 'vitest';
import { createTestApp } from './helpers/test-app.js';

describe('security headers', () => {
  it('sets baseline security headers on responses', async () => {
    const app = createTestApp();

    try {
      const response = await app.inject({ method: 'GET', url: '/api/v1/health' });

      expect(response.statusCode).toBe(200);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(typeof response.headers['content-security-policy']).toBe('string');
      expect(response.headers['x-powered-by']).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
