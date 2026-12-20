import { describe, expect, it } from 'vitest';
import { clipsFor, spokenText } from '../src/clips';
import { encodeWav, renderTone, toneLengthMs, TONES } from '../src/tones';
import { AUDITION_VOICES, DEFAULT_VOICE, pollyLanguage } from '../src/voices';

const PRD_SINGLE = [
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
  'sos_options',
  'net_lost',
  'net_back',
  'gps_lost',
  'gps_back',
  'paused',
  'nomap',
];

const rate = 24000;
/** Dominant frequency of a slice, by counting upward zero crossings. */
const pitch = (samples: Float32Array, fromMs: number, toMs: number) => {
  const from = Math.round((fromMs * rate) / 1000);
  const to = Math.round((toMs * rate) / 1000);
  let crossings = 0;
  for (let i = from + 1; i < to; i += 1) {
    if ((samples[i - 1] ?? 0) < 0 && (samples[i] ?? 0) >= 0) crossings += 1;
  }
  return (crossings * 1000) / (toMs - fromMs);
};

describe('voice clips', () => {
  it('FR-ALR-02 every language has the 45 PRD 7.3 P0 clips plus sos_call', () => {
    for (const locale of ['en-IN', 'hi-IN'] as const) {
      const ids = clipsFor(locale).map((clip) => clip.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of PRD_SINGLE) expect(ids).toContain(id);
      expect(ids.filter((id) => /^red_(stop|crash)_\d+$/.test(id))).toHaveLength(10);
      expect(ids.filter((id) => id.startsWith('speed_'))).toHaveLength(15);
      expect(ids).toHaveLength(46);
    }
  });

  it('FR-QUE-04 spoken lines never state a vehicle count', () => {
    const count = /\b\d+\s+(vehicles?|cars?|trucks?)\b/i;
    for (const locale of ['en-IN', 'hi-IN'] as const) {
      for (const clip of clipsFor(locale)) {
        expect(clip.text, clip.id).not.toMatch(count);
      }
    }
    expect(clipsFor('en-IN').find((clip) => clip.id === 'red_stop_nodist')?.text).toContain(
      'Vehicles stopped',
    );
  });

  it('FR-ALR-08 FR-SLF-01 FR-SLF-04 clear and beacon lines exist and resume has no clip', () => {
    const ids = clipsFor('en-IN').map((clip) => clip.id);
    expect(ids).toContain('clear');
    expect(ids).toContain('beacon');
    expect(ids).not.toContain('resume');
    expect(ids).not.toContain('resumed');
  });

  it('FR-ALR-03 distance lines speak the bucket number', () => {
    const line = clipsFor('en-IN').find((clip) => clip.id === 'red_stop_300');
    expect(line?.text).toBe('Caution! Vehicles stopped 300 metres ahead. Slow down.');
    const hindi = clipsFor('hi-IN').find((clip) => clip.id === 'red_crash_1000');
    expect(hindi?.text).toContain('1000 मीटर');
  });

  it('FR-ALR-02 KOHRA and 112 are spelled for the voice, not letter by letter', () => {
    expect(spokenText('en-IN', 'KOHRA is on.')).toBe('Kohra is on.');
    expect(spokenText('hi-IN', 'KOHRA चालू है।')).toBe('कोहरा चालू है।');
    expect(spokenText('en-IN', 'For help, call 112.')).toBe('For help, call one one two.');
  });

  it('FR-ALR-02 the default voice is Kiara generative and audition offers more than 4', () => {
    expect(DEFAULT_VOICE).toMatchObject({
      voice: 'Kiara',
      engine: 'generative',
      region: 'ap-southeast-1',
    });
    expect(AUDITION_VOICES[2]).toBe(DEFAULT_VOICE);
    expect(AUDITION_VOICES.length).toBeGreaterThan(4);
    expect(pollyLanguage(DEFAULT_VOICE, 'hi-IN')).toBe('hi-IN');
    const amy = AUDITION_VOICES.find((choice) => choice.voice === 'Amy');
    expect(amy && pollyLanguage(amy, 'en-IN')).toBeUndefined();
  });
});

describe('tones', () => {
  it('FR-ALR-01 tone lengths follow PRD 7.4: amber 300, red 600, red+ 900, beep 80 ms', () => {
    expect(toneLengthMs('amber')).toBe(300);
    expect(toneLengthMs('red')).toBe(600);
    expect(toneLengthMs('red_plus')).toBe(900);
    expect(toneLengthMs('beep')).toBe(80);
  });

  it('FR-ALR-01 amber falls, red rises twice, red+ rises in three pulses, clear rises', () => {
    const hz = (name: keyof typeof TONES) => TONES[name].map((n) => n.hz);
    const [a1 = 0, a2 = 0] = hz('amber');
    expect(a1).toBeGreaterThan(a2);
    const [r1 = 0, r2 = 0, r3 = 0, r4 = 0] = hz('red');
    expect(r2).toBeGreaterThan(r1);
    expect([r3, r4]).toEqual([r1, r2]);
    const [p1 = 0, p2 = 0, p3 = 0] = hz('red_plus');
    expect(p1 < p2 && p2 < p3).toBe(true);
    const [c1 = 0, c2 = 0] = hz('clear');
    expect(c2 / c1).toBeCloseTo(1.26, 1);
  });

  it('FR-ALR-04 the proximity beep is a 1 kHz click', () => {
    const samples = renderTone('beep', rate);
    expect(samples.length).toBe((80 * rate) / 1000);
    expect(pitch(samples, 10, 70)).toBeCloseTo(1000, -2);
  });

  it('FR-ALR-01 rendered amber really falls in pitch and stays within full scale', () => {
    const samples = renderTone('amber', rate);
    expect(pitch(samples, 10, 120)).toBeGreaterThan(pitch(samples, 160, 290));
    expect(Math.max(...samples.map(Math.abs))).toBeLessThanOrEqual(1);
  });

  it('FR-ALR-01 WAV encoding writes a 16-bit mono header', () => {
    const wav = encodeWav(renderTone('tick', rate), rate);
    const view = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(rate);
    expect(view.getUint16(34, true)).toBe(16);
  });
});
