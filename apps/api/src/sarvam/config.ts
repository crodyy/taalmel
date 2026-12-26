/**
 * Central registry of Sarvam model IDs used by Taalmel.
 *
 * These are the only provider model IDs referenced anywhere in the codebase.
 * Do not scatter raw model strings across routes, services, or tests.
 */
import { AppError } from '../errors/app-error.js';
export const SARVAM_MODELS = {
  /** Speech recognition: saaras:v4, transcribe mode. */
  transcription: 'saaras:v4',
  /** Translation default: sarvam-translate:v1 (formal, 22 scheduled Indian languages + English). */
  translation: 'sarvam-translate:v1',
  /** Conversational translation: mayura:v1 (modern-colloquial, English <-> Indian languages). */
  conversationalTranslation: 'mayura:v1',
  /** Speech synthesis: bulbul:v4-flash. */
  synthesis: 'bulbul:v4-flash',
  /** Task extraction: sarvam-105b via the V2 chat completions API. */
  taskExtraction: 'sarvam-105b',
} as const;

export type SarvamModelId = (typeof SARVAM_MODELS)[keyof typeof SARVAM_MODELS];

/**
 * Frontend language keys (lib/types.ts) mapped to Sarvam BCP-47 codes.
 *
 * The frontend key `or` (Odia) must map to `od-IN` for Sarvam REST requests;
 * the frontend key is never passed directly to the provider.
 */
export const FRONTEND_LANGUAGE_TO_SARVAM: Record<string, string> = {
  hi: 'hi-IN',
  bn: 'bn-IN',
  ta: 'ta-IN',
  te: 'te-IN',
  mr: 'mr-IN',
  gu: 'gu-IN',
  kn: 'kn-IN',
  ml: 'ml-IN',
  pa: 'pa-IN',
  or: 'od-IN',
  en: 'en-IN',
} as const;

export type SupportedLanguage = keyof typeof FRONTEND_LANGUAGE_TO_SARVAM;

/** All Sarvam BCP-47 codes the application supports. */
export const SUPPORTED_SARVAM_CODES: ReadonlySet<string> = new Set(
  Object.values(FRONTEND_LANGUAGE_TO_SARVAM),
);

export function toSarvamLanguageCode(language: string): string {
  const normalized = language.trim();

  // If the input is already a Sarvam BCP-47 code (e.g. en-IN, hi-IN, od-IN),
  // validate it against the supported set and pass it through.
  if (/^[a-z]{2}-[A-Z]{2}$/.test(normalized)) {
    if (!SUPPORTED_SARVAM_CODES.has(normalized)) {
      throw new AppError(400, 'UNSUPPORTED_LANGUAGE', `Unsupported language code: ${normalized}`);
    }
    return normalized;
  }

  // Otherwise treat it as a frontend language key (e.g. en, hi, or) and map it.
  const mapped = FRONTEND_LANGUAGE_TO_SARVAM[normalized];
  if (mapped === undefined) {
    throw new AppError(400, 'UNSUPPORTED_LANGUAGE', `Unsupported language code: ${normalized}`);
  }
  return mapped;
}

export function isIndianLanguageCode(code: string): boolean {
  const indian = [
    'bn-IN', 'gu-IN', 'hi-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN',
    'ta-IN', 'te-IN', 'as-IN', 'brx-IN', 'doi-IN', 'kok-IN', 'ks-IN', 'mai-IN',
    'mni-IN', 'ne-IN', 'sa-IN', 'sat-IN', 'sd-IN', 'ur-IN',
  ];
  return indian.includes(code);
}

export function isEnglishLanguageCode(code: string): boolean {
  return code === 'en-IN';
}

/**
 * Mayura v1 supports English <-> Indian-language pairs only. It does not
 * support arbitrary direct Indian-language-to-Indian-language pairs.
 */
export function mayuraSupportsPair(
  sourceLanguageCode: string,
  targetLanguageCode: string,
): boolean {
  const sourceEnglish = isEnglishLanguageCode(sourceLanguageCode);
  const targetEnglish = isEnglishLanguageCode(targetLanguageCode);
  if (sourceEnglish === targetEnglish) {
    // Both English (not a translation task) or both Indian (Mayura doesn't support direct Indian-Indian).
    return false;
  }
  // One side is English, the other must be an Indian language.
  return sourceEnglish
    ? isIndianLanguageCode(targetLanguageCode)
    : isIndianLanguageCode(sourceLanguageCode);
}

export interface SarvamConfig {
  apiKey: string | undefined;
  timeoutSeconds: number;
  maxRetries: number;
  isConfigured: boolean;
}

export interface SarvamConfigInput {
  apiKey?: string | undefined;
  timeoutSeconds?: number;
  maxRetries?: number;
}

export function loadSarvamConfig(input: SarvamConfigInput = {}): SarvamConfig {
  const apiKey = input.apiKey?.trim() || undefined;
  return {
    apiKey,
    timeoutSeconds: input.timeoutSeconds ?? 45,
    maxRetries: input.maxRetries ?? 2,
    isConfigured: apiKey !== undefined && apiKey.length > 0,
  };
}

export const SARVAM_NOT_CONFIGURED = 'SARVAM_NOT_CONFIGURED';

export const SARVAM_LIMITS = {
  /** Saaras v4 REST: 30 seconds per recording (Taalmel caps recordings at 15s). */
  transcriptionMaxSeconds: 30,
  taalmelRecordingMaxSeconds: 15,
  /** Sarvam Translate: 2,000 characters per request. */
  translateMaxCharacters: 2000,
  /** Mayura v1: 1,000 characters per request. */
  mayuraMaxCharacters: 1000,
  /** Bulbul v4-flash REST: 2,500 characters per request. */
  synthesisMaxCharacters: 2500,
  /** Maximum keyterms for Saaras v4. */
  maxKeyterms: 50,
} as const;
