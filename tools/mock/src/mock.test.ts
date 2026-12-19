import { DEFAULT_PLACE, startFakeHazards } from '@kohra/fake-hazards';
import {
  HzPayload,
  TileState,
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
});
