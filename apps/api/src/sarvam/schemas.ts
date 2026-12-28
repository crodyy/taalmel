import { z } from 'zod';
import { SARVAM_LIMITS } from './config.js';

// Shared with the rooms API — single definition, re-exported for existing importers.
export { parseInput, roomParamsSchema } from '../rooms/schemas.js';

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

/** Guest voice-preview request body (speaker derived server-side). */
export const voicePreviewBodySchema = z
  .object({
    language: z.enum(['hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa', 'or', 'en']),
    voicePreset: z.enum(['male', 'female']),
  })
  .strict();

/** Task draft request body. */
export const taskDraftBodySchema = z
  .object({
    transcript: z.string().trim().min(1),
    sourceLanguageCode: z.string().trim().min(1),
  })
  .strict();

/** Validated task draft shape returned to the client. */
export const taskDraftResponseSchema = z.object({
  isActionable: z.boolean(),
  action: z.string().nullable(),
  location: z.string().nullable(),
  headcount: z.number().int().nonnegative().nullable(),
  time: z.string().nullable(),
});

export type TaskDraftResponse = z.infer<typeof taskDraftResponseSchema>;
