/**
 * PRD 7.4 tones, synthesized (Q28). Every tone is a list of notes; each note is a soft-edged
 * sine with a little third harmonic so it cuts through cab noise without sounding harsh.
 */

export const TONE_NAMES = ['amber', 'red', 'red_plus', 'clear', 'fault', 'tick', 'beep'] as const;
export type ToneName = (typeof TONE_NAMES)[number];

export interface Note {
  readonly hz: number;
  readonly ms: number;
  /** Silence after the note, inside the tone's total length. */
  readonly gapMs: number;
  readonly level: number;
  readonly harmonic: number;
}

const note = (hz: number, ms: number, gapMs = 0, level = 0.5, harmonic = 0.18): Note => ({
  hz,
  ms,
  gapMs,
  level,
  harmonic,
});

/** Amber falls, Red rises twice, Red+ is three rising pulses, Clear a soft rising third. */
export const TONES: Readonly<Record<ToneName, readonly Note[]>> = {
  amber: [note(880, 130, 20), note(659, 150)],
  red: [note(659, 130, 20), note(880, 130, 20), note(659, 130, 20), note(880, 150)],
  red_plus: [note(740, 240, 60, 0.55), note(988, 240, 60, 0.55), note(1319, 300, 0, 0.55)],
  clear: [note(523, 180, 20, 0.32, 0.05), note(659, 260, 0, 0.32, 0.05)],
  fault: [note(262, 140, 90, 0.45, 0.25), note(262, 140, 0, 0.45, 0.25)],
  tick: [note(1760, 30, 0, 0.22, 0)],
  beep: [note(1000, 80, 0, 0.4, 0)],
};

export function toneLengthMs(name: ToneName): number {
  return TONES[name].reduce((sum, n) => sum + n.ms + n.gapMs, 0);
}

const EDGE_MS = 8;

export function renderTone(name: ToneName, sampleRate: number): Float32Array {
  const total = Math.round((toneLengthMs(name) * sampleRate) / 1000);
  const out = new Float32Array(total);
  let at = 0;
  for (const n of TONES[name]) {
    const len = Math.round((n.ms * sampleRate) / 1000);
    const edge = Math.min(Math.round((EDGE_MS * sampleRate) / 1000), Math.floor(len / 2));
    for (let i = 0; i < len && at + i < total; i += 1) {
      const t = i / sampleRate;
      const envelope = Math.min(1, i / edge, (len - 1 - i) / edge);
      const wave =
        Math.sin(2 * Math.PI * n.hz * t) + n.harmonic * Math.sin(2 * Math.PI * 3 * n.hz * t);
      out[at + i] = (n.level * envelope * wave) / (1 + n.harmonic);
    }
    at += len + Math.round((n.gapMs * sampleRate) / 1000);
  }
  return out;
}

/** 16-bit PCM mono WAV. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, i) => {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 0x7fff), true);
  });
  return bytes;
}
