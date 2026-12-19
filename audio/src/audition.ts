import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clipsFor, LOCALES, type Locale } from './clips';
import { AUDITION_OUT, writeFile, writeTones } from './manifest';
import { parseFlags, synthesize } from './polly';
import { TONE_NAMES } from './tones';
import { AUDITION_VOICES, slug, type VoiceChoice } from './voices';

/** Lines that show a voice at its most urgent, calm and numeric. */
const SAMPLE_IDS = [
  'red_stop_300',
  'red_crash_nodist',
  'amber_brake',
  'speed_30',
  'beacon',
  'clear',
  'on',
] as const;

const flags = parseFlags(process.argv.slice(2));
const only = flags.get('voices')?.split(',');
const voices = AUDITION_VOICES.filter((choice) => !only || only.includes(slug(choice)));

interface Result {
  readonly choice: VoiceChoice;
  readonly files: Partial<Record<Locale, { id: string; text: string; file: string }[]>>;
  readonly error?: string;
}

const esc = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

rmSync(AUDITION_OUT, { recursive: true, force: true });
writeTones(join(AUDITION_OUT, 'tones'));

const results: Result[] = [];
for (const [index, choice] of voices.entries()) {
  const dir = `${String(index + 1).padStart(2, '0')}-${slug(choice)}`;
  const files: Result['files'] = {};
  try {
    for (const locale of choice.locales) {
      const lines = clipsFor(locale).filter((clip) => SAMPLE_IDS.some((id) => id === clip.id));
      const rendered = await Promise.all(
        lines.map(async (clip) => {
          const file = `${dir}/${locale}/${clip.id}.mp3`;
          writeFile(join(AUDITION_OUT, file), await synthesize(choice, locale, clip.text));
          return { id: clip.id, text: clip.text, file };
        }),
      );
      files[locale] = rendered;
    }
    console.log(`ok   ${dir} (${choice.region})`);
    results.push({ choice, files });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`fail ${dir}: ${message}`);
    results.push({ choice, files, error: message });
  }
}

const toneRows = TONE_NAMES.map(
  (name) =>
    `<li><span>${name}</span><audio controls preload="auto" src="tones/${name}.wav"></audio></li>`,
).join('');

const sections = results
  .map(({ choice, files, error }, index) => {
    const locales = LOCALES.filter((locale) => files[locale])
      .map((locale) => {
        const rows = (files[locale] ?? [])
          .map(
            (line) =>
              `<li><span>${esc(line.text)}</span><audio controls preload="auto" src="${line.file}"></audio></li>`,
          )
          .join('');
        return `<h3>${locale === 'hi-IN' ? 'Hindi' : 'English'}</h3><ul>${rows}</ul>`;
      })
      .join('');
    return `<section><h2>${index + 1}. ${choice.voice} <small>${choice.engine} · ${choice.region}</small></h2><p>${esc(choice.note)}</p>${error ? `<p class="err">${esc(error)}</p>` : ''}${locales}</section>`;
  })
  .join('');

writeFileSync(
  join(AUDITION_OUT, 'index.html'),
  `<!doctype html><meta charset="utf-8"><title>KOHRA voice audition</title>
<style>body{font:16px/1.5 system-ui;background:#0b0e1f;color:#eef;max-width:60rem;margin:2rem auto;padding:0 1rem}
section{background:#151a38;border-radius:16px;padding:1rem 1.25rem;margin:1rem 0}small{color:#99a;font-weight:400}
ul{list-style:none;padding:0}li{display:flex;gap:1rem;align-items:center;justify-content:space-between;padding:.3rem 0}
audio{height:2rem;flex:none}.err{color:#ff8d99}</style>
<h1>KOHRA voice audition</h1><p>Play each voice through the phone speaker or car audio if you can. Tones open every alert.</p>
<section><h2>Tones</h2><ul>${toneRows}</ul></section>${sections}`,
);
console.log(`Open audio/out/audition/index.html to listen.`);
