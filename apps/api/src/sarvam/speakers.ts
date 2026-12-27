import type { Language } from '../rooms/types.js';

// Bulbul v4-flash requires a language-specific speaker ID from its catalog
// (verified against the live API error listing all valid speakers).
// SARVAM_TTS_SPEAKER overrides every language when set. TTS failures degrade
// to text-only renditions, so a wrong speaker never blocks messaging.
const TTS_SPEAKERS: Record<Language, string> = {
  hi: 'aayan_hi_conversational',
  bn: 'roopa_bn_conversational',
  ta: 'gokul_ta_narration',
  te: 'kavitha_te_conversation',
  mr: 'ishita_mr_conversational',
  gu: 'pooja_gu_conversational',
  kn: 'chaitra_kn_conversation',
  ml: 'anagha_ml_companion',
  pa: 'anand_pa_conversation',
  or: 'debasish_or_narration',
  en: 'amelia_en_conversational',
};

const TTS_SPEAKER_OVERRIDE = process.env.SARVAM_TTS_SPEAKER?.trim() || undefined;

/**
 * Resolve the configured Bulbul speaker for a UI language.
 * Shared by message renditions and catch-up summary audio.
 */
export function ttsSpeakerFor(language: Language): string {
  return TTS_SPEAKER_OVERRIDE ?? TTS_SPEAKERS[language];
}
