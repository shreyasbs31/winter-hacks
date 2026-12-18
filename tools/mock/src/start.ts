import { DEFAULT_PLACE, startFakeHazards } from '@kohra/fake-hazards';
import { parseArgs } from 'node:util';
import { startBroker } from './broker';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    'ws-port': { type: 'string', default: '9001' },
    'tcp-port': { type: 'string', default: '1883' },
    lat: { type: 'string' },
    lon: { type: 'string' },
    every: { type: 'string', default: '10' },
    'no-fake': { type: 'boolean', default: false },
    quiet: { type: 'boolean', default: false },
  },
});

const log = (line: string): void => console.log(line);
const broker = await startBroker({
  wsPort: Number(values['ws-port']),
  tcpPort: Number(values['tcp-port']),
  log: values.quiet ? undefined : log,
});
log(`[mock] MQTT over WebSocket ws://localhost:${broker.wsPort} (stages/local.json brokerUrl)`);
log(`[mock] MQTT over TCP mqtt://127.0.0.1:${broker.tcpPort}`);

const fake = values['no-fake']
  ? undefined
  : await startFakeHazards({
      ...DEFAULT_PLACE,
      stage: 'local',
      lat: values.lat === undefined ? DEFAULT_PLACE.lat : Number(values.lat),
      lon: values.lon === undefined ? DEFAULT_PLACE.lon : Number(values.lon),
      brokerUrl: `mqtt://127.0.0.1:${broker.tcpPort}`,
      intervalMs: Number(values.every) * 1000,
      log,
    });

const shutdown = async (): Promise<void> => {
  await fake?.stop();
  await broker.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
