import {
  config,
  type Ack,
  type Event,
  type RoadTile,
  type SimVehicle,
} from '@kohra/core/contracts';
import { collideIfGapClosed } from './collision';
import { createVirtualDevice, type DeviceAlert, type VirtualDevice } from './device';
import { createInProcessBus, type InProcessBus } from './bus';
import { stoppingDistanceM } from '@kohra/core/physics';
import {
  idmAcceleration,
  idmParams,
  kohraAcceleration,
  kohraTargetSpeedMs,
  reactionS,
} from './idm';
import {
  buildRoadChain,
  chainOrigin,
  poseOnChain,
  reverseHeading,
  startAlongM,
  type RoadChain,
} from './road';
import { createRng, type Rng } from './rng';
import type { Scenario } from './scenario';
import { spawnLane, type Vehicle } from './traffic';

const PHYS_DT_S = 0.05;
const SIM_EPOCH_MS = 1_766_030_400_000;

export interface CollisionRecord {
  readonly tS: number;
  readonly follower: number;
  readonly leader: number;
  readonly impactMs: number;
}

export interface RunResult {
  readonly scenario: string;
  readonly seed: number;
  readonly adoption: number;
  readonly kohra: boolean;
  readonly collisions: number;
  readonly impactSpeedsMs: readonly number[];
  readonly stoppedSafely: number;
  readonly warningLeadTimesS: readonly number[];
  readonly alertLatenciesMs: readonly number[];
  readonly unexpectedStopAlerts: number;
  readonly oppositeAlerts: number;
  readonly sameDirAlerts: number;
  readonly clusterCount: number;
  readonly eventsSimFlagged: boolean;
  readonly vehicles: readonly Vehicle[];
  readonly collisionsDetail: readonly CollisionRecord[];
  readonly chain: RoadChain;
  readonly events: readonly Event[];
}

export interface LiveTransport {
  readonly stage: string;
  publishEvent(event: Event, vehicleIndex: number): Promise<void>;
  publishAck(ack: Ack, vehicleIndex: number): Promise<void>;
}

interface Sighting {
  readonly tS: number;
  readonly gapM: number;
  readonly speedMs: number;
}

interface LaneWorld {
  readonly chain: RoadChain;
  vehicles: Vehicle[];
  readonly devices: Map<number, VirtualDevice>;
  readonly sightings: Map<number, Sighting[]>;
  readonly lightSightings: Map<number, Sighting[]>;
}

function delayedSighting(
  history: readonly Sighting[] | undefined,
  tS: number,
  delayS: number,
): Sighting | null {
  if (!history || history.length === 0) return null;
  const target = tS - delayS;
  if (target < history[0]!.tS - 1e-9) return history[0]!;
  let best: Sighting | null = null;
  for (const row of history) {
    if (row.tS <= target + 1e-9) best = row;
    else break;
  }
  return best;
}

function rememberSighting(history: Sighting[], row: Sighting, keepS: number): void {
  history.push(row);
  const cutoff = row.tS - keepS;
  while (history.length > 0 && history[0]!.tS < cutoff) history.shift();
}

/** Seed spawn sightings so reaction delay looks back at the initial gap (TD 13.2). */
function seedLaneSightings(lane: LaneWorld): void {
  const vehicles = lane.vehicles;
  for (let i = 1; i < vehicles.length; i += 1) {
    const vehicle = vehicles[i];
    const leader = vehicles[i - 1];
    if (!vehicle || !leader) continue;
    const delayS = reactionS(vehicle.profile);
    const row = { gapM: leader.sM - vehicle.sM, speedMs: leader.speedMs };
    lane.sightings.set(vehicle.i, [
      { tS: -delayS, ...row },
      { tS: 0, ...row },
    ]);
  }
}

/** Seed spawn light sightings so the lead vehicle already sees a red signal (TD 13.2). */
function seedLaneLightSightings(
  lane: LaneWorld,
  scenario: Scenario,
  signalAlongM: readonly number[],
): void {
  for (const vehicle of lane.vehicles) {
    const lightSM = redLightObstacleSM(scenario, signalAlongM, vehicle.sM, 0);
    if (lightSM === null) continue;
    const delayS = reactionS(vehicle.profile);
    const row = { gapM: lightSM - vehicle.sM, speedMs: 0 };
    lane.lightSightings.set(vehicle.i, [
      { tS: -delayS, ...row },
      { tS: 0, ...row },
    ]);
  }
}

function redLightObstacleSM(
  scenario: Scenario,
  signalAlongM: readonly number[],
  vehicleSM: number,
  tS: number,
): number | null {
  if (scenario.trigger !== 'red-lights') return null;
  const cycle = scenario.lightCycleS;
  const red = scenario.lightRedS;
  const phase = ((tS % cycle) + cycle) % cycle;
  if (phase >= red) return null;
  for (const along of signalAlongM) {
    if (along > vehicleSM + 0.5) return along;
  }
  return null;
}

function signalAlongPath(chain: RoadChain, tiles: readonly RoadTile[]): number[] {
  const along: number[] = [];
  for (const tile of tiles) {
    for (const stop of tile.stops) {
      if (stop.k !== 'sig') continue;
      const proj = chain.index.projectOnPath(chain.path, { lat: stop.lat, lon: stop.lon });
      if (proj && proj.alongM > 0) along.push(proj.alongM);
    }
  }
  return [...new Set(along.map((v) => Math.round(v * 10) / 10))].sort((a, b) => a - b);
}

function applyTrigger(vehicle: Vehicle, tS: number, scenario: Scenario): number | null {
  if (!vehicle.triggerLead) return null;
  if (scenario.trigger !== 'lead-stop' && scenario.trigger !== 'two-way-stop') return null;
  if (tS < config.sim.triggerS) return null;
  if (vehicle.speedMs <= 0) {
    vehicle.speedMs = 0;
    return 0;
  }
  return -config.sim.triggerBrakeMs2;
}

function integrateLane(
  lane: LaneWorld,
  tS: number,
  dtS: number,
  scenario: Scenario,
  visibilityM: number,
  collisions: CollisionRecord[],
  signalAlongM: readonly number[],
): void {
  const vehicles = lane.vehicles;

  for (let i = 0; i < vehicles.length; i += 1) {
    const vehicle = vehicles[i];
    if (!vehicle || vehicle.crashed) continue;
    const leader = vehicles[i - 1];
    if (leader) {
      const history = lane.sightings.get(vehicle.i) ?? [];
      rememberSighting(
        history,
        { tS, gapM: leader.sM - vehicle.sM, speedMs: leader.speedMs },
        reactionS(vehicle.profile) + 1,
      );
      lane.sightings.set(vehicle.i, history);
    }
    const lightSM = redLightObstacleSM(scenario, signalAlongM, vehicle.sM, tS);
    if (lightSM !== null) {
      const lights = lane.lightSightings.get(vehicle.i) ?? [];
      rememberSighting(
        lights,
        { tS, gapM: lightSM - vehicle.sM, speedMs: 0 },
        reactionS(vehicle.profile) + 1,
      );
      lane.lightSightings.set(vehicle.i, lights);
    }
  }

  for (let i = 0; i < vehicles.length; i += 1) {
    const vehicle = vehicles[i];
    if (!vehicle) continue;
    if (vehicle.crashed) {
      vehicle.speedMs = 0;
      vehicle.accelMs2 = 0;
      vehicle.status = 'CRASHED';
      continue;
    }

    const triggerAcc = applyTrigger(vehicle, tS, scenario);
    if (triggerAcc !== null) {
      vehicle.accelMs2 = triggerAcc;
    } else {
      const params = idmParams(vehicle.profile);
      const delayS = reactionS(vehicle.profile);
      const seen = delayedSighting(lane.sightings.get(vehicle.i), tS, delayS);
      const leader = vehicles[i - 1];
      let gap: number | null = null;
      let closing = 0;
      if (leader && seen && seen.gapM <= visibilityM) {
        gap = Math.max(0.05, leader.sM - vehicle.sM);
        closing = vehicle.speedMs - leader.speedMs;
      }
      const lightSM = redLightObstacleSM(scenario, signalAlongM, vehicle.sM, tS);
      const seenLight = delayedSighting(lane.lightSightings.get(vehicle.i), tS, delayS);
      if (lightSM !== null && seenLight && seenLight.gapM <= visibilityM) {
        const lightGap = lightSM - vehicle.sM;
        if (gap === null || lightGap < gap) {
          gap = Math.max(0.05, lightGap);
          closing = vehicle.speedMs;
        }
      }
      let acc = idmAcceleration(vehicle.speedMs, params, gap, closing);
      if (scenario.trigger === 'red-lights') {
        acc = Math.max(acc, -config.sim.comfortBrakeMs2);
        if (lightSM !== null && seenLight) {
          const lightGap = lightSM - vehicle.sM;
          const needM =
            stoppingDistanceM(vehicle.speedMs, {
              reactionS: reactionS(vehicle.profile),
              brakeMs2: config.sim.comfortBrakeMs2,
            }) +
            config.sim.minGapM +
            vehicle.speedMs * reactionS(vehicle.profile);
          if (lightGap <= needM) acc = Math.min(acc, -config.sim.comfortBrakeMs2);
        }
      }
      if (vehicle.equipped && vehicle.kohraActiveAtS !== null && tS >= vehicle.kohraActiveAtS) {
        const device = lane.devices.get(vehicle.i);
        const alert = device?.currentAlert() ?? null;
        const distTail = alert ? alert.distM : visibilityM;
        const target = kohraTargetSpeedMs(visibilityM, distTail, vehicle.profile);
        const kohraAcc = kohraAcceleration(vehicle.speedMs, target, dtS);
        acc = Math.min(acc, kohraAcc);
        vehicle.status = 'ALERTED';
      }
      vehicle.accelMs2 = acc;
    }

    vehicle.speedMs = Math.max(0, vehicle.speedMs + vehicle.accelMs2 * dtS);
    vehicle.sM += vehicle.speedMs * dtS;
    if (vehicle.speedMs < 0.05) {
      vehicle.speedMs = 0;
      if (!vehicle.crashed) vehicle.status = vehicle.status === 'ALERTED' ? 'ALERTED' : 'STOPPED';
    } else if (vehicle.status !== 'ALERTED') {
      vehicle.status = 'DRIVING';
    }
  }

  for (let i = 1; i < vehicles.length; i += 1) {
    const follower = vehicles[i];
    const leader = vehicles[i - 1];
    if (!follower || !leader) continue;
    const hit = collideIfGapClosed(
      { sM: leader.sM, speedMs: leader.speedMs, crashed: leader.crashed },
      { sM: follower.sM, speedMs: follower.speedMs, crashed: follower.crashed },
    );
    if (!hit) continue;
    collisions.push({
      tS,
      follower: follower.i,
      leader: leader.i,
      impactMs: hit.impactMs,
    });
    follower.crashed = true;
    follower.speedMs = 0;
    follower.accelMs2 = 0;
    follower.sM = leader.sM;
    follower.status = 'CRASHED';
  }
}

function maybeHearAlert(vehicle: Vehicle, alert: DeviceAlert | null, tS: number): void {
  if (!alert) return;
  if (vehicle.firstAlertAtS === null) {
    vehicle.firstAlertAtS = tS;
    vehicle.firstAlertDistM = alert.distM;
    vehicle.firstAlertSpeedMs = vehicle.speedMs;
  }
  if (vehicle.alertedAtS === null) {
    vehicle.alertedAtS = tS;
    vehicle.kohraActiveAtS = tS + reactionS(vehicle.profile);
  }
}

export async function runWorld(opts: {
  readonly scenario: Scenario;
  readonly tiles: readonly RoadTile[];
  readonly seed: number;
  readonly adoption: number;
  readonly kohra: boolean;
  readonly realtime?: boolean;
  readonly live?: LiveTransport;
  readonly shouldStop?: () => boolean;
  readonly onReady?: (
    devices: ReadonlyMap<number, VirtualDevice>,
    lanes: readonly { readonly chain: RoadChain; readonly vehicles: readonly Vehicle[] }[],
  ) => Promise<void>;
  readonly onFrame?: (
    tS: number,
    vehicles: readonly Vehicle[],
    chain: RoadChain,
    lanes: readonly { readonly chain: RoadChain; readonly vehicles: readonly Vehicle[] }[],
  ) => void;
}): Promise<RunResult> {
  const rng: Rng = createRng(opts.seed);
  const adoption = opts.kohra ? opts.adoption : 0;
  const origin = chainOrigin(opts.scenario, opts.scenario.headingDeg, opts.tiles);
  const forward = buildRoadChain(opts.tiles, origin, opts.scenario.headingDeg);
  const reverse =
    opts.scenario.reverseVehicles > 0
      ? buildRoadChain(
          opts.tiles,
          poseOnChain(forward, Math.min(forward.path.totalLengthM - 50, 2800)),
          reverseHeading(opts.scenario.headingDeg),
        )
      : null;

  const startSM = startAlongM(forward, opts.scenario);
  const forwardVehicles = spawnLane({
    count: opts.scenario.vehicles,
    lane: 1,
    rng,
    adoptionPct: adoption,
    leadIsHeavy: opts.scenario.trigger !== 'red-lights',
    startSM,
  }).map((vehicle) => {
    vehicle.sM = Math.max(0, vehicle.sM);
    return vehicle;
  });
  const reverseVehicles =
    reverse && opts.scenario.reverseVehicles > 0
      ? spawnLane({
          count: opts.scenario.reverseVehicles,
          lane: -1,
          rng,
          adoptionPct: adoption,
          leadIsHeavy: false,
          startSM: 400,
          reverse: true,
        })
      : [];

  const bus: InProcessBus = createInProcessBus(createRng(opts.seed ^ 0x9e3779b9));
  const lanes: LaneWorld[] = [
    {
      chain: forward,
      vehicles: forwardVehicles,
      devices: new Map(),
      sightings: new Map(),
      lightSightings: new Map(),
    },
  ];
  if (reverse) {
    lanes.push({
      chain: reverse,
      vehicles: reverseVehicles,
      devices: new Map(),
      sightings: new Map(),
      lightSightings: new Map(),
    });
  }

  const allDevices: VirtualDevice[] = [];
  for (const lane of lanes) {
    for (const vehicle of lane.vehicles) {
      if (!vehicle.equipped) continue;
      const device = createVirtualDevice({
        vehicleIndex: vehicle.i,
        profile: vehicle.profile,
        tiles: opts.tiles,
        seed: opts.seed,
        stage: opts.live?.stage ?? 'local',
      });
      lane.devices.set(vehicle.i, device);
      allDevices.push(device);
    }
  }

  const collisions: CollisionRecord[] = [];
  const signalAlongM = signalAlongPath(forward, opts.tiles);
  for (const lane of lanes) {
    seedLaneSightings(lane);
    seedLaneLightSightings(lane, opts.scenario, signalAlongM);
  }
  const gpsEvery = config.gps.intervalMs / 1000;
  const motionDt = 1 / config.motion.hz;
  let nextGpsS = 0;
  let nextMotionS = 0;
  const durationS = opts.scenario.durationS;
  const steps = Math.round(durationS / PHYS_DT_S);
  let wallStartMs = Date.now();
  let epochMs = opts.realtime ? wallStartMs : SIM_EPOCH_MS;
  const liveEvents: Event[] = [];

  for (const lane of lanes) {
    for (const vehicle of lane.vehicles) {
      const device = lane.devices.get(vehicle.i);
      if (!device) continue;
      const pose = poseOnChain(lane.chain, Math.max(0, vehicle.sM));
      device.calibrate(epochMs, pose.lat, pose.lon, pose.headingDeg, rng);
    }
  }

  if (opts.onReady) {
    const ready = new Map<number, VirtualDevice>();
    for (const lane of lanes) {
      for (const [index, device] of lane.devices) ready.set(index, device);
    }
    await opts.onReady(ready, lanes);
    if (opts.realtime) {
      wallStartMs = Date.now();
      epochMs = wallStartMs;
      for (const lane of lanes) {
        for (const vehicle of lane.vehicles) {
          const device = lane.devices.get(vehicle.i);
          if (!device) continue;
          const pose = poseOnChain(lane.chain, Math.max(0, vehicle.sM));
          device.calibrate(epochMs, pose.lat, pose.lon, pose.headingDeg, rng);
        }
      }
    }
  }

  for (let step = 0; step <= steps; step += 1) {
    if (opts.shouldStop?.()) break;
    const tS = step * PHYS_DT_S;
    if (opts.realtime) {
      const waitMs = wallStartMs + tS * 1000 - Date.now();
      if (waitMs > 1) await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    const nowMs = epochMs + Math.round(tS * 1000);
    if (!opts.live) bus.advance(nowMs, allDevices);

    for (const lane of lanes) {
      integrateLane(
        lane,
        tS,
        PHYS_DT_S,
        opts.scenario,
        opts.scenario.visibilityM,
        collisions,
        signalAlongM,
      );
    }

    while (nextMotionS <= tS + 1e-9) {
      const motionMs = epochMs + Math.round(nextMotionS * 1000);
      for (const lane of lanes) {
        for (const vehicle of lane.vehicles) {
          const device = lane.devices.get(vehicle.i);
          if (!device) continue;
          device.pushMotion(motionMs, vehicle.accelMs2, vehicle.speedMs < 0.3);
        }
      }
      nextMotionS += motionDt;
    }

    if (tS + 1e-9 >= nextGpsS) {
      for (const lane of lanes) {
        for (const vehicle of lane.vehicles) {
          const device = lane.devices.get(vehicle.i);
          if (!device) continue;
          const pose = poseOnChain(
            lane.chain,
            Math.max(0, Math.min(lane.chain.path.totalLengthM, vehicle.sM)),
          );
          const result = device.pushGps({
            lat: pose.lat,
            lon: pose.lon,
            speedMs: vehicle.speedMs,
            headingDeg: pose.headingDeg,
            tMs: nowMs,
            rng,
            visibilityM: opts.scenario.visibilityM,
          });
          maybeHearAlert(vehicle, result.alert, tS);
          const did = `sim-${vehicle.i}`;
          for (const event of result.events) {
            liveEvents.push(event);
            if (opts.live) await opts.live.publishEvent(event, vehicle.i);
            else bus.publishEvent(event, did, nowMs);
          }
          if (result.ack) {
            if (opts.live) await opts.live.publishAck(result.ack, vehicle.i);
            else bus.publishAck(result.ack, did, nowMs);
          }
        }
      }
      nextGpsS += gpsEvery;
    }

    if (
      opts.onFrame &&
      Math.abs(tS * config.sim.frameHz - Math.round(tS * config.sim.frameHz)) < 1e-6
    ) {
      opts.onFrame(
        tS,
        lanes.flatMap((lane) => lane.vehicles),
        forward,
        lanes,
      );
    }
  }

  if (!opts.live) bus.advance(epochMs + Math.round(durationS * 1000) + 5000, allDevices);

  const metrics = bus.metrics();
  const events = opts.live ? liveEvents : metrics.events;
  const allVehicles = lanes.flatMap((lane) => lane.vehicles);
  for (const vehicle of allVehicles) {
    if (!vehicle.crashed && vehicle.speedMs < 1 && vehicle.firstAlertAtS !== null) {
      vehicle.stoppedSafely = true;
    }
  }

  const unexpectedStopAlerts = events.filter((event) => event.type === 'STOPPED').length;
  const oppositeAlerts = reverseVehicles.filter((v) => v.firstAlertAtS !== null).length;
  const sameDirAlerts = forwardVehicles.filter((v) => v.firstAlertAtS !== null).length;
  const warningLeadTimesS = allVehicles.flatMap((vehicle) => {
    if (vehicle.firstAlertAtS === null) return [];
    const distM = vehicle.firstAlertDistM;
    const speedMs = vehicle.firstAlertSpeedMs;
    if (distM === null || speedMs === null || speedMs <= 0) return [];
    return [distM / speedMs];
  });

  return {
    scenario: opts.scenario.id,
    seed: opts.seed,
    adoption,
    kohra: opts.kohra,
    collisions: collisions.length,
    impactSpeedsMs: collisions.map((c) => c.impactMs),
    stoppedSafely: allVehicles.filter((v) => v.stoppedSafely).length,
    warningLeadTimesS,
    alertLatenciesMs: metrics.latenciesMs,
    unexpectedStopAlerts,
    oppositeAlerts,
    sameDirAlerts,
    clusterCount: metrics.clusterCount,
    eventsSimFlagged: events.every((event) => event.flags.sim === true),
    vehicles: allVehicles,
    collisionsDetail: collisions,
    chain: forward,
    events,
  };
}

export function simFrames(
  vehicles: readonly Vehicle[],
  chain: RoadChain,
  tMs: number,
  runId: string,
  kohra: boolean,
  lanes?: readonly { readonly chain: RoadChain; readonly vehicles: readonly Vehicle[] }[],
): { v: 1; run: string; kohra: boolean; t: number; vehicles: SimVehicle[] } {
  const chainOf = (vehicle: Vehicle): RoadChain => {
    if (!lanes) return chain;
    const lane = lanes.find((item) => item.vehicles.some((row) => row.i === vehicle.i));
    return lane?.chain ?? chain;
  };
  return {
    v: 1,
    run: runId,
    kohra,
    t: tMs,
    vehicles: vehicles.map((vehicle) => {
      const pose = poseOnChain(chainOf(vehicle), Math.max(0, vehicle.sM));
      return {
        i: vehicle.i,
        lat: pose.lat,
        lon: pose.lon,
        spd: vehicle.speedMs,
        equipped: vehicle.equipped,
        status: vehicle.status,
      };
    }),
  };
}

export { SIM_EPOCH_MS, PHYS_DT_S, delayedSighting };
