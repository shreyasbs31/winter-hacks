import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCALES } from './clips';
import { z } from 'zod';
import { encodeWav, renderTone, TONE_NAMES, type ToneName } from './tones';

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const PUBLIC_AUDIO = join(REPO_ROOT, 'apps/drive/public/audio');
export const AUDITION_OUT = join(REPO_ROOT, 'audio/out/audition');
export const TONE_RATE = 24000;

/** Read by the Drive audio engine, which parses it with the same shape (adapters/audio.ts). */
export const AudioManifest = z.object({
  v: z.literal(1),
  voice: z
    .object({ name: z.string(), engine: z.enum(['standard', 'neural', 'generative']) })
    .nullable(),
  locales: z.object({ 'en-IN': z.array(z.string()), 'hi-IN': z.array(z.string()) }),
  tones: z.array(z.enum(TONE_NAMES)),
});
export type AudioManifest = z.infer<typeof AudioManifest>;

const manifestPath = join(PUBLIC_AUDIO, 'manifest.json');

export function readManifest(): AudioManifest {
  if (!existsSync(manifestPath)) {
    return { v: 1, voice: null, locales: { 'en-IN': [], 'hi-IN': [] }, tones: [] };
  }
  return AudioManifest.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
}

export function writeManifest(manifest: AudioManifest): void {
  mkdirSync(PUBLIC_AUDIO, { recursive: true });
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

export function writeFile(path: string, bytes: Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

export function writeTones(dir: string): ToneName[] {
  for (const name of TONE_NAMES) {
    writeFile(join(dir, `${name}.wav`), encodeWav(renderTone(name, TONE_RATE), TONE_RATE));
  }
  return [...TONE_NAMES];
}

export { LOCALES };
