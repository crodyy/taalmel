import type { FastifyPluginCallback } from 'fastify';
import { SERVICE_NAME } from '../config/constants.js';

export interface HealthResponse {
  status: 'ok';
  service: typeof SERVICE_NAME;
  timestamp: string;
}

const healthResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['status', 'service', 'timestamp'],
  properties: {
    status: { type: 'string', enum: ['ok'] },
    service: { type: 'string', enum: [SERVICE_NAME] },
    timestamp: { type: 'string', format: 'date-time' },
  },
};

export const healthRoutes: FastifyPluginCallback = (app, _options, done) => {
  app.get(
    '/health',
    {
      schema: {
        response: {
          200: healthResponseSchema,
        },
      },
    },
    (): HealthResponse => ({
      status: 'ok',
      service: SERVICE_NAME,
      timestamp: new Date().toISOString(),
    }),
  );
  done();
};
