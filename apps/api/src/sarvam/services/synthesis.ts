import { AppError } from '../../errors/app-error.js';
import type { SarvamAI } from 'sarvamai';
import type { SarvamClientPort } from '../client.js';
import type { SynthesisResult } from '../types.js';
import { SARVAM_LIMITS, SARVAM_MODELS, toSarvamLanguageCode } from '../config.js';
import { mapProviderError } from '../errors.js';

const SYNTHESIS_MODEL = SARVAM_MODELS.synthesis;
const OUTPUT_AUDIO_CODEC = 'wav';

interface SynthesisInput {
  text: string;
  languageCode: string;
  speaker: string;
}

/**
 * Synthesize text to speech using Bulbul v4 Flash.
 *
 * - WAV output only (initial).
 * - The speaker is explicitly supplied per request and passed through to the
 *   provider for validation. No default speaker is used, and no speaker ID is
 *   invented. `shubh_enhi_ads` is an English-Hindi code-mixed voice, not a
 *   universal voice.
 * - Joins the returned base64 `audios` strings and decodes them into a Node.js
 *   Buffer of playable WAV bytes.
 */
export async function synthesizeSpeech(
  clientPort: SarvamClientPort,
  input: SynthesisInput,
): Promise<SynthesisResult> {
  const languageCode = toSarvamLanguageCode(input.languageCode);

  if (!input.speaker || input.speaker.trim().length === 0) {
    throw new AppError(400, 'MISSING_SPEAKER', 'A speaker ID is required');
  }

  if (input.text.length > SARVAM_LIMITS.synthesisMaxCharacters) {
    throw new AppError(
      400,
      'TEXT_TOO_LONG',
      `Bulbul synthesis supports at most ${String(SARVAM_LIMITS.synthesisMaxCharacters)} characters`,
    );
  }

  const request: Parameters<SarvamClientPort['textToSpeech']['convert']>[0] = {
    text: input.text,
    language_code: languageCode as SarvamAI.TextToSpeechLanguage,
    speaker: input.speaker as SarvamAI.TextToSpeechSpeaker,
    model: SYNTHESIS_MODEL,
    output_audio_codec: OUTPUT_AUDIO_CODEC,
  };

  try {
    const response = await clientPort.textToSpeech.convert(request);

    const audio = joinAndDecodeAudios(response.audios);

    return {
      audio,
      contentType: 'audio/wav',
      providerRequestId: response.request_id ?? null,
    };
  } catch (error) {
    throw mapProviderError(error);
  }
}

/**
 * Join the base64-encoded `audios` array and decode into a single Buffer.
 * Never sends base64 audio to the frontend; the route handler returns binary.
 */
function joinAndDecodeAudios(audios: string[]): Buffer {
  if (audios.length === 0) {
    throw new AppError(502, 'SYNTHESIS_EMPTY_AUDIO', 'Sarvam TTS returned no audio');
  }

  const base64 = audios.join('');
  return Buffer.from(base64, 'base64');
}
