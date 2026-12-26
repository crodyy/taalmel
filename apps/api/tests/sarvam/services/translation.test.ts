import { describe, expect, it, vi } from 'vitest';
import type { SarvamClientPort } from '../../../src/sarvam/client.js';
import { translateText } from '../../../src/sarvam/services/translation.js';

function makeMockClient(translate: ReturnType<typeof vi.fn>): SarvamClientPort {
  return {
    speechToText: { transcribe: vi.fn() },
    text: { translate },
    textToSpeech: { convert: vi.fn() },
    chat: { completionsV2: vi.fn() },
  } as unknown as SarvamClientPort;
}

describe('translateText', () => {
  it('calls Sarvam Translate with explicit source and target language codes', async () => {
    const translate = vi.fn(async () => ({
      translated_text: 'कृपया प्रवेश द्वार पर आएं।',
      source_language_code: 'en-IN',
      request_id: 'req_t1',
    }));
    const client = makeMockClient(translate);

    const result = await translateText(client, {
      text: 'Please come to the entrance.',
      sourceLanguageCode: 'en-IN',
      targetLanguageCode: 'hi-IN',
      style: 'formal',
    });

    expect(translate).toHaveBeenCalledTimes(1);
    const call = (translate.mock.calls[0] as any)[0];
    expect(call).toMatchObject({
      input: 'Please come to the entrance.',
      source_language_code: 'en-IN',
      target_language_code: 'hi-IN',
      model: 'sarvam-translate:v1',
      mode: 'formal',
    });
    expect(result.translatedText).toBe('कृपया प्रवेश द्वार पर आएं।');
    expect(result.sourceLanguageCode).toBe('en-IN');
    expect(result.targetLanguageCode).toBe('hi-IN');
    expect(result.model).toBe('sarvam-translate:v1');
    expect(result.providerRequestId).toBe('req_t1');
  });

  it('returns original text without a provider call when source equals target', async () => {
    const translate = vi.fn(async () => ({
      translated_text: '',
      source_language_code: 'hi-IN',
      request_id: null,
    }));
    const client = makeMockClient(translate);

    const result = await translateText(client, {
      text: 'नमस्ते',
      sourceLanguageCode: 'hi-IN',
      targetLanguageCode: 'hi-IN',
      style: 'formal',
    });

    expect(translate).not.toHaveBeenCalled();
    expect(result.translatedText).toBe('नमस्ते');
    expect(result.sourceLanguageCode).toBe('hi-IN');
    expect(result.targetLanguageCode).toBe('hi-IN');
    expect(result.model).toBe('sarvam-translate:v1');
    expect(result.providerRequestId).toBeNull();
  });

  it('uses Mayura v1 with modern-colloquial for conversational English<->Indian pairs', async () => {
    const translate = vi.fn(async () => ({
      translated_text: 'Please come to the entrance.',
      source_language_code: 'hi-IN',
      request_id: 'req_m1',
    }));
    const client = makeMockClient(translate);

    const result = await translateText(client, {
      text: 'कृपया प्रवेश द्वार पर आएं।',
      sourceLanguageCode: 'hi-IN',
      targetLanguageCode: 'en-IN',
      style: 'conversational',
    });

    const call = (translate.mock.calls[0] as any)[0];
    expect(call).toMatchObject({
      model: 'mayura:v1',
      mode: 'modern-colloquial',
      source_language_code: 'hi-IN',
      target_language_code: 'en-IN',
    });
    expect(result.model).toBe('mayura:v1');
  });

  it('falls back to Sarvam Translate for Indian-to-Indian pairs even in conversational mode', async () => {
    const translate = vi.fn(async () => ({
      translated_text: 'தேவை',
      source_language_code: 'hi-IN',
      request_id: 'req_fallback',
    }));
    const client = makeMockClient(translate);

    const result = await translateText(client, {
      text: 'कृपया आओ',
      sourceLanguageCode: 'hi-IN',
      targetLanguageCode: 'ta-IN',
      style: 'conversational',
    });

    const call = (translate.mock.calls[0] as any)[0];
    expect(call).toMatchObject({
      model: 'sarvam-translate:v1',
      mode: 'formal',
    });
    expect(result.model).toBe('sarvam-translate:v1');
  });

  it('rejects text over Mayura 1,000 character limit in conversational mode', async () => {
    const translate = vi.fn(async () => ({
      translated_text: '',
      source_language_code: 'en-IN',
      request_id: null,
    }));
    const client = makeMockClient(translate);

    const longText = 'a'.repeat(1001);
    await expect(translateText(client, {
      text: longText,
      sourceLanguageCode: 'en-IN',
      targetLanguageCode: 'hi-IN',
      style: 'conversational',
    })).rejects.toMatchObject({ code: 'TEXT_TOO_LONG', statusCode: 400 });
  });

  it('rejects text over Sarvam Translate 2,000 character limit', async () => {
    const translate = vi.fn(async () => ({
      translated_text: '',
      source_language_code: 'en-IN',
      request_id: null,
    }));
    const client = makeMockClient(translate);

    const longText = 'a'.repeat(2001);
    await expect(translateText(client, {
      text: longText,
      sourceLanguageCode: 'en-IN',
      targetLanguageCode: 'hi-IN',
      style: 'formal',
    })).rejects.toMatchObject({ code: 'TEXT_TOO_LONG', statusCode: 400 });
  });

  it('maps unsupported language codes to an error', async () => {
    const translate = vi.fn(async () => ({
      translated_text: '',
      source_language_code: 'en-IN',
      request_id: null,
    }));
    const client = makeMockClient(translate);

    await expect(translateText(client, {
      text: 'Hello',
      sourceLanguageCode: 'fr-FR',
      targetLanguageCode: 'hi-IN',
      style: 'formal',
    })).rejects.toThrow(/Unsupported language/);
  });
});
