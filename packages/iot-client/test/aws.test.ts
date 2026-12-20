import { Sha256 } from '@aws-crypto/sha256-js';
import { SignatureV4 } from '@smithy/signature-v4';
import { Aedes } from 'aedes';
import { connect as mqttConnect, type IClientOptions, type MqttClient } from 'mqtt';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer, createWebSocketStream, type WebSocket } from 'ws';
import { config, topics, type StageConfig } from '@kohra/core/contracts';
import { createAwsSession, type AwsTarget } from '../src/aws';
import { createIotClient, type ConnectionStatus, type KohraIotClient } from '../src/client';
import { cognitoIdentityApi, createCognitoClient, type CognitoIdentityApi } from '../src/cognito';
import { memoryIdentityStore, type IdentityStore } from '../src/identity-store';
import { presignIotUrl, type PresignIotUrlInput } from '../src/presign';
import { loadStageConfig } from '../src/node';

const DEV = loadStageConfig('dev');
const HOST = 'example-ats.iot.ap-south-1.amazonaws.com';
const IDENTITY = 'ap-south-1:00000000-0000-4000-8000-000000000001';
const T0 = Date.UTC(2026, 11, 18, 12, 0, 0);
const LIFE_MS = 60 * 60_000;
const REFRESH_MS = config.reconnect.credRefreshBeforeExpiryMin * 60_000;

/** A stage like dev, pointed at a fake endpoint so nothing can reach AWS. */
const awsStage: StageConfig = { ...DEV, iotEndpoint: HOST };
const target: AwsTarget = {
  stage: 'dev',
  region: 'ap-south-1',
  identityPoolId: 'ap-south-1:11111111-1111-4111-8111-111111111111',
  iotEndpoint: HOST,
};

function fakeClock(start = T0): { now: () => number; advance(ms: number): void } {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

function fakeCognito(now: () => number): {
  api: CognitoIdentityApi;
  getIdCalls: () => number;
  credentialCalls: string[];
} {
  let getIds = 0;
  const credentialCalls: string[] = [];
  return {
    getIdCalls: () => getIds,
    credentialCalls,
    api: {
      getId: (identityPoolId, logins) => {
        void identityPoolId;
        void logins;
        getIds += 1;
        return Promise.resolve(IDENTITY);
      },
      getCredentialsForIdentity: (identityId, logins) => {
        void logins;
        credentialCalls.push(identityId);
        const n = credentialCalls.length;
        return Promise.resolve({
          accessKeyId: `AKIDEXAMPLE${n}`,
          secretAccessKey: `fake-secret-${n}`,
          sessionToken: `fake/token+${n}=`,
          expiration: now() + LIFE_MS,
        });
      },
    },
  };
}

function recordingStore(initial?: string): IdentityStore & { written: unknown[] } {
  const inner = memoryIdentityStore();
  const written: unknown[] = [];
  if (initial) void inner.set(initial);
  return {
    written,
    get: () => inner.get(),
    set: (value) => {
      written.push(value);
      return inner.set(value);
    },
  };
}

const presignInput = (over: Partial<PresignIotUrlInput> = {}): PresignIotUrlInput => ({
  host: HOST,
  region: 'ap-south-1',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
  sessionToken: 'session/token+with=chars',
  expiration: T0 + LIFE_MS,
  now: () => T0,
  ...over,
});

/** Query parameters in URL order, decoded. */
function queryOf(url: string): [string, string][] {
  return [...new URL(url).searchParams.entries()];
}

describe('presign (TD 12.4 watch-out: token appended after signing)', () => {
  it('NFR-07 presign signs only host for iotdevicegateway in ap-south-1 and appends the token after the signature', async () => {
    const url = await presignIotUrl(presignInput());
    const parsed = new URL(url);
    expect(parsed.protocol).toBe('wss:');
    expect(parsed.host).toBe(HOST);
    expect(parsed.pathname).toBe('/mqtt');

    const q = new Map(queryOf(url));
    expect(q.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(q.get('X-Amz-Credential')).toBe(
      'AKIDEXAMPLE/20261218/ap-south-1/iotdevicegateway/aws4_request',
    );
    expect(q.get('X-Amz-SignedHeaders')).toBe('host');
    expect(q.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(q.get('X-Amz-Expires')).toBe(String(LIFE_MS / 1000));
    expect(q.get('X-Amz-Security-Token')).toBe('session/token+with=chars');

    const keys = queryOf(url).map(([k]) => k);
    expect(keys.at(-1)).toBe('X-Amz-Security-Token');
    expect(keys.indexOf('X-Amz-Signature')).toBeLessThan(keys.indexOf('X-Amz-Security-Token'));
    expect(url).toContain(`X-Amz-Security-Token=${encodeURIComponent('session/token+with=chars')}`);
  });

  it('NFR-07 the session token is not in the signed query, so the signature ignores it', async () => {
    const signatureOf = (url: string): string | null =>
      new URL(url).searchParams.get('X-Amz-Signature');
    const a = await presignIotUrl(presignInput({ sessionToken: 'token-a' }));
    const b = await presignIotUrl(presignInput({ sessionToken: 'token-b' }));
    expect(signatureOf(a)).toBe(signatureOf(b));
    expect(new URL(a).searchParams.get('X-Amz-Security-Token')).toBe('token-a');
    expect(new URL(b).searchParams.get('X-Amz-Security-Token')).toBe('token-b');

    const request = {
      method: 'GET',
      protocol: 'wss:',
      hostname: HOST,
      path: '/mqtt',
      query: {},
      headers: { host: HOST },
    };
    const presignWith = async (sessionToken?: string): Promise<Record<string, unknown>> => {
      const signer = new SignatureV4({
        service: 'iotdevicegateway',
        region: 'ap-south-1',
        credentials: {
          accessKeyId: 'AKIDEXAMPLE',
          secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
          ...(sessionToken ? { sessionToken } : {}),
        },
        sha256: Sha256,
      });
      const signed = await signer.presign(request, {
        signingDate: new Date(T0),
        expiresIn: LIFE_MS / 1000,
      });
      return signed.query ?? {};
    };
    const withoutToken = await presignWith();
    expect(withoutToken['X-Amz-Security-Token']).toBeUndefined();
    expect(signatureOf(a)).toBe(withoutToken['X-Amz-Signature']);

    const tokenSigned = await presignWith('token-a');
    expect(tokenSigned['X-Amz-Security-Token']).toBe('token-a');
    expect(signatureOf(a)).not.toBe(tokenSigned['X-Amz-Signature']);
  });
});

describe('Cognito credentials (TD 12.4)', () => {
  it('NFR-07 GetId runs only when the store has no identity id, and credentials are never stored', async () => {
    const clock = fakeClock();
    const stored = recordingStore(IDENTITY);
    const cognito = fakeCognito(clock.now);
    await createAwsSession(target, stored, { cognito: cognito.api, now: clock.now }).prepare();
    expect(cognito.getIdCalls()).toBe(0);
    expect(cognito.credentialCalls).toEqual([IDENTITY]);

    const empty = recordingStore();
    const fresh = fakeCognito(clock.now);
    const id = await createAwsSession(target, empty, {
      cognito: fresh.api,
      now: clock.now,
    }).prepare();
    await createAwsSession(target, empty, { cognito: fresh.api, now: clock.now }).prepare();
    expect(id).toBe(IDENTITY);
    expect(fresh.getIdCalls()).toBe(1);
    expect(empty.written).toEqual([IDENTITY]);
  });

  it('NFR-07 short-lived credentials are fetched again only inside credRefreshBeforeExpiryMin', async () => {
    const clock = fakeClock();
    const cognito = fakeCognito(clock.now);
    const session = createAwsSession(target, recordingStore(IDENTITY), {
      cognito: cognito.api,
      now: clock.now,
    });
    await session.prepare();
    const expiry = T0 + LIFE_MS;

    clock.advance(LIFE_MS - REFRESH_MS - 1000);
    await session.prepare();
    expect(cognito.credentialCalls).toHaveLength(1);
    expect(new URL(session.signedUrl()).searchParams.get('X-Amz-Expires')).toBe(
      String(Math.floor((expiry - clock.now()) / 1000)),
    );

    clock.advance(2000);
    await session.prepare();
    expect(cognito.credentialCalls).toHaveLength(2);
    expect(new URL(session.signedUrl()).searchParams.get('X-Amz-Security-Token')).toBe(
      'fake/token+2=',
    );
  });

  it('NFR-07 the Cognito client ignores ambient AWS credentials and sends GetId and GetCredentialsForIdentity unsigned', async () => {
    const saved = {
      AWS_PROFILE: process.env.AWS_PROFILE,
      AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID,
      AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY,
    };
    // The AWS documentation's example key pair: not a real key.
    process.env.AWS_PROFILE = 'kohra-unit-test-no-such-profile';
    process.env.AWS_ACCESS_KEY_ID = 'AKIAIOSFODNN7EXAMPLE';
    process.env.AWS_SECRET_ACCESS_KEY = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    try {
      const client = createCognitoClient('ap-south-1');
      const sent: Record<string, string>[] = [];
      client.middlewareStack.addRelativeTo(
        () => (args: { request: unknown; input: unknown }) => {
          const headers = (args.request as { headers?: Record<string, string> }).headers ?? {};
          sent.push(headers);
          const isGetId = headers['x-amz-target']?.endsWith('.GetId') ?? false;
          const output = isGetId
            ? { IdentityId: IDENTITY, $metadata: {} }
            : {
                IdentityId: IDENTITY,
                Credentials: {
                  AccessKeyId: 'AKIDEXAMPLE',
                  SecretKey: 'fake-secret',
                  SessionToken: 'fake-token',
                  Expiration: new Date(T0 + LIFE_MS),
                },
                $metadata: {},
              };
          return Promise.resolve({ output, response: {} });
        },
        { relation: 'after', toMiddleware: 'httpSigningMiddleware', name: 'kohraTestCapture' },
      );
      const api = cognitoIdentityApi(client);

      expect(await api.getId(target.identityPoolId)).toBe(IDENTITY);
      expect((await api.getCredentialsForIdentity(IDENTITY)).expiration).toBe(T0 + LIFE_MS);
      expect(sent).toHaveLength(2);
      for (const headers of sent) {
        const names = Object.keys(headers).map((h) => h.toLowerCase());
        expect(names).not.toContain('authorization');
        expect(names).not.toContain('x-amz-security-token');
        expect(JSON.stringify(headers)).not.toContain('AKIAIOSFODNN7EXAMPLE');
      }
      await expect(client.config.credentials()).rejects.toThrow(/unsigned/);
      expect(await client.config.region()).toBe('ap-south-1');
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

interface Broker {
  url: string;
  clientIds: string[];
  dropConnections(): void;
  close(): Promise<void>;
}

/** aedes over plain WebSocket stands in for IoT Core: no socket ever leaves 127.0.0.1. */
async function startBroker(): Promise<Broker> {
  const broker = await Aedes.createBroker();
  const sockets = new Set<WebSocket>();
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
  wss.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    broker.handle(createWebSocketStream(socket));
  });
  const clientIds: string[] = [];
  broker.on('client', (c) => clientIds.push(c.id));
  const { port } = wss.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${port}`,
    clientIds,
    dropConnections: () => {
      for (const socket of sockets) socket.terminate();
    },
    close: async () => {
      for (const socket of sockets) socket.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => broker.close(() => resolve()));
    },
  };
}

interface Opened {
  url: string;
  opts: IClientOptions;
  client: MqttClient;
}

/** Records what the client asked mqtt.js for, then connects to the local broker instead. */
function viaBroker(
  brokerUrl: string,
  opened: Opened[],
): (url: string, opts: IClientOptions) => MqttClient {
  return (url, opts) => {
    const { transformWsUrl: _hook, ...plain } = opts;
    void _hook;
    const client = mqttConnect(brokerUrl, plain);
    opened.push({ url, opts, client });
    return client;
  };
}

function statusReached(client: KohraIotClient, wanted: ConnectionStatus): Promise<void> {
  return new Promise((resolve) => {
    const off = client.onStatus((s) => {
      if (s !== wanted) return;
      off();
      resolve();
    });
  });
}

function hookUrl(o: Opened): string {
  const hook = o.opts.transformWsUrl;
  if (!hook) throw new Error('no transformWsUrl');
  return hook(o.url, o.opts, o.client);
}

describe('iot-client AWS mode (fake Cognito, local broker)', () => {
  let broker: Broker;
  const clients: KohraIotClient[] = [];

  beforeEach(async () => {
    broker = await startBroker();
  });

  afterEach(async () => {
    await Promise.all(clients.splice(0).map((c) => c.disconnect()));
    await broker.close();
  });

  it('NFR-07 the socket is wss, the MQTT client id is the identity id, and every open is presigned again', async () => {
    const clock = fakeClock();
    const cognito = fakeCognito(clock.now);
    const opened: Opened[] = [];
    const phone = createIotClient({
      cognito: cognito.api,
      now: clock.now,
      identityStore: memoryIdentityStore(),
      connectMqtt: viaBroker(broker.url, opened),
    });
    clients.push(phone);
    const seen: ConnectionStatus[] = [];
    phone.onStatus((s) => seen.push(s));

    await phone.connect(awsStage);
    await phone.subscribe([topics.hz('dev', 'ttnfv'), topics.state('dev', 'ttnfv')]);
    const [first] = opened;
    if (!first) throw new Error('no connection opened');
    expect(first.url).toBe(`wss://${HOST}/mqtt`);
    expect(first.opts).toMatchObject({
      clientId: IDENTITY,
      protocolVersion: 4,
      keepalive: config.reconnect.keepAliveS,
      clean: false,
      reconnectPeriod: 0,
    });
    expect(broker.clientIds).toEqual([IDENTITY]);
    const url1 = hookUrl(first);
    expect(url1.startsWith(`wss://${HOST}/mqtt?`)).toBe(true);
    expect(new URL(url1).searchParams.get('X-Amz-Date')).toBe('20261218T120000Z');

    clock.advance(10_000);
    const reconnected = statusReached(phone, 'connected');
    broker.dropConnections();
    await reconnected;
    const url2 = hookUrl(first);
    expect(url2).not.toBe(url1);
    expect(new URL(url2).searchParams.get('X-Amz-Date')).toBe('20261218T120010Z');
    expect(seen).toEqual(['connecting', 'connected', 'reconnecting', 'connected']);
    expect(broker.clientIds).toEqual([IDENTITY, IDENTITY]);

    await phone.connect(awsStage);
    expect(cognito.getIdCalls()).toBe(1);
    expect(cognito.credentialCalls).toEqual([IDENTITY]);
  });

  it('NFR-07 a clientId passed in AWS mode is rejected before any call', async () => {
    const clock = fakeClock();
    const cognito = fakeCognito(clock.now);
    const opened: Opened[] = [];
    const phone = createIotClient({
      cognito: cognito.api,
      connectMqtt: viaBroker(broker.url, opened),
    });
    clients.push(phone);
    await expect(phone.connect(awsStage, { clientId: 'someone-else' })).rejects.toThrow(
      /clientId is local mode only/,
    );
    expect(opened).toHaveLength(0);
    expect(cognito.getIdCalls()).toBe(0);
    expect(phone.status()).toBe('disconnected');
  });

  it('NFR-07 brokerUrl selects local mode even when the AWS ids are set', async () => {
    const cognito = fakeCognito(Date.now);
    const opened: Opened[] = [];
    const phone = createIotClient({
      cognito: cognito.api,
      connectMqtt: viaBroker(broker.url, opened),
    });
    clients.push(phone);
    await phone.connect({ ...awsStage, brokerUrl: broker.url }, { clientId: 'kohra-local-pinned' });
    expect(opened[0]?.url).toBe(broker.url);
    expect(opened[0]?.opts.transformWsUrl).toBeUndefined();
    expect(broker.clientIds).toEqual(['kohra-local-pinned']);
    expect(cognito.getIdCalls()).toBe(0);
  });

  it('FR-RES-05 a stage with no brokerUrl names the missing identityPoolId or iotEndpoint', async () => {
    const opened: Opened[] = [];
    const phone = createIotClient({ connectMqtt: viaBroker(broker.url, opened) });
    clients.push(phone);
    await expect(phone.connect({ ...awsStage, identityPoolId: null })).rejects.toThrow(
      /stage "dev" has no brokerUrl and no identityPoolId;/,
    );
    await expect(phone.connect({ ...awsStage, iotEndpoint: null })).rejects.toThrow(
      /stage "dev" has no brokerUrl and no iotEndpoint;/,
    );
    expect(opened).toHaveLength(0);
    expect(phone.status()).toBe('disconnected');
  });

  it('FR-RES-05 a failed first AWS connect rejects clearly, does not retry, and leaves the client disconnected', async () => {
    let getIds = 0;
    const failing: CognitoIdentityApi = {
      getId: () => {
        getIds += 1;
        return Promise.reject(new Error('network down'));
      },
      getCredentialsForIdentity: () => Promise.reject(new Error('unreachable')),
    };
    const opened: Opened[] = [];
    const phone = createIotClient({
      cognito: failing,
      identityStore: memoryIdentityStore(),
      connectMqtt: viaBroker(broker.url, opened),
    });
    clients.push(phone);
    await expect(phone.connect(awsStage)).rejects.toThrow(
      /could not get Cognito credentials for stage "dev"/,
    );
    expect(phone.status()).toBe('disconnected');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(getIds).toBe(1);
    expect(opened).toHaveLength(0);
  });

  it('FR-CON-01 console connect sends the user-pool token in Cognito Logins', async () => {
    const clock = fakeClock();
    const loginsSeen: Array<Readonly<Record<string, string>> | undefined> = [];
    const cognito = fakeCognito(clock.now);
    const api: CognitoIdentityApi = {
      getId: (identityPoolId, logins) => {
        loginsSeen.push(logins);
        return cognito.api.getId(identityPoolId, logins);
      },
      getCredentialsForIdentity: (identityId, logins) => {
        loginsSeen.push(logins);
        return cognito.api.getCredentialsForIdentity(identityId, logins);
      },
    };
    const opened: Opened[] = [];
    const phone = createIotClient({
      cognito: api,
      identityStore: memoryIdentityStore(),
      connectMqtt: viaBroker(broker.url, opened),
      now: clock.now,
    });
    clients.push(phone);
    await phone.connect(awsStage, { auth: { kind: 'userPool', idToken: 'id-token-1' } });
    expect(loginsSeen[0]).toEqual({
      [`cognito-idp.ap-south-1.amazonaws.com/${awsStage.userPoolId}`]: 'id-token-1',
    });
    expect(opened).toHaveLength(1);
  });

  it('FR-SIM-03 simulator IAM connect uses client id sim-* and never calls Cognito', async () => {
    const clock = fakeClock();
    const cognito = fakeCognito(clock.now);
    const opened: Opened[] = [];
    const phone = createIotClient({
      cognito: cognito.api,
      connectMqtt: viaBroker(broker.url, opened),
      now: clock.now,
    });
    clients.push(phone);
    await phone.connect(awsStage, {
      auth: {
        kind: 'iam',
        clientId: 'sim-1',
        credentials: {
          accessKeyId: 'AKIDEXAMPLE',
          secretAccessKey: 'fake-secret',
          sessionToken: 'fake-token',
          expiration: clock.now() + LIFE_MS,
        },
      },
    });
    expect(cognito.getIdCalls()).toBe(0);
    expect(broker.clientIds).toEqual(['sim-1']);
    expect(opened[0]?.opts.transformWsUrl).toBeTypeOf('function');
  });
});
