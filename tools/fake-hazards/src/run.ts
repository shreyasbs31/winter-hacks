import { HzPayload, topics } from '@kohra/core/contracts';
import { connect } from 'mqtt';
import { CYCLE_LENGTH, fakeStep, ulid, type FakeHazardOptions } from './scenario';

export interface RunOptions extends FakeHazardOptions {
  brokerUrl: string;
  intervalMs: number;
  log?: (line: string) => void;
}

/** Wakad flyover on tile `tek3y`. Trunk, so STOPPED and HARD_BRAKE can alert (FR-RLY-10). */
export const DEFAULT_PLACE = {
  lat: 18.603906,
  lon: 73.776866,
  hdg: 130,
  road: {
    way: 238749729,
    dir: 1,
    cls: 'trunk',
    layer: 1,
    s: 250,
    name: 'Maharastra Bhushan DR Shree Nanasahesb Dharmadhikari Flyover',
  },
} as const satisfies Omit<FakeHazardOptions, 'stage'>;

/**
 * Publishes one hazard lifecycle step per interval, as the cloud would: the event on
 * `hz/{gh5}` (fast path) and the retained TileState on `state/{gh5}` (state path).
 */
export async function startFakeHazards(opts: RunOptions): Promise<{ stop: () => Promise<void> }> {
  const log = opts.log ?? ((line: string) => console.log(line));
  const client = connect(opts.brokerUrl, {
    protocolVersion: 4,
    clientId: `fake-hazards-${Date.now()}`,
  });
  await new Promise<void>((resolve, reject) => {
    client.once('connect', () => resolve());
    client.once('error', reject);
  });

  let step = 0;
  let tileSeq = 0;
  let hz = ulid(Date.now());
  let since = Date.now();

  const publish = (topic: string, body: unknown, retain: boolean): Promise<void> =>
    new Promise((resolve, reject) =>
      client.publish(topic, JSON.stringify(body), { qos: 1, retain }, (err) =>
        err ? reject(err) : resolve(),
      ),
    );

  const tick = async (): Promise<void> => {
    const now = Date.now();
    tileSeq += 1;
    const out = fakeStep(opts, hz, step, tileSeq, now, since);
    HzPayload.parse(out.hz);
    await publish(topics.hz(opts.stage, out.gh5), out.hz, false);
    await publish(topics.state(opts.stage, out.gh5), out.state, true);
    log(`[fake-hazards] ${out.label} on tile ${out.gh5} (hz ${hz})`);
    step += 1;
    if (step === CYCLE_LENGTH) {
      step = 0;
      hz = ulid(now);
      since = now;
    }
  };

  let busy = false;
  const run = (): void => {
    if (busy) return;
    busy = true;
    tick()
      .catch((err: unknown) => log(`[fake-hazards] publish failed: ${String(err)}`))
      .finally(() => {
        busy = false;
      });
  };
  run();
  const timer = setInterval(run, opts.intervalMs);

  return {
    stop: async () => {
      clearInterval(timer);
      await client.endAsync();
    },
  };
}
