import { ClusterChange, topics } from '@kohra/core/contracts';
import type { KohraIotClient } from '@kohra/iot-client';
import { describe, expect, it } from 'vitest';
import { createMessagingAdapter } from '../src/adapters/messaging';
import { resolveStageConfig } from '../src/adapters/stage';
import localStageRaw from '../../../stages/local.json';
import { td5EventStopped, td5TileState } from '@kohra/core/contracts';

function fakeClient(): KohraIotClient & {
  connects: unknown[];
  published: { topic: string; payload: string }[];
  subscribed: string[][];
  emit: (topic: string, payload: unknown) => void;
} {
  const handlers: Array<(topic: string, payload: Uint8Array) => void> = [];
  const client = {
    connects: [] as unknown[],
    published: [] as { topic: string; payload: string }[],
    subscribed: [] as string[][],
    emit(topic: string, payload: unknown) {
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      for (const handler of handlers) handler(topic, bytes);
    },
    connect(stage: unknown, options?: unknown) {
      client.connects.push({ stage, options });
      return Promise.resolve();
    },
    subscribe(filters: readonly string[]) {
      client.subscribed.push([...filters]);
      return Promise.resolve();
    },
    unsubscribe() {
      return Promise.resolve();
    },
    publish(topic: string, payload: string) {
      client.published.push({ topic, payload });
      return Promise.resolve();
    },
    onMessage(handler: (topic: string, payload: Uint8Array) => void) {
      handlers.push(handler);
      return () => undefined;
    },
    onStatus() {
      return () => undefined;
    },
    status() {
      return 'connected' as const;
    },
    disconnect() {
      return Promise.resolve();
    },
  };
  return client;
}

describe('console messaging', () => {
  it('FR-CON-02 parses ClusterChange on ops/clusters and ignores malformed payloads', () => {
    const stage = resolveStageConfig(localStageRaw, null);
    const client = fakeClient();
    const messaging = createMessagingAdapter(stage, client);
    const seen: string[] = [];
    messaging.onMessage((message) => {
      if (message.kind === 'clusters') seen.push(message.payload.id);
    });
    const cluster = ClusterChange.parse({ ...td5TileState.clusters[0], gh5: 'ttnfv' });
    client.emit(topics.opsClusters(stage.stage), cluster);
    client.emit(topics.opsClusters(stage.stage), { nope: true });
    expect(seen).toEqual([cluster.id]);
  });

  it('FR-CON-01 local broker connect does not send user-pool auth', async () => {
    const stage = resolveStageConfig(localStageRaw, null);
    const client = fakeClient();
    const messaging = createMessagingAdapter(stage, client);
    await messaging.connect('id-token');
    expect(client.connects).toHaveLength(1);
    const first = client.connects[0];
    expect(first).toEqual({ stage, options: undefined });
  });

  it('FR-CON-02 retained tile state is subscribed so a local console sees current clusters', async () => {
    const stage = resolveStageConfig(localStageRaw, null);
    const client = fakeClient();
    const messaging = createMessagingAdapter(stage, client);
    const seen: string[] = [];
    messaging.onMessage((message) => {
      if (message.kind === 'state') {
        for (const cluster of message.payload.clusters) seen.push(cluster.id);
      }
    });
    await messaging.subscribeLive();
    await expect(messaging.subscribeStateTiles(['tek3y'])).resolves.toEqual({
      subscribed: 1,
      dropped: 0,
    });
    expect(client.subscribed[0]).toEqual(expect.arrayContaining([topics.hzFilter(stage.stage)]));
    expect(client.subscribed[1]).toEqual([topics.state(stage.stage, 'tek3y')]);
    client.emit(topics.state(stage.stage, 'tek3y'), td5TileState);
    expect(seen).toEqual([td5TileState.clusters[0]?.id]);
  });

  it('FR-PRF-03 console reads the vehicle profile from hz events', async () => {
    const stage = resolveStageConfig(localStageRaw, null);
    const client = fakeClient();
    const messaging = createMessagingAdapter(stage, client);
    const seen: string[] = [];
    messaging.onMessage((message) => {
      if (message.kind === 'hz' && 'prof' in message.payload) seen.push(message.payload.prof);
    });
    await messaging.subscribeLive();
    client.emit(topics.hz(stage.stage, 'ttnfv'), { ...td5EventStopped, sts: td5EventStopped.t });
    expect(seen).toEqual(['HEAVY']);
  });

  it('FR-CON-02 reports tile-state subscriptions dropped above the IoT connection cap', async () => {
    const stage = resolveStageConfig(localStageRaw, null);
    const client = fakeClient();
    const messaging = createMessagingAdapter(stage, client);
    await messaging.connect(null);
    await messaging.subscribeLive();
    const alphabet = '0123456789bcdefghjkmnpqrstuvwxyz';
    const tiles: string[] = [];
    for (const a of alphabet) {
      for (const b of alphabet) {
        tiles.push(`te${a}${b}y`);
        if (tiles.length === 47) break;
      }
      if (tiles.length === 47) break;
    }
    await expect(messaging.subscribeStateTiles(tiles)).resolves.toEqual({
      subscribed: 46,
      dropped: 1,
    });
  });
});
