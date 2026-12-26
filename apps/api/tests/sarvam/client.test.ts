import { describe, expect, it, vi } from 'vitest';
import { SarvamAIClient } from 'sarvamai';
import { createSarvamClient } from '../../src/sarvam/client.js';
import { loadSarvamConfig } from '../../src/sarvam/config.js';

vi.mock('sarvamai', () => ({
  SarvamAIClient: vi.fn(function SarvamAIClientMock() {
    return {
      speechToText: { transcribe: vi.fn() },
      text: { translate: vi.fn() },
      textToSpeech: { convert: vi.fn() },
      chat: { completionsV2: vi.fn() },
    };
  }),
}));

describe('Sarvam client', () => {
  it('returns null when no API key is configured', () => {
    const config = loadSarvamConfig({});

    expect(createSarvamClient(config)).toBeNull();
  });

  it('returns null when API key is empty string', () => {
    const config = loadSarvamConfig({
      apiKey: '',
    });

    expect(createSarvamClient(config)).toBeNull();
  });

  it('creates a client when API key is configured', () => {
    const config = loadSarvamConfig({
      apiKey: 'test-key-123',
      timeoutSeconds: 30,
      maxRetries: 1,
    });

    const client = createSarvamClient(config);
    expect(client).not.toBeNull();
    expect(client?.speechToText).toBeDefined();
    expect(client?.text).toBeDefined();
    expect(client?.textToSpeech).toBeDefined();
    expect(client?.chat).toBeDefined();
  });

  it('passes the API key and supported timeout/retry options to the SDK', () => {
    const config = loadSarvamConfig({
      apiKey: 'test-key-123',
      timeoutSeconds: 60,
      maxRetries: 3,
    });

    const client = createSarvamClient(config);
    expect(client).not.toBeNull();
    expect(SarvamAIClient).toHaveBeenLastCalledWith({
      apiSubscriptionKey: 'test-key-123',
      timeoutInSeconds: 60,
      maxRetries: 3,
    });
  });
});
