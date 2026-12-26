import { describe, expect, it, vi } from 'vitest';
import type { SarvamClientPort } from '../../../src/sarvam/client.js';
import { transcribeAudio } from '../../../src/sarvam/services/transcription.js';

function makeMockClient(): SarvamClientPort {
  return {
    speechToText: { transcribe: vi.fn() },
    text: { translate: vi.fn() },
    textToSpeech: { convert: vi.fn() },
    chat: { completionsV2: vi.fn() },
  };
}

describe('transcribeAudio', () => {
  it('calls Saaras v4 with transcribe mode and no language_code (auto-detect)', async () => {
    let capturedRequest: unknown = null;
    const client = makeMockClient();
    (client.speechToText.transcribe as ReturnType<typeof vi.fn>).mockImplementation(async (_request: unknown) => {
      capturedRequest = _request;
      return { transcript: 'नमस्ते', language_code: 'hi-IN', language_probability: 0.97, request_id: 'req_123' };
    });

    const result = await transcribeAudio(client, {
      audio: Buffer.from('fake-audio-bytes'),
      filename: 'message.wav',
      contentType: 'audio/wav',
    });

    expect(client.speechToText.transcribe).toHaveBeenCalledTimes(1);
    expect(capturedRequest).toMatchObject({
      model: 'saaras:v4',
      mode: 'transcribe',
    });
    expect(capturedRequest).not.toHaveProperty('language_code');
    expect(result.transcript).toBe('नमस्ते');
    expect(result.languageCode).toBe('hi-IN');
    expect(result.languageProbability).toBe(0.97);
    expect(result.providerRequestId).toBe('req_123');
  });

  it('passes keyterms to the provider', async () => {
    let capturedRequest: unknown = null;
    const client = makeMockClient();
    (client.speechToText.transcribe as ReturnType<typeof vi.fn>).mockImplementation(async (_request: unknown) => {
      capturedRequest = _request;
      return { transcript: 'Hello', language_code: 'en-IN', language_probability: null, request_id: 'req_456' };
    });

    await transcribeAudio(client, {
      audio: Buffer.from('fake-audio-bytes'),
      filename: 'message.wav',
      contentType: 'audio/wav',
      keyterms: ['Sarvam', 'New Delhi'],
    });

    expect(capturedRequest).toMatchObject({ keyterms: ['Sarvam', 'New Delhi'] });
  });

  it('returns null language fields when not supplied by provider', async () => {
    const client = makeMockClient();
    (client.speechToText.transcribe as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      transcript: 'Hello world',
      language_code: null,
      language_probability: null,
      request_id: null,
    }));

    const result = await transcribeAudio(client, {
      audio: Buffer.from('fake-audio-bytes'),
      filename: 'message.wav',
      contentType: 'audio/wav',
    });

    expect(result.languageCode).toBeNull();
    expect(result.languageProbability).toBeNull();
    expect(result.providerRequestId).toBeNull();
  });

  it('rejects empty audio', async () => {
    const client = makeMockClient();
    (client.speechToText.transcribe as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      transcript: '',
      language_code: null,
      language_probability: null,
      request_id: null,
    }));

    await expect(transcribeAudio(client, {
      audio: Buffer.from(''),
      filename: 'empty.wav',
      contentType: 'audio/wav',
    })).rejects.toMatchObject({ code: 'INVALID_AUDIO', statusCode: 400 });
  });

  it('rejects unsupported file extensions', async () => {
    const client = makeMockClient();
    (client.speechToText.transcribe as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      transcript: '',
      language_code: null,
      language_probability: null,
      request_id: null,
    }));

    await expect(transcribeAudio(client, {
      audio: Buffer.from('fake'),
      filename: 'message.xyz',
      contentType: 'audio/wav',
    })).rejects.toMatchObject({ code: 'UNSUPPORTED_AUDIO_FORMAT', statusCode: 400 });
  });

  it('rejects unsupported content types', async () => {
    const client = makeMockClient();
    (client.speechToText.transcribe as ReturnType<typeof vi.fn>).mockImplementation(async () => ({
      transcript: '',
      language_code: null,
      language_probability: null,
      request_id: null,
    }));

    await expect(transcribeAudio(client, {
      audio: Buffer.from('fake'),
      filename: 'message.wav',
      contentType: 'text/plain',
    })).rejects.toMatchObject({ code: 'UNSUPPORTED_AUDIO_CONTENT_TYPE', statusCode: 400 });
  });

  it('maps provider errors to SarvamProviderError', async () => {
    const err: any = new Error('forbidden');
    err.statusCode = 403;
    err.code = 'forbidden';
    const client = makeMockClient();
    (client.speechToText.transcribe as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      throw err;
    });

    await expect(transcribeAudio(client, {
      audio: Buffer.from('fake-audio-bytes'),
      filename: 'message.wav',
      contentType: 'audio/wav',
    })).rejects.toMatchObject({ code: 'SARVAM_AUTH_FAILED', statusCode: 403 });
  });
});
