import { TileState, config, topics } from '@kohra/core/contracts';
import { createIotClient, decodeJson } from '@kohra/iot-client';
import { loadStageConfig } from '@kohra/iot-client/node';
import { liveBrake } from './live-brake';

/**
 * One firing of the schedule. EventBridge Scheduler cannot run more often than once a minute
 * (TD 4 S3), which is also `rate(1 minute)` on the Hazard stack. Not a beacon lifetime.
 */
const SCHEDULE_INTERVAL_S = 60;

function stageArg(argv: readonly string[]): string {
  const inline = argv.find((arg) => arg.startsWith('--stage='));
  if (inline !== undefined) return inline.slice('--stage='.length);
  const index = argv.indexOf('--stage');
  const next = index >= 0 ? argv[index + 1] : undefined;
  if (next !== undefined && !next.startsWith('-')) return next;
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
    }, 1000);
  });
}

const waitMs = (config.ttl.amberS + config.hazard.sweeperLoopGapS + SCHEDULE_INTERVAL_S) * 1000;
const stageName = stageArg(process.argv);
if (stageName !== 'dev' && stageName !== 'demo') {
  console.error('The hard-brake check runs on dev and demo only.');
  process.exit(1);
}

const stage = loadStageConfig(stageName);
if (!stage.simulation || stage.identityPoolId === null || stage.iotEndpoint === null) {
  console.error(`stages/${stageName}.json needs simulation, identityPoolId and iotEndpoint.`);
  process.exit(1);
}

const brake = liveBrake(Date.now());
const clusterId = `C-${brake.hz}`;
const stateTopic = topics.state(stage.stage, brake.home);
const evtTopic = topics.evt(stage.stage, brake.gh5);
const client = createIotClient();
let cleared = false;

client.onMessage((topic, payload) => {
  if (topic !== stateTopic) return;
  const parsed = TileState.safeParse(decodeJson(payload));
  if (!parsed.success) return;
  if (parsed.data.cleared.includes(clusterId)) cleared = true;
});

console.log(
  `Publishing HARD_BRAKE ${brake.hz} on ${evtTopic} at road s ${brake.road.s}. Waiting up to ${Math.round(waitMs / 1000)}s for ${clusterId} in cleared on ${stateTopic}. The first look can take about two minutes.`,
);

try {
  await client.connect(stage);
  await client.subscribe([stateTopic]);
  await client.publish(evtTopic, JSON.stringify(brake));
  await waitFor(() => cleared, waitMs);
  console.log(`HARD_BRAKE ${brake.hz} listed in cleared on ${stateTopic}`);
} catch (err) {
  console.error(err instanceof Error ? err.message : 'hard-brake check failed');
  console.error(
    'Run this command once more. A second miss is the failure. The 10-minute stop is a unit test, not this check.',
  );
  process.exitCode = 1;
} finally {
  await client.disconnect();
}
