import { config } from '@kohra/core/contracts';
import type { AudioPort, AudioPriority, AudioRequest } from '../engine';
import { resolveClipText, type LocaleCode } from '../i18n';

const priority: Readonly<Record<AudioPriority, number>> = {
  red_plus: 6,
  red: 5,
  amber: 4,
  clear: 3,
  advice: 2,
  status: 1,
};

export function createAudioAdapter(): AudioPort {
  let context: AudioContext | undefined;
  let locale: LocaleCode = 'en-IN';
  let speaking: AudioPriority | null = null;
  let current: SpeechSynthesisUtterance | null = null;
  let beep: ReturnType<typeof setInterval> | undefined;
  let beepMs: number | null = null;

  const tone = (hz: number) => {
    if (context?.state !== 'running') return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = hz;
    gain.gain.setValueAtTime(0.12, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.14);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.14);
  };
  const setBeepInterval = (ms: number | null) => {
    if (ms === beepMs) return;
    clearInterval(beep);
    beepMs = ms;
    if (ms !== null) beep = setInterval(() => tone(480), ms);
  };
  const play = (request: AudioRequest) => {
    if (request.beepIntervalMs !== undefined) setBeepInterval(request.beepIntervalMs);
    if (speaking && priority[request.priority] < priority[speaking]) return;
    if (request.tone) tone(request.tone === 'red_plus' ? 880 : request.tone === 'red' ? 660 : 480);
    if (!('speechSynthesis' in window)) {
      if (request.tone) request.onStart?.(Date.now());
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(resolveClipText(locale, request.clipId));
    utterance.lang = locale;
    current = utterance;
    speaking = request.priority;
    const done = () => {
      if (current === utterance) {
        speaking = null;
        current = null;
      }
    };
    utterance.onstart = () => request.onStart?.(Date.now());
    utterance.onend = done;
    utterance.onerror = done;
    window.speechSynthesis.speak(utterance);
  };
  return {
    unlock() {
      try {
        const nav: Navigator & { audioSession?: { type: string } } = navigator;
        if (nav.audioSession) nav.audioSession.type = 'playback';
        context ??= new AudioContext();
        const resumed = context.resume();
        const buffer = context.createBuffer(
          1,
          Math.ceil((context.sampleRate * config.audio.unlockSilenceMs) / 1000),
          context.sampleRate,
        );
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start();
        return resumed.then(
          () => ({ unlocked: true }),
          () => ({ unlocked: false }),
        );
      } catch {
        return Promise.resolve({ unlocked: false });
      }
    },
    setLocale: (next) => {
      locale = next;
    },
    play,
    setBeepInterval,
    stopAll() {
      setBeepInterval(null);
      current = null;
      speaking = null;
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    },
  };
}
