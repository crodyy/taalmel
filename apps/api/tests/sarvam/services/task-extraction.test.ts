import { describe, expect, it, vi } from 'vitest';
import type { SarvamClientPort } from '../../../src/sarvam/client.js';
import { extractTaskDraft } from '../../../src/sarvam/services/task-extraction.js';

function makeMockClient(completionsV2: ReturnType<typeof vi.fn>): SarvamClientPort {
  return {
    speechToText: { transcribe: vi.fn() },
    text: { translate: vi.fn() },
    textToSpeech: { convert: vi.fn() },
    chat: { completionsV2 },
  } as unknown as SarvamClientPort;
}

function structuredResponse(content: string) {
  return {
    id: 'chat_123',
    choices: [{ message: { role: 'assistant' as const, content }, finish_reason: 'stop' }],
    created: 1234567890,
    model: 'sarvam-105b',
    object: 'chat.completion',
  };
}

describe('extractTaskDraft', () => {
  it('calls Sarvam 105B with structured output and parses the result', async () => {
    const completionsV2 = vi.fn(async () =>
      structuredResponse(JSON.stringify({
        is_actionable: true,
        action: 'Send volunteers to the entrance',
        location: 'Entrance',
        headcount: 2,
        time: null,
      })));
    const client = makeMockClient(completionsV2);

    const result = await extractTaskDraft(client, {
      transcript: 'Please send two volunteers to the entrance.',
      sourceLanguageCode: 'en-IN',
    });

    expect(completionsV2).toHaveBeenCalledTimes(1);
    const call = (completionsV2.mock.calls[0] as any)[0];
    expect(call).toMatchObject({
      model: 'sarvam-105b',
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'task_draft',
          strict: true,
        },
      },
    });

    expect(result.isActionable).toBe(true);
    expect(result.action).toBe('Send volunteers to the entrance');
    expect(result.location).toBe('Entrance');
    expect(result.headcount).toBe(2);
    expect(result.time).toBeNull();
  });

  it('handles negated instructions as non-actionable', async () => {
    const completionsV2 = vi.fn(async () =>
      structuredResponse(JSON.stringify({
        is_actionable: false,
        action: null,
        location: null,
        headcount: null,
        time: null,
      })));
    const client = makeMockClient(completionsV2);

    const result = await extractTaskDraft(client, {
      transcript: 'Do not send anyone to the gate.',
      sourceLanguageCode: 'en-IN',
    });

    expect(result.isActionable).toBe(false);
    expect(result.action).toBeNull();
    expect(result.location).toBeNull();
  });

  it('handles casual conversation as non-actionable', async () => {
    const completionsV2 = vi.fn(async () =>
      structuredResponse(JSON.stringify({
        is_actionable: false,
        action: null,
        location: null,
        headcount: null,
        time: null,
      })));
    const client = makeMockClient(completionsV2);

    const result = await extractTaskDraft(client, {
      transcript: 'Good morning, how is everyone doing today?',
      sourceLanguageCode: 'en-IN',
    });

    expect(result.isActionable).toBe(false);
  });

  it('preserves null for missing optional fields', async () => {
    const completionsV2 = vi.fn(async () =>
      structuredResponse(JSON.stringify({
        is_actionable: true,
        action: 'Send volunteers',
        location: null,
        headcount: null,
        time: null,
      })));
    const client = makeMockClient(completionsV2);

    const result = await extractTaskDraft(client, {
      transcript: 'Send volunteers now.',
      sourceLanguageCode: 'en-IN',
    });

    expect(result.isActionable).toBe(true);
    expect(result.action).toBe('Send volunteers');
    expect(result.location).toBeNull();
    expect(result.headcount).toBeNull();
    expect(result.time).toBeNull();
  });

  it('rejects malformed JSON from the model', async () => {
    const completionsV2 = vi.fn(async () => structuredResponse('not valid json {{'));
    const client = makeMockClient(completionsV2);

    await expect(extractTaskDraft(client, {
      transcript: 'Hello',
      sourceLanguageCode: 'en-IN',
    })).rejects.toMatchObject({ code: 'TASK_EXTRACTION_INVALID_JSON', statusCode: 502 });
  });

  it('rejects output missing required fields', async () => {
    const completionsV2 = vi.fn(async () =>
      structuredResponse(JSON.stringify({ is_actionable: true })));
    const client = makeMockClient(completionsV2);

    await expect(extractTaskDraft(client, {
      transcript: 'Hello',
      sourceLanguageCode: 'en-IN',
    })).rejects.toMatchObject({ code: 'TASK_EXTRACTION_INVALID_SCHEMA', statusCode: 502 });
  });

  it('rejects empty response from the model', async () => {
    const completionsV2 = vi.fn(async () => ({
      id: 'chat_123',
      choices: [{ message: { role: 'assistant' as const, content: '' }, finish_reason: 'stop' }],
      created: 1234567890,
      model: 'sarvam-105b',
      object: 'chat.completion',
    }));
    const client = makeMockClient(completionsV2);

    await expect(extractTaskDraft(client, {
      transcript: 'Hello',
      sourceLanguageCode: 'en-IN',
    })).rejects.toMatchObject({ code: 'TASK_EXTRACTION_EMPTY', statusCode: 502 });
  });

  it('falls back to json_object mode when structured output fails', async () => {
    const completionsV2 = vi.fn(async (request: any) => {
      if (request.response_format?.type === 'json_schema') {
        throw Object.assign(new Error('structured output unavailable'), { statusCode: 400, code: 'unsupported' });
      }
      return structuredResponse(JSON.stringify({
        is_actionable: true,
        action: 'Review the plan',
        location: null,
        headcount: null,
        time: null,
      }));
    });
    const client = makeMockClient(completionsV2);

    const result = await extractTaskDraft(client, {
      transcript: 'Please review the plan.',
      sourceLanguageCode: 'en-IN',
    });

    expect(completionsV2).toHaveBeenCalledTimes(2);
    const firstCall = completionsV2.mock.calls[0]?.[0];
    expect(firstCall).toMatchObject({ response_format: { type: 'json_schema', json_schema: expect.anything() } });
    const secondCall = (completionsV2.mock.calls[1] as any)[0];
    expect(secondCall).toMatchObject({ response_format: { type: 'json_object' } });
    expect(result.isActionable).toBe(true);
    expect(result.action).toBe('Review the plan');
  });

  it('strips additional properties with strict structured output', async () => {
    const completionsV2 = vi.fn(async () =>
      structuredResponse(JSON.stringify({
        is_actionable: true,
        action: 'Do something',
        location: null,
        headcount: null,
        time: null,
        extra_field: 'should be stripped by strict mode',
      })));
    const client = makeMockClient(completionsV2);

    const result = await extractTaskDraft(client, {
      transcript: 'Hello',
      sourceLanguageCode: 'en-IN',
    });

    expect(result.isActionable).toBe(true);
    expect(result.action).toBe('Do something');
    expect(result).not.toHaveProperty('extra_field');
  });
});
