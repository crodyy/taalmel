import { describe, expect, it } from 'vitest';
import type { HealthResponse } from '../src/routes/health.js';
import { createTestApp } from './helpers/test-app.js';

describe('application initialization', () => {
  it('initializes routes and closes cleanly', async () => {
    const app = createTestApp();

    await app.ready();

    expect(app.hasRoute({ method: 'GET', url: '/api/v1/health' })).toBe(true);

    await expect(app.close()).resolves.toBeUndefined();
  });
});

describe('GET /api/v1/health', () => {
  it('returns the expected health payload without checking external systems', async () => {
    const app = createTestApp();

    try {
      const before = Date.now();
      const response = await app.inject({ method: 'GET', url: '/api/v1/health' });
      const after = Date.now();

      expect(response.statusCode).toBe(200);

      const contentType = response.headers['content-type'];
      expect(typeof contentType).toBe('string');
      expect(String(contentType)).toContain('application/json');

      const body = response.json<HealthResponse>();
      expect(Object.keys(body).sort()).toEqual(['service', 'status', 'timestamp']);
      expect(body.status).toBe('ok');
      expect(body.service).toBe('taalmel-api');

      const timestamp = Date.parse(body.timestamp);
      expect(Number.isNaN(timestamp)).toBe(false);
      expect(new Date(timestamp).toISOString()).toBe(body.timestamp);
      expect(timestamp).toBeGreaterThanOrEqual(before);
      expect(timestamp).toBeLessThanOrEqual(after);
    } finally {
      await app.close();
    }
  });
});
