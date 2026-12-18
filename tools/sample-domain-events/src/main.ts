import { parseArgs } from 'node:util';
import { buildSamples, toLambdaEvents, toPutEvents } from './samples';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    format: { type: 'string', default: 'lambda' },
    stage: { type: 'string', default: 'dev' },
  },
});

const samples = buildSamples(Date.now());

if (values.format === 'put-events') {
  console.log(JSON.stringify(toPutEvents(values.stage, samples), null, 2));
} else if (values.format === 'lambda') {
  console.log(JSON.stringify(toLambdaEvents(samples), null, 2));
} else {
  console.error('--format must be lambda or put-events');
  process.exit(1);
}
