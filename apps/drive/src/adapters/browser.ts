import { config, type StageConfig } from '@kohra/core/contracts';
import { z } from 'zod';
import type {
  ClockPort,
  DebugConsolePort,
  LifecyclePort,
  NetworkPort,
  SosPort,
  VisibilityPort,
} from '../engine';
import { encodeGeohash5, neighbors9 } from './geohash';

export function createLifecycleAdapter(): LifecyclePort {
  return {
    isVisible: () => document.visibilityState === 'visible',
    onVisibilityChange(handler) {
      const listener = () => handler(document.visibilityState === 'visible');
      document.addEventListener('visibilitychange', listener);
      return () => document.removeEventListener('visibilitychange', listener);
    },
    onPageHide(handler) {
      window.addEventListener('pagehide', handler);
      return () => window.removeEventListener('pagehide', handler);
    },
    acquireTabLock() {
      return new Promise((resolve) => {
        const unavailable = { acquired: false, release: () => undefined };
        if (!navigator.locks) {
          resolve({ ...unavailable, acquired: true });
          return;
        }
        void navigator.locks
          .request('kohra-drive', { ifAvailable: true }, (lock) => {
            if (!lock) return resolve(unavailable);
            return new Promise<void>((release) => resolve({ acquired: true, release }));
          })
          .catch(() => resolve(unavailable));
      });
    },
  };
}

export const networkAdapter: NetworkPort = {
  isOnline: () => navigator.onLine,
  onChange(handler) {
    const listener = () => handler(navigator.onLine);
    window.addEventListener('online', listener);
    window.addEventListener('offline', listener);
    return () => {
      window.removeEventListener('online', listener);
      window.removeEventListener('offline', listener);
    };
  },
};

export const sosAdapter: SosPort = {
  buildTelHref: () => 'tel:112',
  buildSmsHref(contacts, body) {
    const ios =
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return `sms:${contacts.join(',')}${ios ? '&' : '?'}body=${encodeURIComponent(body)}`;
  },
  openExternalHref: (href) => {
    window.location.href = href;
  },
  async shareLocation(data) {
    if (!navigator.share) return false;
    try {
      await navigator.share(data);
      return true;
    } catch {
      return false;
    }
  },
};

export const debugAdapter: DebugConsolePort = {
  async loadEruda() {
    (await import('eruda')).default.init();
  },
  isReducedMotion: () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  onReducedMotionChange(handler) {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const listener = () => handler(query.matches);
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  },
  geohash5: encodeGeohash5,
  neighbors9,
};

const TimeResponse = z.object({ now: z.number().nonnegative() });
const VisibilityResponse = z.object({ now: z.object({ vis: z.number().nonnegative() }) });

export function createClockAdapter(stage: StageConfig): ClockPort {
  let offset = 0;
  return {
    nowMs: Date.now,
    toServerMs: (at) => Math.max(0, Math.round(at + offset)),
    offsetMs: () => offset,
    async refreshOffset() {
      if (!stage.visibilityApiDomain) return offset;
      const samples: number[] = [];
      for (let i = 0; i < config.clock.offsetCalls; i += 1) {
        try {
          const sent = Date.now();
          const response = await fetch('/api/v1/time', { cache: 'no-store' });
          const received = Date.now();
          if (!response.ok) continue;
          const { now } = TimeResponse.parse(await response.json());
          samples.push(now - (sent + received) / 2);
        } catch {
          // Keep the previous correction if the time endpoint is unavailable.
        }
      }
      samples.sort((a, b) => a - b);
      offset = samples[Math.floor(samples.length / 2)] ?? offset;
      return offset;
    },
    nudgeFromServerTs(serverTsMs) {
      const next = serverTsMs - Date.now();
      if (Math.abs(next - offset) > config.clock.offsetNudgeMs) offset = next;
    },
  };
}

export function createVisibilityAdapter(stage: StageConfig): VisibilityPort {
  return {
    async fetchVisibility(pos) {
      if (!stage.visibilityApiDomain) return null;
      try {
        const query = new URLSearchParams({ lat: String(pos.lat), lon: String(pos.lon) });
        const response = await fetch(`/api/v1/visibility?${query}`);
        if (!response.ok) return null;
        const value = VisibilityResponse.parse(await response.json());
        return { visM: value.now.vis, fetchedAtMs: Date.now(), fromCache: false };
      } catch {
        return null;
      }
    },
  };
}
