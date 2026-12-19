import { type App, type Environment, Tags } from 'aws-cdk-lib';
import type { StageConfig } from '@kohra/core/contracts';
import { CiStack } from './ci-stack';
import { HazardStack } from './hazard-stack';
import { IdentityStack } from './identity-stack';
import { IncidentStack } from './incident-stack';
import { MessagingStack } from './messaging-stack';
import { ALARM_EMAILS, ObservabilityStack } from './observability-stack';

export const GITHUB_REPOSITORY = 'shreyasbs31/winter-hacks';
export const DEPLOY_BRANCH = 'main';

/** Builds every stack for one stage. Stack construct IDs are what `cdk deploy <Stack>` selects. */
export function buildApp(
  app: App,
  stage: StageConfig,
  alarmEmails: readonly string[] = ALARM_EMAILS,
): {
  ci: CiStack;
  identity: IdentityStack;
  messaging: MessagingStack;
  hazard: HazardStack;
  observability: ObservabilityStack;
  incident: IncidentStack;
} {
  const account = process.env.CDK_DEFAULT_ACCOUNT;
  const env: Environment =
    account !== undefined && account !== ''
      ? { account, region: stage.region }
      : { region: stage.region };
  Tags.of(app).add('project', 'kohra');

  const ci = new CiStack(app, 'Ci', {
    stackName: 'KohraCi',
    env,
    repository: GITHUB_REPOSITORY,
  });
  Tags.of(ci).add('stage', 'shared');

  const identity = new IdentityStack(app, 'Identity', {
    stackName: `Kohra-${stage.stage}-Identity`,
    env,
    stageConfig: stage,
  });
  Tags.of(identity).add('stage', stage.stage);

  const messaging = new MessagingStack(app, 'Messaging', {
    stackName: `Kohra-${stage.stage}-Messaging`,
    env,
    stageConfig: stage,
  });
  Tags.of(messaging).add('stage', stage.stage);

  const hazard = new HazardStack(app, 'Hazard', {
    stackName: `Kohra-${stage.stage}-Hazard`,
    env,
    stageConfig: stage,
  });
  hazard.addDependency(messaging);
  Tags.of(hazard).add('stage', stage.stage);

  // Names only. No dependency on Hazard or Messaging, and no export (S-11).
  const observability = new ObservabilityStack(app, 'Observability', {
    stackName: `Kohra-${stage.stage}-Observability`,
    env,
    stageConfig: stage,
    alarmEmails,
  });
  Tags.of(observability).add('stage', stage.stage);

  // Names only. The bus and the console policy are looked up by stage name, with no export.
  const incident = new IncidentStack(app, 'Incident', {
    stackName: `Kohra-${stage.stage}-Incident`,
    env,
    stage,
  });
  Tags.of(incident).add('stage', stage.stage);

  return { ci, identity, messaging, hazard, observability, incident };
}
