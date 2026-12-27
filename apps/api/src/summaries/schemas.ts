import { z } from 'zod';
import { AppError } from '../errors/app-error.js';
import type { StructuredSummary } from './types.js';

// Strict JSON schema for structured outputs. All properties required,
// additionalProperties: false, concrete array item shapes.
export const SUMMARY_JSON_SCHEMA = {
  name: 'room_summary',
  description:
    'Summarize recent multilingual event-crew room messages into a concise catch-up for someone who just joined or returned.',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: [
      'headline',
      'overview',
      'key_updates',
      'decisions',
      'action_items',
      'source_message_ids',
    ],
    properties: {
      headline: { type: 'string' },
      overview: { type: 'string' },
      key_updates: { type: 'array', items: { type: 'string' }, maxItems: 6 },
      decisions: { type: 'array', items: { type: 'string' }, maxItems: 4 },
      action_items: { type: 'array', items: { type: 'string' }, maxItems: 6 },
      source_message_ids: { type: 'array', items: { type: 'string' }, maxItems: 50 },
    },
  },
  strict: true,
} as const;

const summaryListItemSchema = z.string().trim().min(1).max(240);

const structuredSummarySchema = z
  .object({
    headline: z.string().trim().min(1).max(160),
    overview: z.string().trim().min(1).max(500),
    key_updates: z.array(summaryListItemSchema).max(6),
    decisions: z.array(summaryListItemSchema).max(4),
    action_items: z.array(summaryListItemSchema).max(6),
    source_message_ids: z.array(z.string().trim().min(1).max(128)).max(50),
  })
  .strict();

export function parseStructuredSummary(
  rawContent: string,
  usedStructuredOutput: boolean,
  validMessageIds: ReadonlySet<string>,
): StructuredSummary {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawContent);
  } catch {
    throw new AppError(
      502,
      'SUMMARY_INVALID_JSON',
      usedStructuredOutput
        ? 'Sarvam 105B structured output was not valid JSON'
        : 'Sarvam 105B JSON fallback output was not valid JSON',
    );
  }

  const result = structuredSummarySchema.safeParse(parsed);

  if (!result.success) {
    throw new AppError(
      502,
      'SUMMARY_INVALID_SCHEMA',
      usedStructuredOutput
        ? 'Sarvam 105B structured output did not match the room summary schema'
        : 'Sarvam 105B JSON fallback output did not match the room summary schema',
    );
  }

  const sourceMessageIds = [...new Set(result.data.source_message_ids)];

  for (const id of sourceMessageIds) {
    if (!validMessageIds.has(id)) {
      throw new AppError(
        502,
        'SUMMARY_INVALID_SOURCE_IDS',
        `Summary referenced unknown source message id: ${id}`,
      );
    }
  }

  return {
    headline: result.data.headline,
    overview: result.data.overview,
    keyUpdates: result.data.key_updates,
    decisions: result.data.decisions,
    actionItems: result.data.action_items,
    sourceMessageIds,
  };
}
