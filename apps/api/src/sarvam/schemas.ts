import { z } from 'zod';
import { AppError } from '../errors/app-error.js';
import { SARVAM_LIMITS } from './config.js';

export const roomParamsSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .transform((code) => code.toUpperCase())
    .pipe(z.string().regex(/^[A-Z0-9]{6}$/, 'must be a six-character room code')),
});

/** Transcribe: multipart audio field `file`. */
export const transcribeBodySchema = z
  .object({
    file: z.custom<File>((value) => value instanceof File, 'must be a File'),
    keyterms: z
      .string()
      .optional()
      .refine(
        (value) => {
          if (value === undefined) {
            return true;
          }
          try {
            const parsed: unknown = JSON.parse(value);
            return Array.isArray(parsed) && (parsed as string[]).every((item) => typeof item === 'string');
          } catch {
            return false;
          }
        },
        {
          message: 'keyterms must be a JSON-encoded array of strings',
        },
      ),
  })
  .strict();

/** Translate request body. */
export const translateBodySchema = z
  .object({
    text: z.string().trim().min(1).max(SARVAM_LIMITS.translateMaxCharacters),
    sourceLanguageCode: z.string().trim().min(1),
    targetLanguageCode: z.string().trim().min(1),
    style: z.enum(['formal', 'conversational']).default('formal'),
  })
  .strict();

/** Synthesize request body. */
export const synthesizeBodySchema = z
  .object({
    text: z.string().trim().min(1).max(SARVAM_LIMITS.synthesisMaxCharacters),
    languageCode: z.string().trim().min(1),
    speaker: z.string().trim().min(1),
  })
  .strict();

/** Task draft request body. */
export const taskDraftBodySchema = z
  .object({
    transcript: z.string().trim().min(1),
    sourceLanguageCode: z.string().trim().min(1),
  })
  .strict();

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);

  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed');
  }

  return result.data;
}

/** Validated task draft shape returned to the client. */
export const taskDraftResponseSchema = z.object({
  isActionable: z.boolean(),
  action: z.string().nullable(),
  location: z.string().nullable(),
  headcount: z.number().int().nonnegative().nullable(),
  time: z.string().nullable(),
});

export type TaskDraftResponse = z.infer<typeof taskDraftResponseSchema>;
