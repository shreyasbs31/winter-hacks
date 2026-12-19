import { describe, expect, it } from 'vitest';
import { selectSpeechVoice } from '../src/adapters/speech-voice';

function voice(
  name: string,
  lang: string,
  opts: { readonly local?: boolean; readonly default?: boolean } = {},
): SpeechSynthesisVoice {
  return {
    name,
    lang,
    localService: opts.local ?? true,
    default: opts.default ?? false,
    voiceURI: name,
  };
}

describe('speech synthesis fallback voice', () => {
  it('FR-ALR-02 prefers a known Indian English system voice over the generic default', () => {
    const generic = voice('System Default', 'en-IN', { default: true });
    const rishi = voice('Rishi', 'en-IN');
    expect(selectSpeechVoice([generic, rishi], 'en-IN')).toBe(rishi);
  });

  it('FR-ALR-02 keeps Hindi fallback speech in Hindi', () => {
    const english = voice('Rishi', 'en-IN');
    const hindi = voice('Lekha', 'hi-IN');
    expect(selectSpeechVoice([english, hindi], 'hi-IN')).toBe(hindi);
  });

  it('FR-ALR-02 returns no fallback voice when the requested language is unavailable', () => {
    expect(selectSpeechVoice([voice('Samantha', 'en-US')], 'hi-IN')).toBeNull();
  });
});
