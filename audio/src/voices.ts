import type { VoiceId } from '@aws-sdk/client-polly';
import type { Locale } from './clips';

export type Engine = 'standard' | 'neural' | 'generative';

export interface VoiceChoice {
  readonly voice: VoiceId;
  readonly engine: Engine;
  /** Generative voices are not offered in ap-south-1. */
  readonly region: string;
  readonly locales: readonly Locale[];
  readonly note: string;
}

const BOTH: readonly Locale[] = ['en-IN', 'hi-IN'];

/** Kiara, generative, ap-southeast-1: picked by Shreyas after the audition (19 Dec). */
export const DEFAULT_VOICE: VoiceChoice = {
  voice: 'Kiara',
  engine: 'generative',
  region: 'ap-southeast-1',
  locales: BOTH,
  note: 'Female, bilingual. Newer Indian voice, generative only.',
};

/** Every Polly voice that speaks Indian English or Hindi, plus three English-only references. */
export const AUDITION_VOICES: readonly VoiceChoice[] = [
  {
    voice: 'Kajal',
    engine: 'neural',
    region: 'ap-south-1',
    locales: BOTH,
    note: 'Female, bilingual. The voice PRD 7.3 first named.',
  },
  {
    voice: 'Kajal',
    engine: 'generative',
    region: 'ap-southeast-1',
    locales: BOTH,
    note: 'Female, bilingual. Same speaker, newest engine: more natural phrasing.',
  },
  DEFAULT_VOICE,
  {
    voice: 'Arjun',
    engine: 'generative',
    region: 'ap-southeast-1',
    locales: BOTH,
    note: 'Male, bilingual. Newer Indian voice, generative only.',
  },
  {
    voice: 'Aditi',
    engine: 'standard',
    region: 'ap-south-1',
    locales: BOTH,
    note: 'Female, bilingual. Older standard engine.',
  },
  {
    voice: 'Raveena',
    engine: 'standard',
    region: 'ap-south-1',
    locales: ['en-IN'],
    note: 'Female, Indian English only. Older standard engine.',
  },
  {
    voice: 'Amy',
    engine: 'generative',
    region: 'ap-southeast-1',
    locales: ['en-IN'],
    note: 'Female, British English reference (reads the English lines only).',
  },
  {
    voice: 'Ruth',
    engine: 'generative',
    region: 'ap-southeast-1',
    locales: ['en-IN'],
    note: 'Female, US English reference (reads the English lines only).',
  },
  {
    voice: 'Matthew',
    engine: 'generative',
    region: 'ap-southeast-1',
    locales: ['en-IN'],
    note: 'Male, US English reference (reads the English lines only).',
  },
];

/** Polly needs a language code only for bilingual voices. */
export function pollyLanguage(choice: VoiceChoice, locale: Locale): Locale | undefined {
  return choice.locales.includes('hi-IN') ? locale : undefined;
}

export function slug(choice: VoiceChoice): string {
  return `${choice.voice.toLowerCase()}-${choice.engine}`;
}
