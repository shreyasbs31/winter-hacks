import { App } from 'aws-cdk-lib';
import { buildApp } from '../lib/app';
import { loadStage } from '../lib/stage';

const app = new App();
const stage: unknown = app.node.tryGetContext('stage');
if (typeof stage !== 'string') {
  throw new Error('Pass the stage: cdk <command> -c stage=<dev|demo|sbx-name>');
}
buildApp(app, loadStage(stage));
app.synth();
