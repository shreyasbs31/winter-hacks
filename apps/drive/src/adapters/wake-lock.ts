import type { WakeLockPort } from '../engine';

export function createWakeLockAdapter(): WakeLockPort {
  let lock: WakeLockSentinel | undefined;
  let video: HTMLVideoElement | undefined;
  let generation = 0;
  return {
    async acquire() {
      const attempt = ++generation;
      if (lock && !lock.released) return { active: true, fallback: false };
      try {
        if (navigator.wakeLock) {
          const next = await navigator.wakeLock.request('screen');
          if (attempt !== generation) {
            await next.release();
            return { active: false, fallback: false };
          }
          lock = next;
          video?.pause();
          video?.remove();
          video = undefined;
          return { active: true, fallback: false };
        }
      } catch {
        if (attempt !== generation) return { active: false, fallback: false };
      }
      if (!video) {
        video = document.createElement('video');
        video.src = '/wake.mp4';
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.className = 'wake-video';
        video.setAttribute('aria-hidden', 'true');
        document.body.append(video);
      }
      try {
        await video.play();
        return { active: true, fallback: true };
      } catch {
        return { active: false, fallback: true };
      }
    },
    async release() {
      generation += 1;
      video?.pause();
      video?.remove();
      video = undefined;
      const previous = lock;
      lock = undefined;
      await previous?.release();
    },
    isFallbackActive: () => video !== undefined,
  };
}
