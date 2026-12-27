import { vi } from 'vitest';
import type { SarvamClientPort } from '../../src/sarvam/client.js';

export function chatCompletion(content: string) {
  return {
    id: 'chat_test',
    choices: [
      {
        message: { role: 'assistant' as const, content },
        finish_reason: 'stop',
      },
    ],
    created: 1234567890,
    model: 'sarvam-105b',
    object: 'chat.completion',
  };
}

export const DEFAULT_SUMMARY_JSON = JSON.stringify({
  headline: 'Crew updates',
  overview: 'The crew shared updates for the upcoming event.',
  key_updates: ['Preparation is ongoing.'],
  decisions: [],
  action_items: [],
  source_message_ids: [],
});

export interface MockSarvamClient {
  client: SarvamClientPort;
  completionsV2: ReturnType<typeof vi.fn>;
  translate: ReturnType<typeof vi.fn>;
  convert: ReturnType<typeof vi.fn>;
  transcribe: ReturnType<typeof vi.fn>;
}

export function createMockSarvamClient(
  overrides: Partial<{
    completionsV2: ReturnType<typeof vi.fn>;
    translate: ReturnType<typeof vi.fn>;
    convert: ReturnType<typeof vi.fn>;
    transcribe: ReturnType<typeof vi.fn>;
  }> = {},
): MockSarvamClient {
  const completionsV2 =
    overrides.completionsV2 ??
    vi.fn(async () => chatCompletion(DEFAULT_SUMMARY_JSON));
  const translate =
    overrides.translate ??
    vi.fn(async (request: { input: string; source_language_code: string; target_language_code: string }) => ({
      translated_text: `[${request.target_language_code}] ${request.input}`,
      source_language_code: request.source_language_code,
      request_id: 'req_translate',
    }));
  const convert =
    overrides.convert ??
    vi.fn(async () => ({
      audios: [Buffer.from('RIFF-test-wav').toString('base64')],
      request_id: 'req_convert',
    }));
  const transcribe =
    overrides.transcribe ??
    vi.fn(async () => ({
      transcript: 'test',
      language_code: 'en-IN',
      language_probability: 0.99,
      request_id: 'req_transcribe',
    }));

  const client = {
    speechToText: { transcribe },
    text: { translate },
    textToSpeech: { convert },
    chat: { completionsV2 },
  } as unknown as SarvamClientPort;

  return { client, completionsV2, translate, convert, transcribe };
}
