import { describe, expect, it } from 'vitest';
import { loadSarvamConfig, SARVAM_MODELS, toSarvamLanguageCode, mayuraSupportsPair } from '../../src/sarvam/config.js';

describe('Sarvam config', () => {
  it('loads config without an API key (optional during startup)', () => {
    const config = loadSarvamConfig({
      timeoutSeconds: 30,
      maxRetries: 1,
    });

    expect(config.apiKey).toBeUndefined();
    expect(config.isConfigured).toBe(false);
    expect(config.timeoutSeconds).toBe(30);
    expect(config.maxRetries).toBe(1);
  });

  it('loads config with an API key', () => {
    const config = loadSarvamConfig({
      apiKey: 'test-key-123',
      timeoutSeconds: 45,
      maxRetries: 2,
    });

    expect(config.apiKey).toBe('test-key-123');
    expect(config.isConfigured).toBe(true);
    expect(config.timeoutSeconds).toBe(45);
    expect(config.maxRetries).toBe(2);
  });

  it('applies default timeout and retries', () => {
    const config = loadSarvamConfig({});

    expect(config.timeoutSeconds).toBe(45);
    expect(config.maxRetries).toBe(2);
  });

  it('trims whitespace from the API key', () => {
    const config = loadSarvamConfig({
      apiKey: '  spaced-key  ',
    });

    expect(config.apiKey).toBe('spaced-key');
    expect(config.isConfigured).toBe(true);
  });

  it('treats empty string API key as unconfigured', () => {
    const config = loadSarvamConfig({
      apiKey: '',
    });

    expect(config.isConfigured).toBe(false);
  });
});

describe('Sarvam model IDs', () => {
  it('centralises model IDs in one location', () => {
    expect(SARVAM_MODELS.transcription).toBe('saaras:v4');
    expect(SARVAM_MODELS.translation).toBe('sarvam-translate:v1');
    expect(SARVAM_MODELS.conversationalTranslation).toBe('mayura:v1');
    expect(SARVAM_MODELS.synthesis).toBe('bulbul:v4-flash');
    expect(SARVAM_MODELS.taskExtraction).toBe('sarvam-105b');
  });
});

describe('language code mapping', () => {
  it('maps frontend language keys to Sarvam BCP-47 codes', () => {
    expect(toSarvamLanguageCode('hi')).toBe('hi-IN');
    expect(toSarvamLanguageCode('te')).toBe('te-IN');
    expect(toSarvamLanguageCode('en')).toBe('en-IN');
    expect(toSarvamLanguageCode('bn')).toBe('bn-IN');
    expect(toSarvamLanguageCode('ta')).toBe('ta-IN');
    expect(toSarvamLanguageCode('mr')).toBe('mr-IN');
    expect(toSarvamLanguageCode('gu')).toBe('gu-IN');
    expect(toSarvamLanguageCode('kn')).toBe('kn-IN');
    expect(toSarvamLanguageCode('ml')).toBe('ml-IN');
    expect(toSarvamLanguageCode('pa')).toBe('pa-IN');
  });

  it('maps frontend key `or` to od-IN (not passed directly to provider)', () => {
    expect(toSarvamLanguageCode('or')).toBe('od-IN');
  });

  it('throws for unsupported language codes', () => {
    expect(() => toSarvamLanguageCode('fr')).toThrow(/Unsupported language/);
    expect(() => toSarvamLanguageCode('xx-IN')).toThrow(/Unsupported language/);
  });
});

describe('Mayura language-pair restrictions', () => {
  it('supports English to Indian-language pairs', () => {
    expect(mayuraSupportsPair('en-IN', 'hi-IN')).toBe(true);
    expect(mayuraSupportsPair('en-IN', 'te-IN')).toBe(true);
  });

  it('supports Indian-language to English pairs', () => {
    expect(mayuraSupportsPair('hi-IN', 'en-IN')).toBe(true);
    expect(mayuraSupportsPair('te-IN', 'en-IN')).toBe(true);
  });

  it('does not support Indian-to-Indian pairs', () => {
    expect(mayuraSupportsPair('hi-IN', 'te-IN')).toBe(false);
    expect(mayuraSupportsPair('te-IN', 'bn-IN')).toBe(false);
  });

  it('does not support English-to-English', () => {
    expect(mayuraSupportsPair('en-IN', 'en-IN')).toBe(false);
  });
});
