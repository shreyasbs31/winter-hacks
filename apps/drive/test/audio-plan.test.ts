import { describe, expect, it } from 'vitest';
import {
  AudioManifest,
  clipUrl,
  keysFor,
  mayInterrupt,
  preferWaiting,
} from '../src/adapters/audio-plan';

const manifest = AudioManifest.parse({
  v: 1,
  voice: { name: 'Kajal', engine: 'neural' },
  locales: { 'en-IN': ['on', 'red_stop_300'], 'hi-IN': ['on'] },
  tones: ['amber', 'beep'],
});

describe('audio plan', () => {
  it('FR-ALR-07 a higher level interrupts a lower one and a lower one never cuts in', () => {
    expect(mayInterrupt(null, 'status')).toBe(true);
    expect(mayInterrupt('amber', 'red')).toBe(true);
    expect(mayInterrupt('red', 'red_plus')).toBe(true);
    expect(mayInterrupt('red', 'red')).toBe(true);
    expect(mayInterrupt('red_plus', 'red')).toBe(false);
    expect(mayInterrupt('amber', 'advice')).toBe(false);
    expect(mayInterrupt('advice', 'status')).toBe(false);
  });

  it('FR-ALR-07 FR-ALR-08 a lower line waits and Clear replaces a waiting status line', () => {
    expect(preferWaiting(null, 'clear')).toBe(true);
    expect(preferWaiting('status', 'clear')).toBe(true);
    expect(preferWaiting('clear', 'status')).toBe(false);
  });

  it('FR-ALR-02 clips load for the chosen language only, tones always', () => {
    expect(keysFor(manifest, 'hi-IN')).toEqual(['tones/amber', 'tones/beep', 'hi-IN/on']);
    expect(keysFor(manifest, 'en-IN')).toContain('en-IN/red_stop_300');
  });

  it('FR-ALR-02 voice clips are MP3 and tones are WAV under /audio', () => {
    expect(clipUrl('/', 'en-IN/on')).toBe('/audio/en-IN/on.mp3');
    expect(clipUrl('/', 'tones/red')).toBe('/audio/tones/red.wav');
  });

  it('FR-ALR-02 a malformed manifest is rejected so speech takes over', () => {
    expect(AudioManifest.safeParse({ v: 2 }).success).toBe(false);
  });
});
