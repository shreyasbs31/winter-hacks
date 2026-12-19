import {
  Event,
  HzPayload,
  StageConfig,
  TileState,
  td5EventStopped,
  topics,
} from '@kohra/core/contracts';
import devStage from '../../../stages/dev.json';
import { createIotClient, decodeJson, type ConnectionStatus } from '../src/client';
import { indexedDbIdentityStore } from '../src/identity-store';

const stage = StageConfig.parse(devStage);
const GH5 = 'ttnfv';
const hz = topics.hz(stage.stage, GH5);
const state = topics.state(stage.stage, GH5);
const store = indexedDbIdentityStore();
const client = createIotClient({ identityStore: store });

function el(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`missing #${id}`);
  return found;
}

function describeError(err: unknown): string {
  const parts: string[] = [];
  for (let e: unknown = err; e instanceof Error; e = e.cause) parts.push(e.message);
  return parts.length > 0 ? parts.join(' <- ') : String(err);
}

el('stage').textContent =
  `${stage.stage} (${stage.region}), endpoint ${stage.iotEndpoint ?? 'none'}`;
el('filters').textContent = `${hz}, ${state}`;

const history: string[] = [];
let droppedAt: number | undefined;
client.onStatus((s: ConnectionStatus) => {
  const status = el('status');
  status.textContent = s;
  status.dataset.status = s;
  const at = Date.now();
  let line = `${new Date(at).toLocaleTimeString()} ${s}`;
  if (s === 'reconnecting' && droppedAt === undefined) droppedAt = at;
  if (s === 'connected' && droppedAt !== undefined) {
    line += ` (${((at - droppedAt) / 1000).toFixed(1)} s after the drop)`;
    droppedAt = undefined;
  }
  history.unshift(line);
  el('history').textContent = history.join('\n');
});

client.onMessage((topic, payload) => {
  el('topic').textContent = topic;
  let body: unknown;
  try {
    body = decodeJson(payload);
  } catch {
    el('check').textContent = 'not JSON';
    el('body').textContent = '';
    return;
  }
  el('body').textContent = JSON.stringify(body, null, 2);
  const fields = typeof body === 'object' && body !== null ? Object.keys(body) : [];
  const schema = topic === hz ? HzPayload : topic === state ? TileState : undefined;
  const valid = schema?.safeParse(body).success ?? false;
  el('check').textContent =
    `${topic === hz ? 'HzPayload' : 'TileState'} ${valid ? 'valid' : 'INVALID'}; ` +
    `sts ${fields.includes('sts') ? 'present' : 'missing'}; did ${fields.includes('did') ? 'PRESENT' : 'absent'}`;
});

async function connect(): Promise<void> {
  el('error').textContent = 'none';
  try {
    await client.connect(stage);
    await client.subscribe([hz, state]);
    el('identity').textContent = (await store.get()) ?? 'unknown';
  } catch (err) {
    el('error').textContent = describeError(err);
  }
}

async function publishStopped(): Promise<void> {
  el('error').textContent = 'none';
  try {
    const stopped = Event.parse({
      ...td5EventStopped,
      flags: { ...td5EventStopped.flags, sim: true },
    });
    await client.publish(topics.evt(stage.stage, GH5), JSON.stringify(stopped));
  } catch (err) {
    el('error').textContent = describeError(err);
  }
}

el('connect').addEventListener('click', () => void connect());
el('publish').addEventListener('click', () => void publishStopped());
void connect();
