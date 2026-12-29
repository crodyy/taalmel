import { LANGUAGES, type Language } from './types';

/**
 * Reviewed entry greetings (also used for the account sound check).
 * Where a greeting is unverified, callers fall back to the native name.
 */
export const GREETINGS: Record<Language, string> = {
  hi: 'नमस्ते, Taalmel में आपका स्वागत है',
  bn: 'নমস্কার, Taalmel-এ স্বাগতম',
  ta: 'வணக்கம், Taalmel-க்கு வரவேற்கிறோம்',
  te: 'నమస్కారం, Taalmel కు స్వాగతం',
  mr: 'नमस्कार, Taalmel मध्ये स्वागत आहे',
  gu: 'નમસ્કાર, Taalmel માં સ્વાગત છે',
  kn: 'ನಮಸ್ಕಾರ, Taalmel ಗೆ ಸ್ವಾಗತ',
  ml: 'നമസ്കാരം, Taalmel-ലേക്ക് സ്വാഗതം',
  pa: 'ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ, Taalmel ਵਿੱਚ ਸਵਾਗਤ ਹੈ',
  or: 'ନମସ୍କାର, Taalmel କୁ ସ୍ୱାଗତ',
  en: 'Welcome to Taalmel',
};

export function nativeName(language: Language): string {
  const label = LANGUAGES.find((l) => l.value === language)?.label ?? language;
  return label.split(' · ')[0] ?? language;
}

/** Short center-ring greeting: first clause only, e.g. "नमस्ते". */
export function shortGreeting(language: Language): string {
  const full = GREETINGS[language] ?? '';
  const head = full.split(/[,.]/)[0]?.trim() ?? '';
  return head || nativeName(language);
}
