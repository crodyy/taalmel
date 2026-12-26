import type { FastifyError, FastifyInstance } from 'fastify';
import { AppError } from '../errors/app-error.js';

export interface ErrorResponse {
  status: 'error';
  code: string;
  message: string;
  requestId: string;
}

function errorResponse(code: string, message: string, requestId: string): ErrorResponse {
  return { status: 'error', code, message, requestId };
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    reply.status(404).send(errorResponse('NOT_FOUND', 'Route not found', request.id));
  });

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error instanceof AppError) {
      if (error.statusCode >= 500) {
        request.log.error({ err: error }, 'Request failed with application error');
      }

      reply.status(error.statusCode).send(errorResponse(error.code, error.message, request.id));
      return;
    }

    if (error.validation) {
      reply
        .status(400)
        .send(errorResponse('VALIDATION_ERROR', 'Request validation failed', request.id));
      return;
    }

    const statusCode = error.statusCode ?? 500;

    if (statusCode >= 400 && statusCode < 500) {
      reply
        .status(statusCode)
        .send(errorResponse(error.code ?? 'REQUEST_ERROR', error.message, request.id));
      return;
    }

    request.log.error({ err: error }, 'Unhandled request error');
    reply
      .status(500)
      .send(errorResponse('INTERNAL_SERVER_ERROR', 'An unexpected error occurred', request.id));
  });
}
