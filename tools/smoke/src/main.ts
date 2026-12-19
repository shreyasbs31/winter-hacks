import { TileState, topics } from '@kohra/core/contracts';
import { createIotClient, decodeJson } from '@kohra/iot-client';
import { loadStageConfig } from '@kohra/iot-client/node';
import {
  SMOKE_DEADLINE_MS,
  SMOKE_TILE,
  smokeResumed,
  smokeSkipReason,
  smokeStopped,
} from './scenario';

function stageArg(argv: readonly string[]): string {
  const inline = argv.find((arg) => arg.startsWith('--stage='));
  if (inline !== undefined) return inline.slice('--stage='.length);
  const index = argv.indexOf('--stage');
  const next = index >= 0 ? argv[index + 1] : undefined;
  if (next !== undefined && !next.startsWith('-')) return next;
  if (process.env.KOHRA_STAGE !== undefined && process.env.KOHRA_STAGE !== '') {
    return process.env.KOHRA_STAGE;
  }
  throw new Error('Pass --stage dev or --stage demo');
}

function waitFor(ready: () => boolean, ms: number): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (ready()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > ms) {
        clearInterval(timer);
        reject(new Error(`timed out after ${ms}ms`));
      }
    }, 100);
  });
}

const skip = smokeSkipReason(process.env);
if (skip !== null) {
  console.log(skip);
  process.exit(0);
}

const stageName = stageArg(process.argv);
if (stageName !== 'dev' && stageName !== 'demo') {
  console.error('Smoke runs on dev and demo only.');
  process.exit(1);
}

const stage = loadStageConfig(stageName);
if (!stage.simulation || stage.identityPoolId === null || stage.iotEndpoint === null) {
  console.error(`stages/${stageName}.json needs simulation, identityPoolId and iotEndpoint.`);
  process.exit(1);
}

const stopped = smokeStopped(Date.now());
const stateTopic = topics.state(stage.stage, SMOKE_TILE);
const hzTopic = topics.hz(stage.stage, SMOKE_TILE);
const evtTopic = topics.evt(stage.stage, SMOKE_TILE);
const client = createIotClient();
let sawState = false;
let sawClear = false;
let clusterId: string | null = null;

client.onMessage((topic, payload) => {
  if (topic !== stateTopic) return;
  const parsed = TileState.safeParse(decodeJson(payload));
  if (!parsed.success) return;
  const mine = parsed.data.clusters.find((cluster) => cluster.hzs.includes(stopped.hz));
  if (mine !== undefined) {
    sawState = true;
    clusterId = mine.id;
  }
  if (clusterId !== null && parsed.data.cleared.includes(clusterId)) sawClear = true;
});

try {
  await client.connect(stage);
  await client.subscribe([hzTopic, stateTopic]);
  await client.publish(evtTopic, JSON.stringify(stopped));
  await waitFor(() => sawState, SMOKE_DEADLINE_MS);
  await client.publish(evtTopic, JSON.stringify(smokeResumed(stopped, Date.now())));
  await waitFor(() => sawClear, SMOKE_DEADLINE_MS);
  console.log(`STOPPED ${stopped.hz} on ${stateTopic} within ${SMOKE_DEADLINE_MS}ms, then resumed`);
} catch (err) {
  if (sawState && !sawClear) {
    await client
      .publish(evtTopic, JSON.stringify(smokeResumed(stopped, Date.now())))
      .catch(() => undefined);
  }
  console.error(err instanceof Error ? err.message : 'smoke failed');
  process.exitCode = 1;
} finally {
  await client.disconnect();
}
