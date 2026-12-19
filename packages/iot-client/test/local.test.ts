import { Aedes } from 'aedes';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer, createWebSocketStream, type WebSocket } from 'ws';
import {
  HzPayload,
  TileState,
  config,
  td5EventStopped,
  td5TileState,
  tileFilters,
  topics,
  type StageConfig,
} from '@kohra/core/contracts';
import { createIotClient, decodeJson, reconnectDelayMs, type ConnectionStatus } from '../src/index';
import { loadStageConfig } from '../src/node';

const NINE_TILES = [
  'ttnfv',
  'ttnfy',
  'ttnfz',
  'ttnfu',
  'ttnft',
  'ttnfs',
  'ttnfg',
  'ttnff',
  'ttnfe',
];

interface TestBroker {
  stage: StageConfig;
  subscribePackets: number[];
  dropConnections(): void;
  publishRetained(topic: string, payload: string): Promise<void>;
  close(): Promise<void>;
}

async function startTestBroker(): Promise<TestBroker> {
  const broker = await Aedes.createBroker();
  const sockets = new Set<WebSocket>();
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  wss.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    broker.handle(createWebSocketStream(socket));
  });
  const subscribePackets: number[] = [];
  broker.on('subscribe', (subs) => subscribePackets.push(subs.length));
  const { port } = wss.address() as AddressInfo;

  return {
    stage: { ...loadStageConfig('local'), brokerUrl: `ws://127.0.0.1:${port}` },
    subscribePackets,
    dropConnections: () => {
      for (const socket of sockets) socket.terminate();
    },
    publishRetained: (topic, payload) =>
      new Promise<void>((resolve, reject) =>
        broker.publish(
          { cmd: 'publish', topic, payload, qos: 1, retain: true, dup: false },
          (err) => (err ? reject(err) : resolve()),
        ),
      ),
    close: async () => {
      for (const socket of sockets) socket.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => broker.close(() => resolve()));
    },
  };
}

function nextMessage(
  client: ReturnType<typeof createIotClient>,
  match: (topic: string) => boolean,
): Promise<{ topic: string; body: unknown }> {
  return new Promise((resolve) => {
    const off = client.onMessage((topic, payload) => {
      if (!match(topic)) return;
      off();
      resolve({ topic, body: decodeJson(payload) });
    });
  });
}

function statusReached(
  client: ReturnType<typeof createIotClient>,
  wanted: ConnectionStatus,
): Promise<void> {
  return new Promise((resolve) => {
    const off = client.onStatus((s) => {
      if (s !== wanted) return;
      off();
      resolve();
    });
  });
}

describe('iot-client local mode (aedes over WebSocket)', () => {
  let broker: TestBroker;
  const clients: ReturnType<typeof createIotClient>[] = [];
  const newClient = (): ReturnType<typeof createIotClient> => {
    const c = createIotClient();
    clients.push(c);
    return c;
  };

  beforeEach(async () => {
    broker = await startTestBroker();
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((c) => c.disconnect()));
    await broker.close();
  });

  it('FR-RLY-02 nine tiles subscribe in SUBSCRIBE packets of at most 8 and retained state arrives', async () => {
    const stateTopic = topics.state('local', 'ttnfv');
    await broker.publishRetained(stateTopic, JSON.stringify(td5TileState));
    const phone = newClient();
    await phone.connect(broker.stage);
    const retained = nextMessage(phone, (t) => t === stateTopic);
    await phone.subscribe(tileFilters('local', NINE_TILES));

    expect(broker.subscribePackets).toEqual([8, 8, 2]);
    expect(TileState.parse((await retained).body).seq).toBe(td5TileState.seq);
  });

  it('FR-RLY-01 publish resolves on PUBACK and a follower receives a valid hz payload', async () => {
    const follower = newClient();
    const relay = newClient();
    await follower.connect(broker.stage);
    await relay.connect(broker.stage);
    const hz = topics.hz('local', 'ttnfv');
    await follower.subscribe([hz]);
    const received = nextMessage(follower, (t) => t === hz);

    await relay.publish(hz, JSON.stringify({ ...td5EventStopped, sts: 1766030400200 }));

    const { body } = await received;
    expect(HzPayload.parse(body)).toMatchObject({ type: 'STOPPED', sts: 1766030400200 });
    await expect(relay.publish('kohra/v1/local/hz/+', '{}')).rejects.toThrow(/filter/);
  });

  it('FR-RES-05 after a dropped connection it reconnects with backoff and re-subscribes', async () => {
    const stateTopic = topics.state('local', 'ttnfv');
    await broker.publishRetained(stateTopic, JSON.stringify(td5TileState));
    const phone = newClient();
    const seen: ConnectionStatus[] = [];
    phone.onStatus((s) => seen.push(s));
    await phone.connect(broker.stage);
    const first = nextMessage(phone, (t) => t === stateTopic);
    await phone.subscribe([stateTopic]);
    await first;

    const reconnected = statusReached(phone, 'connected');
    const again = nextMessage(phone, (t) => t === stateTopic);
    broker.dropConnections();
    await reconnected;

    expect(TileState.parse((await again).body).gh5).toBe('ttnfv');
    expect(seen).toEqual(['connecting', 'connected', 'reconnecting', 'connected']);
  });

  it('FR-RES-05 backoff is 1, 2, 4, 8 then 15 s with ±20 % jitter (Q16)', () => {
    const low = (n: number): number => reconnectDelayMs(n, () => 0);
    const high = (n: number): number => reconnectDelayMs(n, () => 1);
    expect([0, 1, 2, 3, 4, 9].map((n) => reconnectDelayMs(n, () => 0.5))).toEqual([
      1000, 2000, 4000, 8000, 15000, 15000,
    ]);
    expect(low(0)).toBe(1000 * (1 - config.reconnect.jitter));
    expect(high(4)).toBe(15000 * (1 + config.reconnect.jitter));
  });

  it('FR-RES-05 the first connect fails clearly; a stage without brokerUrl names the missing AWS fields', async () => {
    const phone = newClient();
    await expect(phone.connect({ ...broker.stage, brokerUrl: 'ws://127.0.0.1:1' })).rejects.toThrow(
      /could not connect/,
    );
    expect(phone.status()).toBe('disconnected');
    const { brokerUrl: _unused, ...dev } = broker.stage;
    void _unused;
    await expect(phone.connect({ ...dev, stage: 'dev' })).rejects.toThrow(
      /stage "dev" has no brokerUrl and no identityPoolId or iotEndpoint/,
    );
    expect(phone.status()).toBe('disconnected');
  });
});
