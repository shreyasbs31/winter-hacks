import { DEFAULT_PLACE, startFakeHazards } from '@kohra/fake-hazards';
import {
  HzPayload,
  TileState,
  td5EventStopped,
  topics,
  type HzPayload as HzPayloadType,
} from '@kohra/core/contracts';
import { connectAsync } from 'mqtt';
import ngeohash from 'ngeohash';
import { afterEach, describe, expect, it } from 'vitest';
import { startBroker, type MockBroker } from './broker';

describe('pnpm mock', () => {
  let broker: MockBroker | undefined;
  let fake: { stop: () => Promise<void> } | undefined;
  let phone: Awaited<ReturnType<typeof connectAsync>> | undefined;

  afterEach(async () => {
    await phone?.endAsync(true);
    await fake?.stop();
    await broker?.close();
  });

  it('FR-RLY-03 serves contract-valid hazards on hz and retained tile state on state over WebSocket', async () => {
    broker = await startBroker({ wsPort: 0, tcpPort: 0 });
    phone = await connectAsync(`ws://127.0.0.1:${broker.wsPort}`, {
      protocolVersion: 4,
      reconnectPeriod: 0,
    });
    const hz: HzPayloadType[] = [];
    const states: TileState[] = [];
    const tile = ngeohash.encode(DEFAULT_PLACE.lat, DEFAULT_PLACE.lon, 5);
    const hzTopic = topics.hz('local', tile);
    const stateTopic = topics.state('local', tile);
    phone.on('message', (topic, payload) => {
      const body: unknown = JSON.parse(payload.toString());
      if (topic === hzTopic) hz.push(HzPayload.parse(body));
      if (topic === stateTopic) states.push(TileState.parse(body));
    });
    await phone.subscribeAsync([hzTopic, stateTopic], { qos: 1 });

    fake = await startFakeHazards({
      ...DEFAULT_PLACE,
      stage: 'local',
      brokerUrl: `mqtt://127.0.0.1:${broker.tcpPort}`,
      intervalMs: 50,
      log: () => undefined,
    });

    await expect
      .poll(() => new Set(hz.map((e) => e.type)), { timeout: 5000 })
      .toEqual(new Set(['HARD_BRAKE', 'STOPPED', 'CRASH', 'RESUMED']));
    expect(states.length).toBeGreaterThan(0);
    expect(hz.every((e) => !('did' in e))).toBe(true);
    const seqs = states.map((s) => s.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  }, 15_000);

  it('FR-RLY-03 a phone STOPPED on evt is republished to hz with sts and no device id', async () => {
    broker = await startBroker({ wsPort: 0, tcpPort: 0 });
    phone = await connectAsync(`ws://127.0.0.1:${broker.wsPort}`, {
      protocolVersion: 4,
      reconnectPeriod: 0,
      clientId: 'sim-drive-a',
    });
    const follower = await connectAsync(`ws://127.0.0.1:${broker.wsPort}`, {
      protocolVersion: 4,
      reconnectPeriod: 0,
      clientId: 'sim-drive-b',
    });
    const hz: HzPayloadType[] = [];
    const states: TileState[] = [];
    const now = Date.now();
    const event = {
      ...td5EventStopped,
      t: now,
      home: 'ttnfv',
      gh5: 'ttnfv',
      flags: { ...td5EventStopped.flags, sim: true },
    };
    follower.on('message', (topic, payload) => {
      const body: unknown = JSON.parse(payload.toString());
      if (topic === topics.hz('local', 'ttnfv')) hz.push(HzPayload.parse(body));
      if (topic === topics.state('local', 'ttnfv')) states.push(TileState.parse(body));
    });
    await follower.subscribeAsync([topics.hz('local', 'ttnfv'), topics.state('local', 'ttnfv')], {
      qos: 1,
    });
    await phone.publishAsync(topics.evt('local', 'ttnfv'), JSON.stringify(event), { qos: 1 });
    await expect.poll(() => hz.length, { timeout: 5000 }).toBeGreaterThan(0);
    expect(hz[0]?.type).toBe('STOPPED');
    expect(hz[0] && 'sts' in hz[0]).toBe(true);
    expect(hz.every((e) => !('did' in e))).toBe(true);
    await expect.poll(() => states.length, { timeout: 5000 }).toBeGreaterThan(0);
    expect(states[0]?.clusters.length).toBeGreaterThan(0);
    await follower.endAsync(true);
  }, 15_000);
});
