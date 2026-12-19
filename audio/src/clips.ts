import { config } from '@kohra/core/contracts';
import enIN from '../../apps/drive/src/i18n/en-IN.json' with { type: 'json' };
import hiIN from '../../apps/drive/src/i18n/hi-IN.json' with { type: 'json' };

export type Locale = 'en-IN' | 'hi-IN';
export const LOCALES: readonly Locale[] = ['en-IN', 'hi-IN'];

type ClipTexts = typeof enIN.clips;
const TEXTS: Readonly<Record<Locale, ClipTexts>> = { 'en-IN': enIN.clips, 'hi-IN': hiIN.clips };

/** PRD 7.3 single lines, plus sos_call which the engine plays before a GPS fix. */
const SINGLE_CLIPS = [
  'on',
  'fog_on',
  'fog_off',
  'amber_brake',
  'amber_slow',
  'amber_old',
  'red_stop_nodist',
  'red_crash_nodist',
  'red_responder',
  'clear',
  'beacon',
  'get_out',
  'crash_ok',
  'sos_call',
  'sos_options',
  'net_lost',
  'net_back',
  'gps_lost',
  'gps_back',
  'paused',
  'nomap',
] as const satisfies readonly (keyof ClipTexts)[];

export interface Clip {
  readonly id: string;
  readonly text: string;
}

export function speedSteps(): number[] {
  const steps: number[] = [];
  for (
    let v = config.advice.clipMinKmh;
    v <= config.advice.clipMaxKmh;
    v += config.advice.stepKmh
  ) {
    steps.push(v);
  }
  return steps;
}

export function clipsFor(locale: Locale): Clip[] {
  const texts = TEXTS[locale];
  const clips: Clip[] = SINGLE_CLIPS.map((id) => ({ id, text: texts[id] }));
  for (const d of config.alert.bucketsM) {
    clips.push({ id: `red_stop_${d}`, text: texts.red_stop_dist.replace('{d}', String(d)) });
    clips.push({ id: `red_crash_${d}`, text: texts.red_crash_dist.replace('{d}', String(d)) });
  }
  for (const v of speedSteps()) {
    clips.push({ id: `speed_${v}`, text: texts.speed_advice.replace('{v}', String(v)) });
  }
  return clips;
}

/**
 * What Polly is asked to say. The screen text stays as written; only pronunciation changes
 * (PRD section 13 risk: Polly mispronouncing KOHRA or 112).
 */
export function spokenText(locale: Locale, text: string): string {
  if (locale === 'hi-IN') {
    return text.replaceAll('KOHRA', 'कोहरा').replaceAll('112', 'एक एक दो');
  }
  return text.replaceAll('KOHRA', 'Kohra').replaceAll('112', 'one one two');
}
