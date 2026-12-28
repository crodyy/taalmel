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

export const createGuestSessionBodySchema = z
  .object({
    name: memberNameSchema,
    role: roleSchema,
  })
  .strict();

export const guestJoinBodySchema = z
  .object({
    language: languageSchema,
  })
  .strict();

export const updateMemberBodySchema = z
  .object({
    name: memberNameSchema.optional(),
    language: languageSchema.optional(),
    // Accepted for compatibility but ignored: role is assigned server-side.
    role: roleSchema.optional(),
    voicePreset: z.enum(['male', 'female']).nullable().optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.name !== undefined ||
      body.language !== undefined ||
      body.role !== undefined ||
      body.voicePreset !== undefined,
    { message: 'at least one field is required' },
  );

export const summaryBodySchema = z
  .object({
    // Legacy field: accepted and ignored (profile language always wins).
    language: languageSchema.optional(),
    recapLanguage: z.enum(['en', 'self']).optional(),
  })
  .strict();

/** Multipart (or JSON) fields for sending a message. */
export const sendMessageFieldsSchema = z
  .object({
    clientId: memberIdSchema,
    text: z.string().trim().min(1).max(4000).optional(),
    durationSeconds: z.coerce.number().int().min(0).max(900).optional(),
    turnToken: z.coerce.number().int().min(1).optional(),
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

export const createTaskBodySchema = z
  .object({
    sourceMessageId: z.string().uuid().optional(),
    action: z.string().trim().min(1).max(120),
    location: z.string().trim().max(120).optional(),
    headcount: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict();

export const updateTaskBodySchema = z
  .object({
    action: z.string().trim().min(1).max(120).optional(),
    location: z.string().trim().max(120).optional(),
    headcount: z.coerce.number().int().min(1).max(50).optional(),
    status: z.enum(['draft', 'published', 'closed', 'cancelled']),
  })
  .strict()
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: 'at least one field is required',
  });

export const respondBodySchema = z
  .object({ action: z.enum(['accept', 'undo', 'done']) })
  .strict();

export const taskParamsSchema = z.object({
  code: roomCodeSchema,
  taskId: z.string().uuid(),
});

export const summaryParamsSchema = z.object({
  code: roomCodeSchema,
  summaryId: z.string().uuid(),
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
