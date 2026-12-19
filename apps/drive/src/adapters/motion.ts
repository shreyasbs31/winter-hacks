import { config } from '@kohra/core/contracts';
import type { MotionPort, RawMotionSample } from '../engine';

function motionConstructor():
  | (typeof DeviceMotionEvent & {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    })
  | null {
  if (typeof DeviceMotionEvent === 'undefined') return null;
  return DeviceMotionEvent;
}

export function createMotionAdapter(): MotionPort {
  return {
    isSupported() {
      return typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
    },

    requestPermission() {
      const dme = motionConstructor();
      if (dme && 'requestPermission' in dme && typeof dme.requestPermission === 'function') {
        return dme.requestPermission().then(
          (res) => ({ granted: res === 'granted' }),
          () => ({ granted: false }),
        );
      }
      return Promise.resolve({
        granted: typeof window !== 'undefined' && 'DeviceMotionEvent' in window,
      });
    },

    subscribe(onSample) {
      if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
        return () => undefined;
      }

      const minStepMs = Math.round(1000 / config.motion.hz);
      let lastSentAt = 0;

      const listener = (ev: DeviceMotionEvent): void => {
        const now = Date.now();
        if (now - lastSentAt < minStepMs) return;
        lastSentAt = now;

        const acc = ev.accelerationIncludingGravity;
        const rot = ev.rotationRate;
        const sample: RawMotionSample = {
          axMs2: acc?.x ?? 0,
          ayMs2: acc?.y ?? 0,
          azMs2: acc?.z ?? 9.81,
          gxDegS: rot?.alpha ?? 0,
          gyDegS: rot?.beta ?? 0,
          gzDegS: rot?.gamma ?? 0,
          tMs: now,
        };
        onSample(sample);
      };

      window.addEventListener('devicemotion', listener);
      return () => {
        window.removeEventListener('devicemotion', listener);
      };
    },
  };
}
