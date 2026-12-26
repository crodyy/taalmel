import { AppError } from '../../errors/app-error.js';
import type { SarvamAI } from 'sarvamai';
import type { SarvamClientPort } from '../client.js';
import type { TranslationResult } from '../types.js';
import {
  mayuraSupportsPair,
  SARVAM_LIMITS,
  SARVAM_MODELS,
  toSarvamLanguageCode,
} from '../config.js';
import { mapProviderError } from '../errors.js';

const SARVAM_TRANSLATE = SARVAM_MODELS.translation;
const MAYURA = SARVAM_MODELS.conversationalTranslation;

interface TranslationInput {
  text: string;
  sourceLanguageCode: string;
  targetLanguageCode: string;
  style: 'formal' | 'conversational';
}

/**
 * Translate text using Sarvam Translate (default) or Mayura v1 (conversational).
 *
 * - Sarvam Translate (`sarvam-translate:v1`) is the default: formal mode only,
 *   2,000-character limit, covers all 22 scheduled Indian languages + English.
 * - Mayura v1 is used for English <-> Indian-language pairs when `style` is
 *   `conversational`. Supports `modern-colloquial`, 1,000-character limit.
 *   Mayura does NOT support arbitrary Indian-to-Indian pairs; for those, fall
 *   back to Sarvam Translate and report the model actually used.
 * - If source and target languages are identical, return the original text
 *   without a provider call.
 */
export async function translateText(
  clientPort: SarvamClientPort,
  input: TranslationInput,
): Promise<TranslationResult> {
  const sourceCode = toSarvamLanguageCode(input.sourceLanguageCode);
  const targetCode = toSarvamLanguageCode(input.targetLanguageCode);

  // Same language: no provider call, return original text.
  if (sourceCode === targetCode) {
    return {
      translatedText: input.text,
      sourceLanguageCode: sourceCode,
      targetLanguageCode: targetCode,
      model: SARVAM_TRANSLATE,
      providerRequestId: null,
    };
  }

  const textLength = input.text.length;

  let model: typeof MAYURA | typeof SARVAM_TRANSLATE;
  let mode: 'formal' | 'modern-colloquial' | undefined;

  if (input.style === 'conversational' && mayuraSupportsPair(sourceCode, targetCode)) {
    if (textLength > SARVAM_LIMITS.mayuraMaxCharacters) {
      throw new AppError(
        400,
        'TEXT_TOO_LONG',
        `Conversational translation (Mayura) supports at most ${SARVAM_LIMITS.mayuraMaxCharacters} characters`,
      );
    }
    model = MAYURA;
    mode = 'modern-colloquial';
  } else {
    if (textLength > SARVAM_LIMITS.translateMaxCharacters) {
      throw new AppError(
        400,
        'TEXT_TOO_LONG',
        `Sarvam Translate supports at most ${SARVAM_LIMITS.translateMaxCharacters} characters`,
      );
    }
    model = SARVAM_TRANSLATE;
    mode = 'formal';
  }

  const request: Parameters<SarvamClientPort['text']['translate']>[0] = {
    input: input.text,
    source_language_code: sourceCode as SarvamAI.TranslateSourceLanguage,
    target_language_code: targetCode as SarvamAI.TranslateTargetLanguage,
    model,
    mode,
  };

  try {
    const response = await clientPort.text.translate(request);

    return {
      translatedText: response.translated_text,
      sourceLanguageCode: response.source_language_code,
      targetLanguageCode: targetCode,
      model,
      providerRequestId: response.request_id ?? null,
    };
  } catch (error) {
    throw mapProviderError(error);
  }
}
