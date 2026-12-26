import { describe, expect, it, vi } from 'vitest';
import type { SarvamClientPort } from '../../../src/sarvam/client.js';
import { synthesizeSpeech } from '../../../src/sarvam/services/synthesis.js';

function makeMockClient(convert: ReturnType<typeof vi.fn>): SarvamClientPort {
  return {
    speechToText: { transcribe: vi.fn() },
    text: { translate: vi.fn() },
    textToSpeech: { convert },
    chat: { completionsV2: vi.fn() },
  } as unknown as SarvamClientPort;
}

describe('synthesizeSpeech', () => {
  it('calls Bulbul v4 Flash with explicit speaker and WAV output', async () => {
    const convert = vi.fn(async () => ({
      audios: ['UklGR', 'iAAB'],
      request_id: 'req_s1',
    }));
    const client = makeMockClient(convert);

    const result = await synthesizeSpeech(client, {
      text: 'कृपया प्रवेश द्वार पर आएं।',
      languageCode: 'hi-IN',
      speaker: 'simran_hi_customer',
    });

    expect(convert).toHaveBeenCalledTimes(1);
    const call = (convert.mock.calls[0] as any)[0];
    expect(call).toMatchObject({
      text: 'कृपया प्रवेश द्वार पर आएं।',
      language_code: 'hi-IN',
      speaker: 'simran_hi_customer',
      model: 'bulbul:v4-flash',
      output_audio_codec: 'wav',
    });
    expect(result.contentType).toBe('audio/wav');
    expect(result.providerRequestId).toBe('req_s1');
    expect(Buffer.isBuffer(result.audio)).toBe(true);
    expect(result.audio.length).toBeGreaterThan(0);
  });

  it('rejects missing speaker', async () => {
    const convert = vi.fn(async () => ({ audios: [], request_id: null }));
    const client = makeMockClient(convert);

    await expect(synthesizeSpeech(client, {
      text: 'Hello',
      languageCode: 'en-IN',
      speaker: '',
    })).rejects.toMatchObject({ code: 'MISSING_SPEAKER', statusCode: 400 });
  });

  it('rejects whitespace-only speaker', async () => {
    const convert = vi.fn(async () => ({ audios: [], request_id: null }));
    const client = makeMockClient(convert);

    await expect(synthesizeSpeech(client, {
      text: 'Hello',
      languageCode: 'en-IN',
      speaker: '   ',
    })).rejects.toMatchObject({ code: 'MISSING_SPEAKER', statusCode: 400 });
  });

  it('rejects empty audio from provider', async () => {
    const convert = vi.fn(async () => ({ audios: [], request_id: null }));
    const client = makeMockClient(convert);

    await expect(synthesizeSpeech(client, {
      text: 'Hello',
      languageCode: 'en-IN',
      speaker: 'simran_hi_customer',
    })).rejects.toMatchObject({ code: 'SYNTHESIS_EMPTY_AUDIO', statusCode: 502 });
  });

  it('rejects unsupported language codes', async () => {
    const convert = vi.fn(async () => ({ audios: [], request_id: null }));
    const client = makeMockClient(convert);

    await expect(synthesizeSpeech(client, {
      text: 'Hello',
      languageCode: 'fr-FR',
      speaker: 'simran_hi_customer',
    })).rejects.toThrow(/Unsupported language/);
  });
});
