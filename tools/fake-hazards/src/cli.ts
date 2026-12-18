import { parseArgs } from 'node:util';
import { DEFAULT_PLACE, startFakeHazards } from './run';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    broker: { type: 'string', default: process.env.KOHRA_MOCK_BROKER ?? 'mqtt://127.0.0.1:1883' },
    lat: { type: 'string' },
    lon: { type: 'string' },
    every: { type: 'string', default: '10' },
  },
});

const lat = values.lat === undefined ? DEFAULT_PLACE.lat : Number(values.lat);
const lon = values.lon === undefined ? DEFAULT_PLACE.lon : Number(values.lon);

const fake = await startFakeHazards({
  ...DEFAULT_PLACE,
  stage: 'local',
  lat,
  lon,
  brokerUrl: values.broker,
  intervalMs: Number(values.every) * 1000,
});

const stop = (): void => {
  void fake.stop().then(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
