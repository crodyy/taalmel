import { z } from 'zod';
import { AppError } from '../errors/app-error.js';
import type { StructuredSummary } from './types.js';

export const SUMMARY_FIELD_LIMITS = {
  headline: 160,
  overview: 500,
  listItem: 240,
  sourceMessageId: 128,
  keyUpdates: 6,
  decisions: 4,
  actionItems: 6,
  sourceMessageIds: 50,
} as const;

// Strict JSON schema for structured outputs. All properties required,
// additionalProperties: false, concrete array item shapes. String limits
// mirror the validator below exactly so a schema-valid response cannot be
// rejected after generation.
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
      headline: { type: 'string', maxLength: SUMMARY_FIELD_LIMITS.headline },
      overview: { type: 'string', maxLength: SUMMARY_FIELD_LIMITS.overview },
      key_updates: {
        type: 'array',
        items: { type: 'string', maxLength: SUMMARY_FIELD_LIMITS.listItem },
        maxItems: SUMMARY_FIELD_LIMITS.keyUpdates,
      },
      decisions: {
        type: 'array',
        items: { type: 'string', maxLength: SUMMARY_FIELD_LIMITS.listItem },
        maxItems: SUMMARY_FIELD_LIMITS.decisions,
      },
      action_items: {
        type: 'array',
        items: { type: 'string', maxLength: SUMMARY_FIELD_LIMITS.listItem },
        maxItems: SUMMARY_FIELD_LIMITS.actionItems,
      },
      source_message_ids: {
        type: 'array',
        items: { type: 'string', maxLength: SUMMARY_FIELD_LIMITS.sourceMessageId },
        maxItems: SUMMARY_FIELD_LIMITS.sourceMessageIds,
      },
    },
  },
  strict: true,
} as const;

const summaryListItemSchema = z.string().trim().min(1).max(SUMMARY_FIELD_LIMITS.listItem);

const structuredSummarySchema = z
  .object({
    headline: z.string().trim().min(1).max(SUMMARY_FIELD_LIMITS.headline),
    overview: z.string().trim().min(1).max(SUMMARY_FIELD_LIMITS.overview),
    key_updates: z.array(summaryListItemSchema).max(SUMMARY_FIELD_LIMITS.keyUpdates),
    decisions: z.array(summaryListItemSchema).max(SUMMARY_FIELD_LIMITS.decisions),
    action_items: z.array(summaryListItemSchema).max(SUMMARY_FIELD_LIMITS.actionItems),
    source_message_ids: z
      .array(z.string().trim().min(1).max(SUMMARY_FIELD_LIMITS.sourceMessageId))
      .max(SUMMARY_FIELD_LIMITS.sourceMessageIds),
  })
  .strict();

/** Validation failure carrying only the failing field and rule — never content. */
export class SummaryValidationError extends AppError {
  readonly field: string;
  readonly rule: string;

  constructor(statusCode: number, code: string, message: string, field: string, rule: string) {
    super(statusCode, code, message);
    this.name = 'SummaryValidationError';
    this.field = field;
    this.rule = rule;
  }
}

function firstIssueFieldRule(error: z.ZodError): { field: string; rule: string } {
  const issue = error.issues[0];
  if (issue === undefined) {
    return { field: '(root)', rule: 'unknown' };
  }
  const field = issue.path.length > 0 ? issue.path.join('.') : '(root)';
  if (issue.code === 'too_big') {
    return { field, rule: `too_big:max=${String(issue.maximum)}` };
  }
  if (issue.code === 'invalid_type') {
    return { field, rule: `invalid_type:expected=${issue.expected}` };
  }
  return { field, rule: issue.code };
}

export function parseStructuredSummary(
  rawContent: string,
  usedStructuredOutput: boolean,
  validMessageIds: ReadonlySet<string>,
): StructuredSummary {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawContent);
  } catch {
    throw new SummaryValidationError(
      502,
      'SUMMARY_INVALID_JSON',
      usedStructuredOutput
        ? 'Sarvam 105B structured output was not valid JSON'
        : 'Sarvam 105B JSON fallback output was not valid JSON',
      '(root)',
      'invalid_json',
    );
  }

  const result = structuredSummarySchema.safeParse(parsed);

  if (!result.success) {
    const { field, rule } = firstIssueFieldRule(result.error);
    throw new SummaryValidationError(
      502,
      'SUMMARY_INVALID_SCHEMA',
      usedStructuredOutput
        ? 'Sarvam 105B structured output did not match the room summary schema'
        : 'Sarvam 105B JSON fallback output did not match the room summary schema',
      field,
      rule,
    );
  }

  const sourceMessageIds = [...new Set(result.data.source_message_ids)];

  for (const id of sourceMessageIds) {
    if (!validMessageIds.has(id)) {
      throw new SummaryValidationError(
        502,
        'SUMMARY_INVALID_SOURCE_IDS',
        `Summary referenced unknown source message id: ${id}`,
        'source_message_ids',
        'unknown_source_id',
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
