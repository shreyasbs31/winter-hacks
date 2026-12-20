import { config, type RoadTile } from '@kohra/core/contracts';
import type { LocationPort, RawGpsFix, RawMotionSample } from '../engine';
import { decodePolyline6, segmentBearingDeg, segmentDistanceM } from './polyline6';

interface CumulativePoint {
  readonly lat: number;
  readonly lon: number;
  readonly distM: number;
}

function buildRoutePoints(tile: RoadTile, wayId: number): readonly CumulativePoint[] {
  const way = tile.ways.find((w) => w.id === wayId);
  if (!way) return [];
  const raw = decodePolyline6(way.g);
  const ordered = way.o === -1 ? [...raw].reverse() : raw;
  const first = ordered[0];
  if (!first) return [];

  const result: CumulativePoint[] = [{ lat: first.lat, lon: first.lon, distM: 0 }];
  let total = 0;
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1];
    const curr = ordered[i];
    if (!prev || !curr) continue;
    total += segmentDistanceM(prev, curr);
    result.push({ lat: curr.lat, lon: curr.lon, distM: total });
  }
  return result;
}

/** Unix-epoch milliseconds. Safari can hand back a high-res timer or a cached stamp. */
export function gpsFixTimeMs(timestamp: number, receivedAtMs: number): number {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return receivedAtMs;
  // DOMHighResTimeStamp is milliseconds since navigation start, not Unix epoch.
  if (timestamp < 1_000_000_000_000) return receivedAtMs;
  return timestamp;
}

function interpolateAlongRoute(
  points: readonly CumulativePoint[],
  distM: number,
): { readonly lat: number; readonly lon: number; readonly headingDeg: number } | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  if (points.length === 1) {
    return { lat: first.lat, lon: first.lon, headingDeg: 0 };
  }
  const clamped = Math.max(0, Math.min(last.distM, distM));
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    if (clamped <= b.distM || i === points.length - 1) {
      const span = b.distM - a.distM;
      const frac = span > 0 ? (clamped - a.distM) / span : 0;
      return {
        lat: a.lat + (b.lat - a.lat) * frac,
        lon: a.lon + (b.lon - a.lon) * frac,
        headingDeg: segmentBearingDeg(a, b),
      };
    }
  }
  return { lat: last.lat, lon: last.lon, headingDeg: 0 };
}

export function createLocationAdapter(): LocationPort {
  let replayGpsTimer: ReturnType<typeof setInterval> | null = null;
  let replayMotionTimer: ReturnType<typeof setInterval> | null = null;
  let replaying = false;

  const stopRouteReplay = (): void => {
    replaying = false;
    if (replayGpsTimer) {
      clearInterval(replayGpsTimer);
      replayGpsTimer = null;
    }
    if (replayMotionTimer) {
      clearInterval(replayMotionTimer);
      replayMotionTimer = null;
    }
  };

  return {
    watch(onFix, onError) {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        onError(true, 'Geolocation is not supported in this browser.');
        return () => undefined;
      }

      let watchId: number | null = null;
      let stopped = false;

      const startWatch = (): void => {
        if (stopped) return;
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (replaying || stopped) return;
            const receivedAtMs = Date.now();
            const rawSpeed = pos.coords.speed;
            const rawHdg = pos.coords.heading;
            onFix({
              lat: pos.coords.latitude,
              lon: pos.coords.longitude,
              accM: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 10,
              speedMs: rawSpeed !== null && Number.isFinite(rawSpeed) ? rawSpeed : null,
              headingDeg: rawHdg !== null && Number.isFinite(rawHdg) ? rawHdg : null,
              tMs: gpsFixTimeMs(pos.timestamp, receivedAtMs),
              sim: false,
            });
          },
          (err) => {
            if (replaying || stopped) return;
            if (err.code === 1) {
              onError(true, err.message);
              return;
            }
            // iPhone Safari can stall a watch after a timeout. Restart it; do not treat this as a denial.
            if (err.code !== 3) return;
            if (watchId !== null) {
              navigator.geolocation.clearWatch(watchId);
              watchId = null;
            }
            startWatch();
          },
          {
            enableHighAccuracy: true,
            maximumAge: 0,
            timeout: config.gps.timeoutMs,
          },
        );
      };

      startWatch();

      return () => {
        stopped = true;
        if (watchId !== null) {
          navigator.geolocation.clearWatch(watchId);
          watchId = null;
        }
      };
    },

    startRouteReplay(opts) {
      const route = buildRoutePoints(opts.tile, opts.wayId);
      const last = route[route.length - 1];
      if (!last || last.distM <= 0 || !Number.isFinite(opts.speedKmh) || opts.speedKmh <= 0) {
        return false;
      }

      stopRouteReplay();
      replaying = true;
      const startMs = Date.now();
      const brakeMs2 = config.phys.brakeMs2[opts.profile];
      const cruiseMs = Math.min(opts.speedKmh / 3.6, Math.sqrt(2 * brakeMs2 * last.distM));
      const brakeS = cruiseMs / brakeMs2;
      const cruiseM = Math.max(0, last.distM - (cruiseMs * brakeS) / 2);
      const cruiseS = cruiseM / cruiseMs;

      const motionAt = (nowMs: number) => {
        const elapsedS = Math.max(0, (nowMs - startMs) / 1000);
        const decelS = Math.min(brakeS, Math.max(0, elapsedS - cruiseS));
        return {
          distM: Math.min(
            last.distM,
            Math.min(elapsedS, cruiseS) * cruiseMs + decelS * (cruiseMs - (brakeMs2 * decelS) / 2),
          ),
          speedMs: Math.max(0, cruiseMs - brakeMs2 * decelS),
          accelMs2: elapsedS >= cruiseS && decelS < brakeS ? -brakeMs2 : 0,
        };
      };

      const emitFix = (): void => {
        const tMs = Date.now();
        const { distM, speedMs } = motionAt(tMs);
        const pt = interpolateAlongRoute(route, distM);
        if (!pt) return;
        const fix: RawGpsFix = {
          lat: pt.lat,
          lon: pt.lon,
          accM: 5,
          speedMs,
          headingDeg: pt.headingDeg,
          tMs,
          sim: true,
        };
        opts.onFix(fix);
      };

      emitFix();
      replayGpsTimer = setInterval(emitFix, config.gps.intervalMs);

      const motionStepMs = Math.round(1000 / config.motion.hz);
      replayMotionTimer = setInterval(() => {
        const tMs = Date.now();
        const sample: RawMotionSample = {
          axMs2: motionAt(tMs).accelMs2,
          ayMs2: 0,
          azMs2: 9.81,
          gxDegS: 0,
          gyDegS: 0,
          gzDegS: 0,
          tMs,
        };
        opts.onMotion(sample);
      }, motionStepMs);
      return true;
    },

    stopRouteReplay,

    isReplaying() {
      return replaying;
    },
  };
}
