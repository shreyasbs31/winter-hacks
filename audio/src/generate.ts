import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { clipsFor, LOCALES, type Clip, type Locale } from './clips';
import { PUBLIC_AUDIO, readManifest, writeFile, writeManifest, writeTones } from './manifest';
import { parseFlags, synthesize } from './polly';
import { AUDITION_VOICES, DEFAULT_VOICE, type VoiceChoice } from './voices';

const flags = parseFlags(process.argv.slice(2));
const voiceFlag = flags.get('voice')?.toLowerCase() ?? DEFAULT_VOICE.voice.toLowerCase();
const engineFlag = flags.get('engine') ?? DEFAULT_VOICE.engine;
const known = AUDITION_VOICES.find(
  (choice) => choice.voice.toLowerCase() === voiceFlag && choice.engine === engineFlag,
);
if (!known) {
  console.error(`Unknown voice ${voiceFlag} (${engineFlag}). Choose one from src/voices.ts.`);
  process.exit(1);
}
const choice: VoiceChoice = { ...known, region: flags.get('region') ?? known.region };
if (!LOCALES.every((locale) => choice.locales.includes(locale))) {
  console.error(`${choice.voice} cannot speak Hindi; KOHRA ships both languages.`);
  process.exit(1);
}

const pool = async <T>(items: readonly T[], size: number, run: (item: T) => Promise<void>) => {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
    }),
  );
};

const written: Record<Locale, string[]> = { 'en-IN': [], 'hi-IN': [] };
for (const locale of LOCALES) {
  rmSync(join(PUBLIC_AUDIO, locale), { recursive: true, force: true });
  await pool<Clip>(clipsFor(locale), 4, async (clip) => {
    writeFile(
      join(PUBLIC_AUDIO, locale, `${clip.id}.mp3`),
      await synthesize(choice, locale, clip.text),
    );
    written[locale].push(clip.id);
  });
  written[locale].sort();
  console.log(`${locale}: ${written[locale].length} clips`);
}
const tones = writeTones(join(PUBLIC_AUDIO, 'tones'));
writeManifest({
  ...readManifest(),
  voice: { name: choice.voice, engine: choice.engine },
  locales: written,
  tones,
});
console.log(
  `Done: ${choice.voice} (${choice.engine}, ${choice.region}) in apps/drive/public/audio. Commit the folder.`,
);
