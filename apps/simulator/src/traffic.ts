import { config, type VehicleProfile } from '@kohra/core/contracts';
import { kmhToMs } from '@kohra/core/physics';
import { idmParams } from './idm';
import type { Rng } from './rng';

export type SimStatus = 'DRIVING' | 'ALERTED' | 'STOPPED' | 'CRASHED';

export interface Vehicle {
  i: number;
  lane: 1 | -1;
  profile: VehicleProfile;
  equipped: boolean;
  sM: number;
  speedMs: number;
  accelMs2: number;
  crashed: boolean;
  triggerLead: boolean;
  alertedAtS: number | null;
  kohraActiveAtS: number | null;
  firstAlertAtS: number | null;
  firstAlertDistM: number | null;
  firstAlertSpeedMs: number | null;
  stoppedSafely: boolean;
  status: SimStatus;
}

export interface PerceivedLeader {
  readonly gapM: number;
  readonly speedMs: number;
}

export function spawnLane(opts: {
  readonly count: number;
  readonly lane: 1 | -1;
  readonly rng: Rng;
  readonly adoptionPct: number;
  readonly leadIsHeavy: boolean;
  readonly startSM: number;
  readonly reverse?: boolean;
}): Vehicle[] {
  const vehicles: Vehicle[] = [];
  const heavyTarget = Math.round(opts.count * config.sim.heavyShare);
  let heavies = 0;
  let s = opts.startSM;

  for (let n = 0; n < opts.count; n += 1) {
    const i = opts.reverse ? opts.count + n : n;
    let profile: VehicleProfile = 'CAR';
    if (n === 0 && opts.leadIsHeavy) {
      profile = 'HEAVY';
      heavies += 1;
    } else if (heavies < heavyTarget && opts.rng.next() < config.sim.heavyShare * 1.4) {
      profile = 'HEAVY';
      heavies += 1;
    }
    const speedKmh = opts.rng.uniform(config.sim.startSpeedMinKmh, config.sim.startSpeedMaxKmh);
    const speedMs = kmhToMs(speedKmh);
    const equipped = opts.rng.next() * 100 < opts.adoptionPct;
    vehicles.push({
      i,
      lane: opts.lane,
      profile,
      equipped,
      sM: s,
      speedMs,
      accelMs2: 0,
      crashed: false,
      triggerLead: n === 0 && opts.leadIsHeavy,
      alertedAtS: null,
      kohraActiveAtS: null,
      firstAlertAtS: null,
      firstAlertDistM: null,
      firstAlertSpeedMs: null,
      stoppedSafely: false,
      status: 'DRIVING',
    });
    const headwayS = opts.rng.uniform(config.sim.headwayMinS, config.sim.headwayMaxS);
    const gap = Math.max(config.sim.minGapM, speedMs * headwayS);
    s -= gap;
  }

  while (heavies < heavyTarget) {
    const candidate = vehicles.find((v, idx) => idx > 0 && v.profile === 'CAR');
    if (!candidate) break;
    candidate.profile = 'HEAVY';
    heavies += 1;
  }
  return vehicles;
}

export function leaderOf(vehicles: readonly Vehicle[], index: number): Vehicle | null {
  return vehicles[index - 1] ?? null;
}

export function desiredMs(vehicle: Vehicle): number {
  return idmParams(vehicle.profile).desiredMs;
}
