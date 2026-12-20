import {
  Ack,
  Event,
  EvtTopicEventType,
  HzPayload,
  SimCommand,
  SimFrame,
  TileState,
  config,
  topics,
  type Event as EventType,
  type StageConfig,
} from '@kohra/core/contracts';
import { decodeJson, type KohraIotClient, type TemporaryCredentials } from '@kohra/iot-client';
import { assumeSimulatorRole } from './aws-creds';
import { connectLiveControl, connectLiveVehicle } from './connect-live';
import type { VirtualDevice } from './device';
import { poseOnChain } from './road';
import { loadScenario } from './scenarios';
import { loadScenarioTiles } from './tiles';
import { runWorld, simFrames, type LiveTransport } from './world';

const FAST = new Set<string>(EvtTopicEventType.options);

interface VehicleLink {
  readonly client: KohraIotClient;
  subscribed: string;
  refresh: Promise<void>;
}

function eventTopic(stage: string, event: EventType): string {
  if (FAST.has(event.type)) return topics.evt(stage, event.gh5);
  return topics.ruleEvtState(stage);
}

async function refreshSubscriptions(
  link: VehicleLink,
  device: VirtualDevice,
  lat: number,
  lon: number,
): Promise<void> {
  const filters = device.subscribeFilters(lat, lon);
  const key = filters.join(',');
  if (key === link.subscribed) return;
  if (link.subscribed.length > 0) {
    await link.client.unsubscribe(link.subscribed.split(','));
  }
  await link.client.subscribe(filters);
  link.subscribed = key;
}

/**
 * Live mode (TD 13.2): real time, one MQTT connection per equipped vehicle,
 * `@kohra/core` on simulated sensors, SimFrame at `config.sim.frameHz`,
 * without-KOHRA twin computed in-process. Local mock or AWS IoT `sim-*`.
 */
export async function runLive(opts: {
  readonly scenarioId: string;
  readonly adoption: number;
  readonly seed: number;
  readonly stage: StageConfig;
}): Promise<void> {
  if (!opts.stage.simulation) {
    throw new Error(`live mode: simulation is off on stage ${opts.stage.stage}`);
  }

  let credentials: TemporaryCredentials | undefined;
  if (!opts.stage.brokerUrl) {
    credentials = await assumeSimulatorRole({
      stage: opts.stage.stage,
      region: opts.stage.region,
    });
  }

  const connectOpts = { stage: opts.stage, credentials };
  const control = await connectLiveControl(connectOpts);
  await control.subscribe([topics.simctl(opts.stage.stage)]);

  let stopRequested = false;
  let playing = false;

  const play = async (scenarioId: string, adoption: number, seed: number): Promise<void> => {
    if (playing) {
      stopRequested = true;
      while (playing) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    playing = true;
    stopRequested = false;
    const links = new Map<number, VehicleLink>();
    try {
      const scenario = loadScenario(scenarioId);
      const loaded = loadScenarioTiles(scenario, { allowFixture: Boolean(opts.stage.brokerUrl) });
      const pending: Promise<void>[] = [];
      const devices = new Map<number, VirtualDevice>();

      const live: LiveTransport = {
        stage: opts.stage.stage,
        async publishEvent(event, vehicleIndex) {
          const link = links.get(vehicleIndex);
          if (!link) return;
          Event.parse(event);
          await link.client.publish(eventTopic(opts.stage.stage, event), JSON.stringify(event));
        },
        async publishAck(ack, vehicleIndex) {
          const link = links.get(vehicleIndex);
          if (!link) return;
          Ack.parse(ack);
          await link.client.publish(topics.ruleAck(opts.stage.stage), JSON.stringify(ack));
        },
      };

      const runId = `${scenario.id}-${String(seed)}`;
      const kohraPromise = runWorld({
        scenario,
        tiles: loaded.tiles,
        seed,
        adoption,
        kohra: adoption > 0,
        realtime: true,
        live: adoption > 0 ? live : undefined,
        shouldStop: () => stopRequested,
        async onReady(ready, lanes) {
          for (const [index, device] of ready) devices.set(index, device);
          if (adoption <= 0) return;
          for (const lane of lanes) {
            for (const vehicle of lane.vehicles) {
              if (!vehicle.equipped) continue;
              const device = ready.get(vehicle.i);
              if (!device) continue;
              const pose = poseOnChain(lane.chain, Math.max(0, vehicle.sM));
              const client = await connectLiveVehicle(vehicle.i, connectOpts);
              const filters = device.subscribeFilters(pose.lat, pose.lon);
              await client.subscribe(filters);
              client.onMessage((topic, payload) => {
                const raw = decodeJson(payload);
                const now = Date.now();
                try {
                  if (topic.includes('/hz/')) device.onHz(HzPayload.parse(raw), now);
                  if (topic.includes('/state/')) device.onState(TileState.parse(raw), now);
                } catch {
                  // Malformed broker messages stay out of the virtual device.
                }
              });
              links.set(vehicle.i, {
                client,
                subscribed: filters.join(','),
                refresh: Promise.resolve(),
              });
            }
          }
        },
        onFrame: (_tS, vehicles, chain, lanes) => {
          const tMs = Date.now();
          const frame = SimFrame.parse(
            simFrames(vehicles, chain, tMs, `${runId}-kohra`, true, lanes),
          );
          pending.push(
            control.publish(topics.sim(opts.stage.stage, `${runId}-kohra`), JSON.stringify(frame)),
          );
          for (const lane of lanes) {
            for (const vehicle of lane.vehicles) {
              const link = links.get(vehicle.i);
              const device = devices.get(vehicle.i);
              if (!link || !device) continue;
              const pose = poseOnChain(lane.chain, Math.max(0, vehicle.sM));
              link.refresh = link.refresh
                .then(() => refreshSubscriptions(link, device, pose.lat, pose.lon))
                .catch(() => undefined);
              pending.push(link.refresh);
            }
          }
        },
      });

      const twinPromise = runWorld({
        scenario,
        tiles: loaded.tiles,
        seed,
        adoption: 0,
        kohra: false,
        realtime: true,
        shouldStop: () => stopRequested,
        onFrame: (_tS, vehicles, chain, lanes) => {
          const tMs = Date.now();
          const frame = SimFrame.parse(
            simFrames(vehicles, chain, tMs, `${runId}-twin`, false, lanes),
          );
          pending.push(
            control.publish(topics.sim(opts.stage.stage, `${runId}-twin`), JSON.stringify(frame)),
          );
        },
      });

      const [kohra, twin] = await Promise.all([kohraPromise, twinPromise]);
      await Promise.all(pending);
      console.log(
        `simulation estimate: ${scenario.id} seed ${String(seed)} kohra collisions ${String(kohra.collisions)} twin collisions ${String(twin.collisions)} frames ${String(config.sim.frameHz)} Hz`,
      );
    } finally {
      for (const link of links.values()) await link.client.disconnect();
      playing = false;
    }
  };

  control.onMessage((topic, payload) => {
    if (topic !== topics.simctl(opts.stage.stage)) return;
    try {
      const command = SimCommand.parse(decodeJson(payload));
      if (command.cmd === 'stop' || command.cmd === 'reset') stopRequested = true;
      if (command.cmd === 'start') {
        void play(command.scenario, command.adoption, command.seed);
      }
    } catch {
      // Ignore malformed SimCommand payloads.
    }
  });

  const scenario = loadScenario(opts.scenarioId);
  console.log(
    `simulation estimate: live ${scenario.id} waiting on ${topics.simctl(opts.stage.stage)}`,
  );
  await play(opts.scenarioId, opts.adoption, opts.seed);

  await new Promise<void>((resolve) => {
    const halt = (): void => {
      stopRequested = true;
      resolve();
    };
    process.once('SIGINT', halt);
    process.once('SIGTERM', halt);
  });
  await control.disconnect();
}
