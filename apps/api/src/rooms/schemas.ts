import { z } from 'zod';
import { AppError } from '../errors/app-error.js';
import { LANGUAGE_VALUES, ROLE_VALUES } from './types.js';

export const roomCodeSchema = z
  .string()
  .trim()
  .min(1)
  .transform((code) => code.toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{6}$/, 'must be a six-character room code'));

const languageSchema = z.enum(LANGUAGE_VALUES);
const roleSchema = z.enum(ROLE_VALUES);
const memberNameSchema = z.string().trim().min(1).max(80);
const memberIdSchema = z.string().trim().min(1).max(128);

export const roomParamsSchema = z.object({
  code: roomCodeSchema,
});

export const memberParamsSchema = z.object({
  code: roomCodeSchema,
  memberId: memberIdSchema,
});

export const createRoomBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80),
  })
  .strict();

export const joinRoomBodySchema = z
  .object({
    id: memberIdSchema,
    name: memberNameSchema,
    language: languageSchema,
    role: roleSchema,
  })
  .strict();

export const updateMemberBodySchema = z
  .object({
    name: memberNameSchema.optional(),
    language: languageSchema.optional(),
    role: roleSchema.optional(),
  })
  .strict()
  .refine(
    (body) => body.name !== undefined || body.language !== undefined || body.role !== undefined,
    { message: 'at least one field is required' },
  );

/** Multipart (or JSON) fields for sending a message. */
export const sendMessageFieldsSchema = z
  .object({
    clientId: memberIdSchema,
    text: z.string().trim().min(1).max(4000).optional(),
    durationSeconds: z.coerce.number().int().min(0).max(900).optional(),
  })
  .strict();

export const messageParamsSchema = z.object({
  code: roomCodeSchema,
  messageId: z.string().uuid(),
});

export const renditionParamsSchema = z.object({
  code: roomCodeSchema,
  messageId: z.string().uuid(),
  language: languageSchema,
});

export const socketJoinPayloadSchema = z
  .object({
    code: roomCodeSchema,
  })
  .strict();

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);

  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed');
  }

  return result.data;
}
