import type { Language, VoicePreset } from '../rooms/types.js';

// Bulbul v4-flash requires a language-specific speaker ID from its catalog.
// SARVAM_TTS_SPEAKER overrides every language when set. TTS failures degrade
// to text-only renditions, so a wrong speaker never blocks messaging.
//
// Preset matrix verified live against Sarvam on 2026-12-29: every speaker
// below returned audio for a short conversion in its language, and sampled
// male/female pairs produced distinct audio. Gender follows Sarvam's v3
// persona registry for shared persona names (shubh/dev/ratan/anand/tarun/
// mani/gokul/vijay male; ritu/priya/neha/pooja/simran/kavya/ishita/shreya/
// roopa/shruti/kavitha female); personas outside that registry were chosen
// by widely-known gendered names. Punjabi has no female persona in the
// v4-flash catalog, so the female preset degrades to the language default.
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

const TTS_PRESET_SPEAKERS: Record<Language, Partial<Record<VoicePreset, string>>> = {
  hi: { male: 'aayan_hi_conversational', female: 'kavya_hi_conversational' },
  bn: { male: 'arnab_bn_conversation', female: 'roopa_bn_conversational' },
  ta: { male: 'gokul_ta_narration', female: 'meenakshi_ta_narration' },
  te: { male: 'tarun_te_narration', female: 'kavitha_te_conversation' },
  mr: { male: 'nilesh_mr_conversation', female: 'ishita_mr_conversational' },
  gu: { male: 'bhavik_gu_conversation', female: 'pooja_gu_conversational' },
  kn: { male: 'chetan_kn_conversation', female: 'chaitra_kn_conversation' },
  ml: { male: 'midhun_ml_companion', female: 'anagha_ml_companion' },
  pa: { male: 'anand_pa_conversation' },
  or: { male: 'debasish_or_narration', female: 'soumya_or_stories' },
  en: { male: 'dev_en_conversational', female: 'amelia_en_conversational' },
};

const TTS_SPEAKER_OVERRIDE = process.env.SARVAM_TTS_SPEAKER?.trim() || undefined;

/**
 * Resolve the verified Bulbul speaker for a language and optional speaker
 * voice preset. Unverified/unavailable combinations degrade to the language
 * default speaker. Shared by message renditions and catch-up summary audio
 * (summary audio passes no preset, keeping its existing behavior).
 */
export function ttsSpeakerFor(language: Language, voicePreset?: VoicePreset | null): string {
  if (TTS_SPEAKER_OVERRIDE !== undefined) {
    return TTS_SPEAKER_OVERRIDE;
  }
  if (voicePreset !== undefined && voicePreset !== null) {
    const presetSpeaker = TTS_PRESET_SPEAKERS[language][voicePreset];
    if (presetSpeaker !== undefined) {
      return presetSpeaker;
    }
  }
  return TTS_SPEAKERS[language];
}

/** Whether a verified speaker exists for this language + preset. */
export function hasVerifiedSpeaker(language: Language, voicePreset: VoicePreset): boolean {
  return TTS_PRESET_SPEAKERS[language][voicePreset] !== undefined;
}
