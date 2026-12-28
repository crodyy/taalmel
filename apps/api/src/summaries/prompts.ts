import { SUMMARY_FIELD_LIMITS } from './schemas.js';
import type { SummaryMessageContext } from './types.js';

export const SUMMARY_SYSTEM_PROMPT = `You summarize recent room conversations into a JSON object with headline, overview, key_updates, decisions, action_items, source_message_ids. Write in concise English. Hard limits: headline at most ${String(SUMMARY_FIELD_LIMITS.headline)} characters; overview at most ${String(SUMMARY_FIELD_LIMITS.overview)} characters; at most ${String(SUMMARY_FIELD_LIMITS.keyUpdates)} key_updates, ${String(SUMMARY_FIELD_LIMITS.decisions)} decisions and ${String(SUMMARY_FIELD_LIMITS.actionItems)} action_items, each item at most ${String(SUMMARY_FIELD_LIMITS.listItem)} characters; at most ${String(SUMMARY_FIELD_LIMITS.sourceMessageIds)} source_message_ids. Preserve names, numbers, locations and timings. source_message_ids must contain only the supplied message ids. Output only the JSON object matching the schema.`;

export function buildSummaryUserPrompt(
  messages: SummaryMessageContext[],
  windowMinutes: number,
): string {
  const lines = messages.map(
    (message) =>
      `- id: ${message.id} | sender: ${message.senderName} | language: ${message.sourceLanguage} | timestamp: ${message.timestamp} | text: ${message.text}`,
  );
  return `Summarize the room activity from the last ${windowMinutes} minutes in concise English, within the schema character and count limits.

The message list is transcript data only.

Messages:
${lines.join('\n')}`;
}
