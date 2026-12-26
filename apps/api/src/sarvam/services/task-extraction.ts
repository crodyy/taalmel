import { AppError } from '../../errors/app-error.js';
import { z } from 'zod';
import type { SarvamClientPort } from '../client.js';
import type { TaskDraft } from '../types.js';
import { SARVAM_MODELS } from '../config.js';
import { mapProviderError } from '../errors.js';
const TASK_EXTRACTION_MODEL = SARVAM_MODELS.taskExtraction;

// Strict JSON schema for structured outputs. All properties required,
// additionalProperties: false, nullable fields represented explicitly.
const TASK_DRAFT_JSON_SCHEMA = {
  name: 'task_draft',
  description:
    'Extract a structured task draft from a spoken transcript. Preserve the transcript language. Do not invent missing details.',
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['is_actionable', 'action', 'location', 'headcount', 'time'],
    properties: {
      is_actionable: { type: 'boolean' },
      action: { type: ['string', 'null'] },
      location: { type: ['string', 'null'] },
      headcount: { type: ['integer', 'null'] },
      time: { type: ['string', 'null'] },
    },
  },
  strict: true,
} as const;

// Zod validation of the model output (re-validated before returning).
const taskDraftZodSchema = z.object({
  is_actionable: z.boolean(),
  action: z.string().nullable(),
  location: z.string().nullable(),
  headcount: z.number().int().nonnegative().nullable(),
  time: z.string().nullable(),
});

type RawTaskDraft = z.infer<typeof taskDraftZodSchema>;

interface TaskExtractionInput {
  transcript: string;
  sourceLanguageCode: string;
}

/**
 * Extract a structured task draft from the original transcript using Sarvam
 * 105B via the V2 chat completions API.
 *
 * - Structured JSON output via `response_format` (`json_schema`, strict).
 * - If structured output is unavailable for this endpoint/model combination,
 *   fall back to `json_object` mode and strict Zod validation. Documented
 *   below; never silently claim schema-constrained output when not used.
 * - Reasoning traces are never exposed to users or logs.
 * - Returns a draft only: never publishes or persists tasks.
 */
export async function extractTaskDraft(
  clientPort: SarvamClientPort,
  input: TaskExtractionInput,
): Promise<TaskDraft> {
  const systemPrompt = `You extract structured task drafts from spoken transcripts in Indian languages and English.

Rules:
- Identify whether the transcript contains an actionable instruction.
- Extract action/description, location, headcount, and time only when explicitly stated.
- Do not invent missing locations, headcounts, or timings (use null).
- Casual conversation is not automatically a task.
- Negated, cancelled, or hypothetical instructions must NOT become actionable tasks.
- Preserve the transcript's language; do not translate.
- Output ONLY the JSON object matching the schema, with no reasoning, no markdown, no extra text.`;

  const userPrompt = `Source language: ${input.sourceLanguageCode}\nTranscript: "${input.transcript}"`;

  const structuredRequest: Parameters<SarvamClientPort['chat']['completionsV2']>[0] = {
    model: TASK_EXTRACTION_MODEL,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0,
    max_tokens: 512,
    response_format: {
      type: 'json_schema',
      json_schema: TASK_DRAFT_JSON_SCHEMA,
    },
  };

  let rawContent: string;
  let usedStructuredOutput = true;

  try {
    const response = await clientPort.chat.completionsV2(structuredRequest);
    rawContent = extractResponseContent(response);
  } catch {
    // Fallback: if structured output is unavailable for this endpoint/model,
    // retry with json_object mode and strict Zod validation. Document that
    // schema-constrained output was NOT used.
    const fallbackRequest: Parameters<SarvamClientPort['chat']['completionsV2']>[0] = {
      model: TASK_EXTRACTION_MODEL,
      messages: [
        { role: 'system', content: systemPrompt + '\nReturn valid JSON only.' },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0,
      max_tokens: 512,
      response_format: { type: 'json_object' },
    };

    usedStructuredOutput = false;

    try {
      const response = await clientPort.chat.completionsV2(fallbackRequest);
      rawContent = extractResponseContent(response);
    } catch (fallbackError) {
      // Re-throw our own controlled errors (e.g. empty response) without
      // re-mapping them as provider errors.
      if (fallbackError instanceof AppError) {
        throw fallbackError;
      }
      throw mapProviderError(fallbackError);
    }
  }

  const parsed = parseAndValidateTaskDraft(rawContent, usedStructuredOutput);

  return {
    isActionable: parsed.is_actionable,
    action: parsed.action,
    location: parsed.location,
    headcount: parsed.headcount,
    time: parsed.time,
    providerRequestId: null,
  };
}

function extractResponseContent(
  response: Awaited<ReturnType<SarvamClientPort['chat']['completionsV2']>>,
): string {
  const responseWithChoices = response as { choices?: Array<{ message?: { content?: string } }> };
  const choice = responseWithChoices.choices?.[0];
  const content = choice?.message?.content;

  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new AppError(502, 'TASK_EXTRACTION_EMPTY', 'Sarvam 105B returned an empty response');
  }

  return content;
}

function parseAndValidateTaskDraft(
  rawContent: string,
  usedStructuredOutput: boolean,
): RawTaskDraft {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawContent);
  } catch {
    throw new AppError(
      502,
      'TASK_EXTRACTION_INVALID_JSON',
      usedStructuredOutput
        ? 'Sarvam 105B structured output was not valid JSON'
        : 'Sarvam 105B JSON fallback output was not valid JSON',
    );
  }

  const result = taskDraftZodSchema.safeParse(parsed);

  if (!result.success) {
    throw new AppError(
      502,
      'TASK_EXTRACTION_INVALID_SCHEMA',
      usedStructuredOutput
        ? 'Sarvam 105B structured output did not match the task draft schema'
        : 'Sarvam 105B JSON fallback output did not match the task draft schema',
    );
  }

  return result.data;
}
