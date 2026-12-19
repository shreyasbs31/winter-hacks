import type { LocaleCode } from '../i18n';

const preferredNames: Readonly<Record<LocaleCode, readonly string[]>> = {
  'en-IN': ['Rishi', 'Veena', 'Kajal', 'Aditi'],
  'hi-IN': ['Lekha', 'Kajal', 'Aditi'],
};

function voiceScore(voice: SpeechSynthesisVoice, locale: LocaleCode): number {
  const language = voice.lang.toLowerCase().replace('_', '-');
  const wanted = locale.toLowerCase();
  const primary = wanted.split('-')[0];
  if (language !== wanted && language.split('-')[0] !== primary) return Number.NEGATIVE_INFINITY;

  let score = language === wanted ? 200 : 100;
  const name = voice.name.toLowerCase();
  const preferredIndex = preferredNames[locale].findIndex(
    (preferred) => preferred.toLowerCase() === name,
  );
  if (preferredIndex >= 0) score += 60 - preferredIndex * 5;
  if (/(premium|enhanced|natural|neural)/i.test(voice.name)) score += 35;
  if (voice.localService) score += 12;
  if (voice.default) score += 2;
  if (/(compact|espeak)/i.test(voice.name)) score -= 80;
  return score;
}

/**
 * Picks a deterministic, offline-capable browser fallback voice. Production alerts use
 * pre-generated clips; this path is only for a missing or unavailable clip (FR-ALR-02).
 */
export function selectSpeechVoice(
  voices: readonly SpeechSynthesisVoice[],
  locale: LocaleCode,
): SpeechSynthesisVoice | null {
  let selected: SpeechSynthesisVoice | null = null;
  let selectedScore = Number.NEGATIVE_INFINITY;
  for (const voice of voices) {
    const score = voiceScore(voice, locale);
    if (score > selectedScore) {
      selected = voice;
      selectedScore = score;
    }
  }
  return selectedScore === Number.NEGATIVE_INFINITY ? null : selected;
}
