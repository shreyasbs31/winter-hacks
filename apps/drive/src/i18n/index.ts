import enIN from './en-IN.json';
import hiIN from './hi-IN.json';

export type LocaleCode = 'en-IN' | 'hi-IN';
export type DriveStrings = typeof enIN;

const LOCALES: Readonly<Record<LocaleCode, DriveStrings>> = {
  'en-IN': enIN,
  'hi-IN': hiIN,
};

export const SUPPORTED_LOCALES: readonly LocaleCode[] = ['en-IN', 'hi-IN'];

export function isLocaleCode(value: unknown): value is LocaleCode {
  return value === 'en-IN' || value === 'hi-IN';
}

export function getStrings(locale: LocaleCode): DriveStrings {
  return LOCALES[locale];
}

export type ClipId =
  | 'on'
  | 'fog_on'
  | 'fog_off'
  | 'amber_brake'
  | 'amber_slow'
  | 'amber_old'
  | 'red_stop_nodist'
  | 'red_crash_nodist'
  | 'red_responder'
  | 'clear'
  | 'beacon'
  | 'get_out'
  | 'crash_ok'
  | 'sos_call'
  | 'sos_options'
  | 'net_lost'
  | 'net_back'
  | 'gps_lost'
  | 'gps_back'
  | 'paused'
  | 'nomap'
  | `red_stop_${1000 | 500 | 300 | 200 | 100}`
  | `red_crash_${1000 | 500 | 300 | 200 | 100}`
  | `speed_${number}`;

export function resolveClipText(locale: LocaleCode, clipId: ClipId): string {
  const clips = LOCALES[locale].clips;
  if (clipId.startsWith('red_stop_') && clipId !== 'red_stop_nodist') {
    const dist = clipId.slice('red_stop_'.length);
    return clips.red_stop_dist.replace('{d}', dist);
  }
  if (clipId.startsWith('red_crash_') && clipId !== 'red_crash_nodist') {
    const dist = clipId.slice('red_crash_'.length);
    return clips.red_crash_dist.replace('{d}', dist);
  }
  if (clipId.startsWith('speed_')) {
    const speed = clipId.slice('speed_'.length);
    return clips.speed_advice.replace('{v}', speed);
  }
  switch (clipId) {
    case 'on':
    case 'fog_on':
    case 'fog_off':
    case 'amber_brake':
    case 'amber_slow':
    case 'amber_old':
    case 'red_stop_nodist':
    case 'red_crash_nodist':
    case 'red_responder':
    case 'clear':
    case 'beacon':
    case 'get_out':
    case 'crash_ok':
    case 'sos_call':
    case 'sos_options':
    case 'net_lost':
    case 'net_back':
    case 'gps_lost':
    case 'gps_back':
    case 'paused':
    case 'nomap':
      return clips[clipId];
    default:
      return '';
  }
}
