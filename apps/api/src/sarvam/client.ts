import { SarvamAIClient } from 'sarvamai';
import type { SarvamConfig } from './config.js';

/**
 * Narrow provider boundary injected into each Sarvam service.
 *
 * Method signatures mirror the installed SDK exactly so that a real
 * `SarvamAIClient` is assignable to this port. Tests can pass a mock object
 * (cast or built with vitest) and no live network call is made.
 */
export interface SarvamClientPort {
  speechToText: {
    transcribe: SarvamAIClient['speechToText']['transcribe'];
  };
  text: {
    translate: SarvamAIClient['text']['translate'];
  };
  textToSpeech: {
    convert: SarvamAIClient['textToSpeech']['convert'];
  };
  chat: {
    completionsV2: SarvamAIClient['chat']['completionsV2'];
  };
}

/**
 * Build a single reusable SarvamAIClient from configuration.
 *
 * Returns null when no API key is configured so the API can start and existing
 * tests run without a Sarvam key. Services must handle a null client by
 * returning SARVAM_NOT_CONFIGURED before making any provider call.
 *
 * The SDK retries transient failures internally (maxRetries). Do not add a
 * second retry loop on top of SDK retries.
 */
export function createSarvamClient(config: SarvamConfig): SarvamAIClient | null {
  if (!config.isConfigured || !config.apiKey) {
    return null;
  }

  return new SarvamAIClient({
    apiSubscriptionKey: config.apiKey,
    timeoutInSeconds: config.timeoutSeconds,
    maxRetries: config.maxRetries,
  });
}
