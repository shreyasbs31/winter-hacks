import { TimeResponse, VisibilityResponse, config, type StageConfig } from '@kohra/core/contracts';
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
          const key = 'kohra-drive-tab';
          const tabId = crypto.randomUUID();
          const now = Date.now();
          try {
            const raw = localStorage.getItem(key);
            if (raw) {
              const parsed: unknown = JSON.parse(raw);
              if (
                typeof parsed === 'object' &&
                parsed !== null &&
                'id' in parsed &&
                'at' in parsed &&
                typeof parsed.id === 'string' &&
                typeof parsed.at === 'number' &&
                now - parsed.at < 5000 &&
                parsed.id !== tabId
              ) {
                resolve(unavailable);
                return;
              }
            }
            const beat = (): void => {
              localStorage.setItem(key, JSON.stringify({ id: tabId, at: Date.now() }));
            };
            beat();
            const timer = window.setInterval(beat, 2000);
            resolve({
              acquired: true,
              release: () => {
                window.clearInterval(timer);
                const current = localStorage.getItem(key);
                if (current && current.includes(tabId)) localStorage.removeItem(key);
              },
            });
          } catch {
            resolve({ acquired: true, release: () => undefined });
          }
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
  downloadJson(filename, value) {
    const blob = new Blob([`${JSON.stringify(value)}\n`], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

export function createClockAdapter(stage: StageConfig): ClockPort {
  let offset = 0;
  return {
    nowMs: Date.now,
    toServerMs: (at) => Math.max(0, Math.round(at + offset)),
    offsetMs: () => offset,
    restoreOffset(next) {
      if (Number.isFinite(next)) offset = next;
    },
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

/** TD 4 S5: phones round to the 0.1° cell so CloudFront can cache the response. */
export function roundCell(value: number, cellDeg: number = config.vis.cellDeg): number {
  return Number((Math.round(value / cellDeg) * cellDeg).toFixed(1));
}

/** Cache key form: always one decimal place, so `77` and `77.0` are the same CloudFront object. */
export function cellQueryValue(value: number, cellDeg: number = config.vis.cellDeg): string {
  return roundCell(value, cellDeg).toFixed(1);
}

export function createVisibilityAdapter(stage: StageConfig): VisibilityPort {
  return {
    async fetchVisibility(pos) {
      if (!stage.visibilityApiDomain) return null;
      try {
        const query = new URLSearchParams({
          lat: cellQueryValue(pos.lat),
          lon: cellQueryValue(pos.lon),
        });
        const response = await fetch(`/api/v1/visibility?${query}`, { cache: 'no-store' });
        if (!response.ok) return null;
        const value = VisibilityResponse.parse(await response.json());
        return {
          visM: value.now.vis,
          fetchedAtMs: Date.now(),
          fromCache: value.source === 'cache',
        };
      } catch {
        return null;
      }
    },
  };
}
