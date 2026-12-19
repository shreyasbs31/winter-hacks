import { topics } from '@kohra/core/contracts';
import { createIotClient } from '../src/client';
import { memoryIdentityStore } from '../src/identity-store';
import { loadStageConfig } from '../src/node';

/** S-05 Node check, run by hand: connect to dev as a fresh identity, subscribe, disconnect. Never publishes. */
const stage = loadStageConfig('dev');
const filters = [topics.hz(stage.stage, 'ttnfv'), topics.state(stage.stage, 'ttnfv')];
const store = memoryIdentityStore();
const client = createIotClient({ identityStore: store });
client.onStatus((s) => console.log(`status: ${s}`));

try {
  await client.connect(stage);
  await client.subscribe(filters);
  console.log(`identity id: ${(await store.get()) ?? 'unknown'}`);
  console.log(`subscribed: ${filters.join(', ')}`);
  console.log(`status after subscribe: ${client.status()}`);
} catch (err) {
  for (let e: unknown = err; e instanceof Error; e = e.cause) console.error(e.message);
  process.exitCode = 1;
} finally {
  await client.disconnect();
}
