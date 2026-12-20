import { z } from 'zod';
import type { AudioPriority, AudioRequest } from '../engine';
import type { LocaleCode } from '../i18n';

export type ToneName = NonNullable<AudioRequest['tone']> | 'beep';

/** Written by `pnpm --filter @kohra/audio generate` next to the clips. */
export const AudioManifest = z.object({
  v: z.literal(1),
  voice: z.object({ name: z.string(), engine: z.string() }).nullable(),
  locales: z.object({ 'en-IN': z.array(z.string()), 'hi-IN': z.array(z.string()) }),
  tones: z.array(z.string()),
});
export type AudioManifest = z.infer<typeof AudioManifest>;

const rank: Readonly<Record<AudioPriority, number>> = {
  red_plus: 6,
  red: 5,
  amber: 4,
  clear: 3,
  advice: 2,
  status: 1,
};

/** FR-ALR-07: a line at the same or a higher level replaces the one playing; lower waits out. */
export function mayInterrupt(playing: AudioPriority | null, next: AudioPriority): boolean {
  return playing === null || rank[next] >= rank[playing];
}

/** Keep the highest waiting line so Clear and the beacon line play after the current voice. */
export function preferWaiting(waiting: AudioPriority | null, next: AudioPriority): boolean {
  return waiting === null || rank[next] >= rank[waiting];
}

export const clipKey = (locale: LocaleCode, clipId: string) => `${locale}/${clipId}`;
export const toneKey = (tone: ToneName) => `tones/${tone}`;

export function clipUrl(base: string, key: string): string {
  return `${base}audio/${key}.${key.startsWith('tones/') ? 'wav' : 'mp3'}`;
}

/** Keys the manifest promises for one locale: its voice clips and every tone. */
export function keysFor(manifest: AudioManifest, locale: LocaleCode): string[] {
  return [
    ...manifest.tones.map((tone) => `tones/${tone}`),
    ...manifest.locales[locale].map((clipId) => clipKey(locale, clipId)),
  ];
}

let silentUrl: string | null = null;

/** A short silent WAV, played by each HTMLAudioElement inside the Start tap to unlock it. */
export function silentWavUrl(): string {
  if (silentUrl) return silentUrl;
  const rate = 8000;
  const samples = rate / 20;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(at + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples * 2, true);
  silentUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
  return silentUrl;
}
