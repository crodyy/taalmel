import type { SarvamModelId } from './config.js';

/** Normalized result of Saaras v4 transcription. */
export interface TranscriptionResult {
  transcript: string;
  /** BCP-47 code of the detected spoken language, or null when undetected. */
  languageCode: string | null;
  /** Language detection probability (0.0 to 1.0), or null when not supplied. */
  languageProbability: number | null;
  providerRequestId: string | null;
}

/** Normalized result of translation (Sarvam Translate or Mayura). */
export interface TranslationResult {
  translatedText: string;
  sourceLanguageCode: string;
  targetLanguageCode: string;
  /** The model ID actually used for the translation. */
  model: SarvamModelId;
  providerRequestId: string | null;
}

/** Normalized result of Bulbul v4-flash synthesis. */
export interface SynthesisResult {
  /** Playable WAV audio bytes. */
  audio: Buffer;
  contentType: string;
  providerRequestId: string | null;
}

/** Validated task draft extracted from a transcript (never persisted). */
export interface TaskDraft {
  isActionable: boolean;
  action: string | null;
  location: string | null;
  headcount: number | null;
  time: string | null;
  providerRequestId: string | null;
}
