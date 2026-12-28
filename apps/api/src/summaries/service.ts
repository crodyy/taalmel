import { createHash } from 'node:crypto';
import { AppError } from '../errors/app-error.js';
import type { SarvamClientPort } from '../sarvam/client.js';
import { SARVAM_LIMITS, SARVAM_MODELS } from '../sarvam/config.js';
import { mapProviderError, sarvamNotConfigured } from '../sarvam/errors.js';
import { translateText } from '../sarvam/services/translation.js';
import type { Language, MessageView, StoredMember, TaskView } from '../rooms/types.js';
import { SUMMARY_JSON_SCHEMA, SummaryValidationError, parseStructuredSummary } from './schemas.js';
import { SUMMARY_SYSTEM_PROMPT, buildSummaryUserPrompt } from './prompts.js';
import type {
  GenerateSummaryResult,
  StructuredSummary,
  SummaryInvalidInfo,
  SummaryMessageContext,
} from './types.js';

export const SUMMARY_WINDOW_MINUTES = 30;
export const MAX_SOURCE_MESSAGES = 50;
export const MAX_MESSAGE_CHARS = 1200;

const SUMMARY_MAX_TOKENS = 900;

const EMPTY_ACTIVITY_TEMPLATES: Record<Language, (minutes: number) => string> = {
  hi: (m) => `पिछले ${String(m)} मिनट में इस चैनल पर कोई गतिविधि नहीं हुई।`,
  bn: (m) => `গত ${String(m)} মিনিটে এই চ্যানেলে কোনো কার্যকলাপ হয়নি।`,
  ta: (m) => `கடந்த ${String(m)} நிமிடங்களில் இந்த சேனலில் எந்த நடவடிக்கையும் இல்லை.`,
  te: (m) => `గత ${String(m)} నిమిషాల్లో ఈ ఛానెల్‌లో ఎలాంటి కార్యాచరణ లేదు.`,
  mr: (m) => `गेल्या ${String(m)} मिनिटांत या चॅनेलवर कोणतीही हालचाल झाली नाही.`,
  gu: (m) => `છેલ્લા ${String(m)} મિનિટમાં આ ચેનલ પર કોઈ પ્રવૃત્તિ થઈ નથી.`,
  kn: (m) => `ಕಳೆದ ${String(m)} ನಿಮಿಷಗಳಲ್ಲಿ ಈ ಚಾನೆಲ್‌ನಲ್ಲಿ ಯಾವುದೇ ಚಟುವಟಿಕೆ ನಡೆದಿಲ್ಲ.`,
  ml: (m) => `കഴിഞ്ഞ ${String(m)} മിനിറ്റിനുള്ളിൽ ഈ ചാനലിൽ പ്രവർത്തനമൊന്നും ഉണ്ടായിട്ടില്ല.`,
  pa: (m) => `ਪਿਛਲੇ ${String(m)} ਮਿੰਟਾਂ ਵਿੱਚ ਇਸ ਚੈਨਲ ’ਤੇ ਕੋਈ ਗਤੀਵਿਧੀ ਨਹੀਂ ਹੋਈ।`,
  or: (m) => `ଗତ ${String(m)} ମିନିଟ୍‌ରେ ଏହି ଚ୍ୟାନେଲ୍‌ରେ କୌଣସି କାର୍ଯ୍ୟକଳାପ ହୋଇନାହିଁ।`,
  en: (m) => `No activity in this channel in the last ${String(m)} minutes.`,
};

export function emptyActivityText(language: Language, windowMinutes: number): string {
  return EMPTY_ACTIVITY_TEMPLATES[language](windowMinutes);
}

/**
 * Select messages inside the real time window, dropping empty transcripts and
 * keeping only the most recent MAX_SOURCE_MESSAGES entries.
 */
export function selectRecentMessages(
  messages: MessageView[],
  nowMs: number,
  windowMinutes: number = SUMMARY_WINDOW_MINUTES,
): MessageView[] {
  const cutoff = nowMs - windowMinutes * 60 * 1000;
  return messages
    .filter((message) => message.createdAt >= cutoff && message.sourceText.trim().length > 0)
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
    .slice(-MAX_SOURCE_MESSAGES);
}

/**
 * Drafts are private to their creator, so they are never included in a shared
 * room summary cache. Cancelled tasks are not active tasks either.
 */
export function selectRelevantTasks(tasks: TaskView[]): TaskView[] {
  return tasks.filter((task) => task.status !== 'draft' && task.status !== 'cancelled');
}

export function buildSummaryFingerprint(input: {
  messages: MessageView[];
  tasks: TaskView[];
  members: Array<{ memberId: string; name: string }>;
  windowMinutes: number;
}): string {
  // Language-independent by design: one canonical English recap per input
  // batch is shared, and translations hang off the same fingerprint.
  const payload = {
    windowMinutes: input.windowMinutes,
    members: [...input.members]
      .map((member) => ({ memberId: member.memberId, name: member.name }))
      .sort((a, b) => a.memberId.localeCompare(b.memberId)),
    messages: input.messages.map((message) => ({
      id: message.id,
      senderId: message.senderId,
      sourceLanguage: message.sourceLanguage,
      sourceText: message.sourceText,
    })),
    tasks: [...input.tasks]
      .map((task) => ({
        id: task.id,
        status: task.status,
        action: task.action,
        location: task.location,
        headcount: task.headcount,
        responses: [...task.responses]
          .map((response) => ({
            memberId: response.memberId,
            accepted: response.accepted,
            done: response.done,
          }))
          .sort((a, b) => a.memberId.localeCompare(b.memberId)),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };

  return createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}

function memberName(memberId: string, nameById: ReadonlyMap<string, string>): string {
  return nameById.get(memberId) ?? 'Unknown member';
}

function resolvedNames(
  memberIds: string[],
  nameById: ReadonlyMap<string, string>,
): string[] {
  return [...new Set(memberIds)]
    .map((memberId) => memberName(memberId, nameById))
    .sort((a, b) => a.localeCompare(b));
}

function appendParticipantNames(
  line: string,
  acceptedNames: string[],
  completedNames: string[],
): string {
  let result = line;

  if (acceptedNames.length === 1) {
    result += ` ${acceptedNames[0]} has accepted.`;
  } else if (acceptedNames.length > 1) {
    result += ` Accepted: ${acceptedNames.join(', ')}.`;
  }

  if (completedNames.length === 1) {
    result += ` ${completedNames[0]} has completed.`;
  } else if (completedNames.length > 1) {
    result += ` Completed: ${completedNames.join(', ')}.`;
  }

  return result;
}

/**
 * Deterministic, factual task-status lines derived from persisted task state.
 * The LLM never decides acceptance, completion or remaining capacity.
 */
export function formatTaskStatusLines(
  tasks: TaskView[],
  nameById: ReadonlyMap<string, string>,
): string[] {
  return selectRelevantTasks(tasks).map((task) => {
    const action = task.action.trim() || 'Untitled task';
    const location = task.location.trim();
    const title = location.length > 0 ? `${action} at ${location}` : action;
    const accepted = task.responses.filter((response) => response.accepted);
    const completed = task.responses.filter((response) => response.done);
    const acceptedNames = resolvedNames(
      accepted.map((response) => response.memberId),
      nameById,
    );
    const completedNames = resolvedNames(
      completed.map((response) => response.memberId),
      nameById,
    );
    const acceptedCount = accepted.length;
    const positionLabel = task.headcount === 1 ? 'position' : 'positions';

    if (task.status === 'published') {
      const pending = Math.max(0, task.headcount - acceptedCount);
      const status =
        pending > 0
          ? `${String(acceptedCount)} of ${String(task.headcount)} ${positionLabel} accepted, ${String(pending)} pending.`
          : `${String(acceptedCount)} of ${String(task.headcount)} ${positionLabel} accepted (fully accepted).`;
      return appendParticipantNames(`${title} — ${status}`, acceptedNames, completedNames);
    }

    if (task.status === 'closed') {
      const completionNote =
        completedNames.length > 0
          ? `, ${String(completedNames.length)} completed`
          : '';
      const line = `${title} — closed (${String(acceptedCount)} of ${String(task.headcount)} ${positionLabel} accepted${completionNote}).`;
      return appendParticipantNames(line, acceptedNames, completedNames);
    }

    return `${title} — ${task.status}.`;
  });
}

function buildMessageContexts(
  messages: MessageView[],
  nameById: ReadonlyMap<string, string>,
): SummaryMessageContext[] {
  return messages.map((message) => {
    const trimmed = message.sourceText.trim();
    const text =
      trimmed.length > MAX_MESSAGE_CHARS
        ? `${trimmed.slice(0, MAX_MESSAGE_CHARS - 1)}…`
        : trimmed;

    return {
      id: message.id,
      senderId: message.senderId,
      senderName: memberName(message.senderId, nameById),
      sourceLanguage: message.sourceLanguage,
      text,
      timestamp: new Date(message.createdAt).toISOString(),
    };
  });
}

function appendListSection(
  parts: string[],
  heading: string,
  items: string[],
): void {
  if (items.length === 0) {
    return;
  }
  parts.push('', heading, ...items.map((item) => `- ${item}`));
}

export function assembleCanonicalSummary(
  structured: StructuredSummary,
  taskLines: string[],
  windowMinutes: number,
): string {
  const parts: string[] = [`Summary of the last ${String(windowMinutes)} minutes`];

  parts.push('', structured.headline, '', structured.overview);
  appendListSection(parts, 'Key updates:', structured.keyUpdates);
  appendListSection(parts, 'Decisions:', structured.decisions);
  appendListSection(parts, 'Action items:', structured.actionItems);
  appendListSection(parts, 'Current tasks:', taskLines);

  return parts.join('\n').trim();
}

function assembleTaskOnlySummary(taskLines: string[], windowMinutes: number): string {
  return [
    `Summary of the last ${String(windowMinutes)} minutes`,
    '',
    'No new messages in this window. Current task status:',
    ...taskLines.map((line) => `- ${line}`),
  ].join('\n');
}

function extractResponseContent(
  response: Awaited<ReturnType<SarvamClientPort['chat']['completionsV2']>>,
): string {
  const responseWithChoices = response as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = responseWithChoices.choices?.[0]?.message?.content;

  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new AppError(502, 'SUMMARY_EMPTY', 'Sarvam 105B returned an empty response');
  }

  return content;
}

type ChatRequest = Parameters<SarvamClientPort['chat']['completionsV2']>[0];

// The V2 request type in sarvamai@1.1.25 omits `null` from reasoning_effort,
// but the live V2 endpoint accepts `null` to turn reasoning off on sarvam-105b.
const reasoningOff = null as unknown as ChatRequest['reasoning_effort'];

const SUMMARY_VALIDATION_CODES = new Set([
  'SUMMARY_EMPTY',
  'SUMMARY_INVALID_JSON',
  'SUMMARY_INVALID_SCHEMA',
  'SUMMARY_INVALID_SOURCE_IDS',
]);

function isSummaryValidationError(error: unknown): boolean {
  return (
    error instanceof SummaryValidationError ||
    (error instanceof AppError && SUMMARY_VALIDATION_CODES.has(error.code))
  );
}

function invalidInfoOf(error: unknown, attempt: number): SummaryInvalidInfo {
  if (error instanceof SummaryValidationError) {
    return { code: error.code, field: error.field, rule: error.rule, attempt };
  }
  return {
    code: error instanceof AppError ? error.code : 'SUMMARY_INVALID_SCHEMA',
    field: '(root)',
    rule: 'empty_response',
    attempt,
  };
}

export async function generateStructuredSummary(
  client: SarvamClientPort,
  input: {
    messages: MessageView[];
    members: StoredMember[];
    windowMinutes: number;
    onInvalidSummary?: (info: SummaryInvalidInfo) => void;
  },
): Promise<StructuredSummary> {
  const nameById = new Map(input.members.map((member) => [member.memberId, member.name]));
  const contexts = buildMessageContexts(input.messages, nameById);
  const validMessageIds = new Set(contexts.map((message) => message.id));
  const systemPrompt = SUMMARY_SYSTEM_PROMPT;
  const userPrompt = buildSummaryUserPrompt(contexts, input.windowMinutes);

  const structuredRequest = {
    model: SARVAM_MODELS.summarization,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0,
    max_tokens: SUMMARY_MAX_TOKENS,
    reasoning_effort: reasoningOff,
    response_format: {
      type: 'json_schema',
      json_schema: SUMMARY_JSON_SCHEMA,
    },
  } as unknown as ChatRequest;

  const attemptStructured = async (): Promise<StructuredSummary> => {
    const response = await client.chat.completionsV2(structuredRequest);
    const rawContent = extractResponseContent(response);
    return parseStructuredSummary(rawContent, true, validMessageIds);
  };

  let lastValidationError: Error | null = null;
  try {
    return await attemptStructured();
  } catch (error) {
    if (isSummaryValidationError(error)) {
      // One retry on validation failure; invalid output is never returned
      // or cached — it either validates on retry/fallback or propagates.
      input.onInvalidSummary?.(invalidInfoOf(error, 1));
      try {
        return await attemptStructured();
      } catch (retryError) {
        if (isSummaryValidationError(retryError)) {
          input.onInvalidSummary?.(invalidInfoOf(retryError, 2));
          lastValidationError = retryError as Error;
        }
      }
    }
  }

  const fallbackRequest = {
    model: SARVAM_MODELS.summarization,
    messages: [
      { role: 'system', content: `${systemPrompt}\nReturn valid JSON only.` },
      { role: 'user', content: userPrompt },
    ],
    temperature: 0,
    max_tokens: SUMMARY_MAX_TOKENS,
    reasoning_effort: reasoningOff,
    response_format: { type: 'json_object' },
  } as unknown as ChatRequest;

  try {
    const response = await client.chat.completionsV2(fallbackRequest);
    const rawContent = extractResponseContent(response);
    return parseStructuredSummary(rawContent, false, validMessageIds);
  } catch (fallbackError) {
    if (isSummaryValidationError(fallbackError)) {
      input.onInvalidSummary?.(invalidInfoOf(fallbackError, 3));
      throw fallbackError;
    }
    if (fallbackError instanceof AppError) {
      throw fallbackError;
    }
    if (lastValidationError !== null) {
      throw lastValidationError;
    }
    throw mapProviderError(fallbackError);
  }
}

export async function localizeSummary(
  client: SarvamClientPort | null,
  canonicalText: string,
  language: Language,
): Promise<string> {
  if (language === 'en') {
    return canonicalText;
  }

  if (client === null) {
    throw sarvamNotConfigured();
  }

  if (canonicalText.length > SARVAM_LIMITS.translateMaxCharacters) {
    throw new AppError(
      502,
      'SUMMARY_TOO_LONG',
      `The generated summary exceeds the ${String(SARVAM_LIMITS.translateMaxCharacters)}-character translation limit`,
    );
  }

  const translated = await translateText(client, {
    text: canonicalText,
    sourceLanguageCode: 'en',
    targetLanguageCode: language,
    style: 'formal',
  });

  return translated.translatedText.trim();
}

export function assertSpeechLength(text: string): void {
  if (text.length > SARVAM_LIMITS.synthesisMaxCharacters) {
    throw new AppError(
      502,
      'SUMMARY_TOO_LONG',
      `The generated summary exceeds the ${String(SARVAM_LIMITS.synthesisMaxCharacters)}-character speech limit`,
    );
  }
}

/**
 * Generate the localized catch-up summary text from already-selected source
 * messages and relevant tasks. No LLM request is made for empty rooms or
 * task-only summaries.
 */
export async function generateSummaryText(input: {
  client: SarvamClientPort | null;
  messages: MessageView[];
  tasks: TaskView[];
  members: StoredMember[];
  language: Language;
  windowMinutes: number;
  onInvalidSummary?: (info: SummaryInvalidInfo) => void;
}): Promise<GenerateSummaryResult> {
  const relevantTasks = selectRelevantTasks(input.tasks);
  const nameById = new Map(input.members.map((member) => [member.memberId, member.name]));
  const taskLines = formatTaskStatusLines(relevantTasks, nameById);

  if (input.messages.length === 0 && relevantTasks.length === 0) {
    return {
      text: emptyActivityText(input.language, input.windowMinutes),
      sourceMessageIds: [],
      sourceMessageCount: 0,
    };
  }

  if (input.messages.length === 0) {
    if (input.language !== 'en' && input.client === null) {
      throw sarvamNotConfigured();
    }
    const canonical = assembleTaskOnlySummary(taskLines, input.windowMinutes);
    const text = await localizeSummary(input.client, canonical, input.language);
    assertSpeechLength(text);
    return {
      text,
      sourceMessageIds: [],
      sourceMessageCount: 0,
    };
  }

  if (input.client === null) {
    throw sarvamNotConfigured();
  }

  const structured = await generateStructuredSummary(input.client, {
    messages: input.messages,
    members: input.members,
    windowMinutes: input.windowMinutes,
    ...(input.onInvalidSummary !== undefined
      ? { onInvalidSummary: input.onInvalidSummary }
      : {}),
  });
  const canonical = assembleCanonicalSummary(
    structured,
    taskLines,
    input.windowMinutes,
  );
  const text = await localizeSummary(input.client, canonical, input.language);
  assertSpeechLength(text);

  return {
    text,
    sourceMessageIds: structured.sourceMessageIds,
    sourceMessageCount: structured.sourceMessageIds.length,
  };
}
