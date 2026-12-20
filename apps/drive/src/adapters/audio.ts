import { config } from '@kohra/core/contracts';
import type { AudioPort, AudioPriority, AudioRequest } from '../engine';
import { resolveClipText, type LocaleCode } from '../i18n';
import {
  AudioManifest,
  silentWavUrl,
  clipKey,
  clipUrl,
  keysFor,
  mayInterrupt,
  preferWaiting,
  toneKey,
  type ToneName,
} from './audio-plan';
import { selectSpeechVoice } from './speech-voice';

type NavigatorWithSession = Navigator & { audioSession?: { type: string } };

/** Plays one sound to its end; resolves false when it is missing, fails, or is stopped. */
interface Channel {
  /** Called inside the Start tap so later playback is allowed without a gesture. */
  prime(): void;
  play(key: string, onStart: () => void): Promise<boolean>;
  stop(): void;
}

/**
 * TD 12.5: one AudioContext and one gain node, clips decoded into AudioBuffers; HTMLAudioElements
 * where the Audio Session API is missing (they play with the silent switch on); speechSynthesis
 * only when a clip is missing or fails.
 */
export function createAudioAdapter(): AudioPort {
  const base = import.meta.env.BASE_URL;
  const useElements = !('audioSession' in navigator);
  let context: AudioContext | undefined;
  let gain: GainNode | undefined;
  let manifest: AudioManifest | null = null;
  let manifestLoad: Promise<AudioManifest | null> | null = null;
  const buffers = new Map<string, AudioBuffer>();
  const available = new Set<string>();
  let locale: LocaleCode = 'en-IN';
  let playing: AudioPriority | null = null;
  let waiting: AudioRequest | null = null;
  let token = 0;
  let beep: ReturnType<typeof setInterval> | undefined;
  let beepMs: number | null = null;
  let voices: readonly SpeechSynthesisVoice[] = [];

  const refreshVoices = () => {
    if ('speechSynthesis' in window) voices = window.speechSynthesis.getVoices();
  };
  if ('speechSynthesis' in window) {
    refreshVoices();
    window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
  }

  const bufferChannel = (): Channel => {
    let source: AudioBufferSourceNode | null = null;
    let settle: ((ok: boolean) => void) | null = null;
    return {
      prime: () => undefined,
      play(key, onStart) {
        const buffer = buffers.get(key);
        if (!context || !gain || context.state !== 'running' || !buffer) {
          return Promise.resolve(false);
        }
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        source = node;
        return new Promise<boolean>((resolve) => {
          settle = resolve;
          node.onended = () => {
            if (source === node) source = null;
            resolve(true);
          };
          node.start();
          onStart();
        });
      },
      stop() {
        const node = source;
        source = null;
        settle?.(false);
        settle = null;
        if (node) {
          node.onended = null;
          node.stop();
        }
      },
    };
  };

  const elementChannel = (): Channel => {
    const element = new Audio();
    element.preload = 'auto';
    let settle: ((ok: boolean) => void) | null = null;
    let started: (() => void) | null = null;
    const finish = (ok: boolean) => {
      const done = settle;
      settle = null;
      started = null;
      done?.(ok);
    };
    element.addEventListener('playing', () => started?.());
    element.addEventListener('ended', () => finish(true));
    element.addEventListener('error', () => finish(false));
    return {
      prime() {
        element.src = silentWavUrl();
        element.play().catch(() => undefined);
      },
      play(key, onStart) {
        if (!available.has(key)) return Promise.resolve(false);
        finish(false);
        return new Promise<boolean>((resolve) => {
          settle = resolve;
          started = onStart;
          element.src = clipUrl(base, key);
          element.play().catch(() => finish(false));
        });
      },
      stop() {
        element.pause();
        finish(false);
      },
    };
  };

  let voiceChannel: Channel | null = null;
  let beepChannel: Channel | null = null;
  const localeLoads = new Map<LocaleCode, Promise<void>>();

  const loadManifest = () => {
    manifestLoad ??= fetch(`${base}audio/manifest.json`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        const parsed = AudioManifest.safeParse(body);
        manifest = parsed.success ? parsed.data : null;
        return manifest;
      })
      .catch(() => null);
    return manifestLoad;
  };

  const loadLocale = (target: LocaleCode): Promise<void> => {
    const existing = localeLoads.get(target);
    if (existing) return existing;
    const pending = (async () => {
      const loaded = await loadManifest();
      if (!loaded) {
        localeLoads.delete(target);
        return;
      }
      const keys = keysFor(loaded, target);
      if (useElements) {
        for (const key of keys) available.add(key);
        return;
      }
      const pendingKeys = keys.filter((key) => !buffers.has(key));
      const workers = [0, 1].map(async () => {
        while (pendingKeys.length > 0) {
          const key = pendingKeys.shift();
          if (key === undefined) return;
          try {
            const response = await fetch(clipUrl(base, key));
            if (!response.ok || !context) continue;
            buffers.set(key, await context.decodeAudioData(await response.arrayBuffer()));
          } catch {
            // A clip that fails to decode falls back to speech when it is needed.
          }
        }
      });
      await Promise.all(workers);
    })();
    localeLoads.set(target, pending);
    return pending;
  };

  const speak = (text: string, onStart: () => void, mine: number) =>
    new Promise<void>((resolve) => {
      if (!('speechSynthesis' in window) || !text) return resolve();
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = locale;
      refreshVoices();
      const voice = selectSpeechVoice(voices, locale);
      if (voice) utterance.voice = voice;
      utterance.rate = locale === 'hi-IN' ? 0.92 : 0.96;
      utterance.onstart = onStart;
      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      if (mine !== token) return resolve();
      window.speechSynthesis.speak(utterance);
    });

  const stopVoice = () => {
    token += 1;
    voiceChannel?.stop();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    playing = null;
  };

  const setBeepInterval = (ms: number | null) => {
    if (ms === beepMs) return;
    clearInterval(beep);
    beepMs = ms;
    if (ms === null) return;
    beep = setInterval(() => {
      if (playing === null) void beepChannel?.play(toneKey('beep' satisfies ToneName), () => {});
    }, ms);
  };

  const run = async (request: AudioRequest, mine: number) => {
    let started = false;
    const markStart = () => {
      if (started) return;
      started = true;
      request.onStart?.(Date.now());
    };
    const channel = voiceChannel;
    if (request.tone && channel) {
      await channel.play(toneKey(request.tone), markStart);
      if (mine !== token) return;
    }
    // Kiara clips must finish decoding before a missing buffer is treated as a fallback.
    await loadLocale(locale);
    if (mine !== token) return;
    const played =
      channel !== null && (await channel.play(clipKey(locale, request.clipId), markStart));
    if (mine !== token) return;
    if (!played) await speak(resolveClipText(locale, request.clipId), markStart, mine);
    if (mine === token) {
      playing = null;
      const next = waiting;
      waiting = null;
      if (next) play(next);
    }
  };

  const play = (request: AudioRequest) => {
    if (request.beepIntervalMs !== undefined) setBeepInterval(request.beepIntervalMs);
    if (!mayInterrupt(playing, request.priority)) {
      if (preferWaiting(waiting?.priority ?? null, request.priority)) waiting = request;
      return;
    }
    waiting = null;
    stopVoice();
    playing = request.priority;
    void run(request, token);
  };

  return {
    unlock() {
      try {
        refreshVoices();
        const nav: NavigatorWithSession = navigator;
        if (nav.audioSession) nav.audioSession.type = 'playback';
        context ??= new AudioContext();
        if (!gain) {
          gain = context.createGain();
          gain.connect(context.destination);
        }
        const resumed = context.resume();
        const silence = context.createBuffer(
          1,
          Math.ceil((context.sampleRate * config.audio.unlockSilenceMs) / 1000),
          context.sampleRate,
        );
        const source = context.createBufferSource();
        source.buffer = silence;
        source.connect(gain);
        source.start();
        voiceChannel ??= useElements ? elementChannel() : bufferChannel();
        beepChannel ??= useElements ? elementChannel() : bufferChannel();
        voiceChannel.prime();
        beepChannel.prime();
        void loadLocale(locale);
        return resumed.then(
          () => ({ unlocked: true }),
          () => ({ unlocked: false }),
        );
      } catch {
        return Promise.resolve({ unlocked: false });
      }
    },
    setLocale(next) {
      locale = next;
      if (context) void loadLocale(next);
    },
    play,
    setBeepInterval,
    stopAll() {
      waiting = null;
      setBeepInterval(null);
      beepChannel?.stop();
      stopVoice();
    },
  };
}
