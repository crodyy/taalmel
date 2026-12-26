import { describe, expect, it } from 'vitest';
import { AppError } from '../src/errors/app-error.js';
import type { ErrorResponse } from '../src/middleware/error-handler.js';
import { createTestApp } from './helpers/test-app.js';

describe('centralized error handling', () => {
  it('returns a structured 404 for unknown routes', async () => {
    const app = createTestApp();

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/missing',
        headers: { 'x-request-id': 'trace-404' },
      });

      expect(response.statusCode).toBe(404);
      expect(response.json<ErrorResponse>()).toEqual({
        status: 'error',
        code: 'NOT_FOUND',
        message: 'Route not found',
        requestId: 'trace-404',
      });
    } finally {
      await app.close();
    }
  });

  it('returns a structured 500 without leaking internal error details', async () => {
    const app = createTestApp();
    app.get('/test/failure', () => {
      throw new Error('sensitive database password');
    });

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/test/failure',
        headers: { 'x-request-id': 'trace-500' },
      });

      expect(response.statusCode).toBe(500);
      expect(response.json<ErrorResponse>()).toEqual({
        status: 'error',
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred',
        requestId: 'trace-500',
      });
      expect(response.body).not.toContain('sensitive database password');
    } finally {
      await app.close();
    }
  });

  it('preserves status codes and messages from AppError', async () => {
    const app = createTestApp();
    app.get('/test/conflict', () => {
      throw new AppError(409, 'TASK_FULL', 'The task is already full');
    });

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/test/conflict',
        headers: { 'x-request-id': 'trace-409' },
      });

      expect(response.statusCode).toBe(409);
      expect(response.json<ErrorResponse>()).toEqual({
        status: 'error',
        code: 'TASK_FULL',
        message: 'The task is already full',
        requestId: 'trace-409',
      });
    } finally {
      await app.close();
    }
  });

  it('returns a structured validation error for invalid request input', async () => {
    const app = createTestApp();
    app.get(
      '/test/validated',
      {
        schema: {
          querystring: {
            type: 'object',
            required: ['name'],
            additionalProperties: false,
            properties: {
              name: { type: 'string' },
            },
          },
        },
      },
      () => ({ ok: true }),
    );

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/test/validated',
        headers: { 'x-request-id': 'trace-400' },
      });

      expect(response.statusCode).toBe(400);
      expect(response.json<ErrorResponse>()).toEqual({
        status: 'error',
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        requestId: 'trace-400',
      });
    } finally {
      await app.close();
    }
  });
});
