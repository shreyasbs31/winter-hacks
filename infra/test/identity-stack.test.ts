import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { topics } from '@kohra/core/contracts';
import type { StageConfig } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/app';
import { identityNames } from '../lib/identity-stack';
import { loadStage } from '../lib/stage';

interface Statement {
  readonly Effect?: string;
  readonly Action?: string | readonly string[];
  readonly Resource?: unknown;
}

function star(topic: string): string {
  return topic.replace(/\/[^/]+$/, '/*');
}

function templateFor(stage: StageConfig): Template {
  return Template.fromStack(buildApp(new App(), stage).identity);
}

function resources(
  template: Template,
): Record<string, { Type: string; Properties: Record<string, unknown> }> {
  const json = template.toJSON() as {
    Resources: Record<string, { Type: string; Properties: Record<string, unknown> }>;
  };
  return json.Resources;
}

function isStatement(value: unknown): value is Statement {
  return typeof value === 'object' && value !== null && 'Action' in value;
}

function readStatements(policyDocument: unknown): Statement[] {
  if (
    typeof policyDocument !== 'object' ||
    policyDocument === null ||
    !('Statement' in policyDocument)
  ) {
    return [];
  }
  const statement: unknown = policyDocument.Statement;
  const list: unknown[] = Array.isArray(statement) ? statement : [statement];
  return list.filter(isStatement);
}

function statementsForRole(template: Template, roleName: string): Statement[] {
  const all = resources(template);
  const roleId = Object.entries(all).find(
    ([, resource]) =>
      resource.Type === 'AWS::IAM::Role' && resource.Properties.RoleName === roleName,
  )?.[0];
  expect(roleId, roleName).toBeDefined();
  return Object.values(all).flatMap((resource) => {
    if (resource.Type !== 'AWS::IAM::Policy') return [];
    if (!JSON.stringify(resource.Properties.Roles).includes(`"${roleId}"`)) return [];
    return readStatements(resource.Properties.PolicyDocument);
  });
}

function actions(statement: Statement): readonly string[] {
  if (statement.Action === undefined) return [];
  return typeof statement.Action === 'string' ? [statement.Action] : statement.Action;
}

function resourcesFor(statements: readonly Statement[], action: string): string {
  return JSON.stringify(
    statements.filter((statement) => actions(statement).includes(action)).map((s) => s.Resource),
  );
}

function iotPolicyText(template: Template, policyName: string): string {
  const found = Object.values(resources(template)).filter(
    (resource) =>
      resource.Type === 'AWS::IoT::Policy' && resource.Properties.PolicyName === policyName,
  );
  expect(found).toHaveLength(1);
  return JSON.stringify(found[0]?.Properties.PolicyDocument);
}

function roleNames(template: Template): string[] {
  return Object.values(resources(template))
    .filter((resource) => resource.Type === 'AWS::IAM::Role')
    .map((resource) => resource.Properties.RoleName)
    .filter((name): name is string => typeof name === 'string');
}

describe('Identity stack', () => {
  const dev = loadStage('dev');
  const devTemplate = templateFor(dev);
  const names = identityNames('dev');
  const driver = statementsForRole(devTemplate, names.driverRole);

  it('NFR-07 the driver connects only as its own identity and publishes only its three topics', () => {
    const connect = resourcesFor(driver, 'iot:Connect');
    expect(connect).toContain('client/${cognito-identity.amazonaws.com:sub}');
    expect(connect).not.toContain('client/*');
    expect(connect).not.toContain('sim-*');

    const publish = resourcesFor(driver, 'iot:Publish');
    expect(publish).toContain(`topic/${star(topics.evt('dev', 'bbbbb'))}`);
    expect(publish).toContain(`topic/${topics.ruleEvtState('dev')}`);
    expect(publish).toContain(`topic/${topics.ruleAck('dev')}`);
    expect(publish).not.toContain('/hz/');
    expect(publish).not.toContain('/state/');
    expect(publish).not.toContain('/ops/');
    expect(publish).not.toContain('/sim/');
    expect(publish).not.toContain('simctl');
    expect(publish).not.toContain(topics.ruleRevt('dev'));

    const subscribe = resourcesFor(driver, 'iot:Subscribe');
    expect(subscribe).toContain(`topicfilter/${star(topics.hz('dev', 'bbbbb'))}`);
    expect(subscribe).toContain(`topicfilter/${star(topics.state('dev', 'bbbbb'))}`);
    expect(subscribe).not.toContain('ops');
    expect(subscribe).not.toContain('/evt/');
    expect(subscribe).not.toContain('simctl');

    const receive = resourcesFor(driver, 'iot:Receive');
    expect(receive).not.toContain('ops');
    expect(receive).not.toContain('/evt/');

    const role = Object.values(resources(devTemplate)).find(
      (resource) =>
        resource.Type === 'AWS::IAM::Role' && resource.Properties.RoleName === names.driverRole,
    );
    const trust = JSON.stringify(role?.Properties.AssumeRolePolicyDocument);
    expect(trust).toContain('cognito-identity.amazonaws.com');
    expect(trust).toContain('unauthenticated');
    expect(trust).not.toContain('"authenticated"');
  });

  it('FR-CON-01 responders and admins differ, and drivers have no console topics', () => {
    devTemplate.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'responders' });
    devTemplate.hasResourceProperties('AWS::Cognito::UserPoolGroup', { GroupName: 'admins' });
    devTemplate.hasResourceProperties('AWS::Cognito::UserPool', {
      UserPoolName: names.userPool,
      UsernameAttributes: ['email'],
      AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
      UserPoolTier: 'LITE',
    });
    devTemplate.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      ClientName: names.userPoolClient,
      ExplicitAuthFlows: ['ALLOW_USER_SRP_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH'],
    });
    const clients = Object.values(resources(devTemplate)).filter(
      (r) => r.Type === 'AWS::Cognito::UserPoolClient',
    );
    expect(clients).toHaveLength(1);
    expect(clients[0]?.Properties.GenerateSecret).not.toBe(true);

    devTemplate.hasResourceProperties('AWS::Cognito::IdentityPool', {
      IdentityPoolName: names.identityPool,
      AllowUnauthenticatedIdentities: true,
      AllowClassicFlow: false,
    });
    devTemplate.hasResourceProperties('AWS::Cognito::IdentityPoolRoleAttachment', {
      RoleMappings: {
        console: {
          Type: 'Rules',
          AmbiguousRoleResolution: 'AuthenticatedRole',
          RulesConfiguration: {
            Rules: [{ Claim: 'cognito:groups', MatchType: 'Contains', Value: 'admins' }],
          },
        },
      },
    });

    const responder = statementsForRole(devTemplate, names.responderRole);
    const admin = statementsForRole(devTemplate, names.adminRole);
    const responderPublish = resourcesFor(responder, 'iot:Publish');
    const adminPublish = resourcesFor(admin, 'iot:Publish');
    expect(responderPublish).toContain(topics.ruleRevt('dev'));
    expect(responderPublish).not.toContain('simctl');
    expect(adminPublish).toContain(topics.ruleRevt('dev'));
    expect(adminPublish).toContain(topics.simctl('dev'));

    const responderRead = resourcesFor(responder, 'iot:Subscribe');
    expect(responderRead).toContain(star(topics.opsClusters('dev')));
    expect(responderRead).toContain(star(topics.sim('dev', 'run')));
    expect(resourcesFor(driver, 'iot:Subscribe')).not.toContain('ops');

    const consoleIot = iotPolicyText(devTemplate, names.consolePolicy);
    const adminIot = iotPolicyText(devTemplate, names.adminPolicy);
    expect(consoleIot).toContain(topics.ruleRevt('dev'));
    expect(consoleIot).not.toContain('simctl');
    expect(adminIot).toContain(topics.simctl('dev'));
    expect(consoleIot).toContain('client/${cognito-identity.amazonaws.com:sub}');
    expect(devTemplate.findResources('AWS::IoT::PolicyPrincipalAttachment')).toEqual({});
  });

  it('NFR-07 the simulator role is absent when simulation is false', () => {
    const quiet = templateFor({ ...dev, simulation: false });
    expect(roleNames(quiet).sort()).toEqual(
      [names.adminRole, names.driverRole, names.responderRole].sort(),
    );
    const responder = resourcesFor(statementsForRole(quiet, names.responderRole), 'iot:Subscribe');
    expect(responder).not.toContain('/sim/');
    expect(resourcesFor(statementsForRole(quiet, names.adminRole), 'iot:Publish')).toContain(
      topics.simctl('dev'),
    );

    expect(roleNames(devTemplate).sort()).toEqual(
      [names.adminRole, names.driverRole, names.responderRole, names.simulatorRole].sort(),
    );
    const simulator = statementsForRole(devTemplate, names.simulatorRole);
    const publish = resourcesFor(simulator, 'iot:Publish');
    expect(publish).toContain(star(topics.evt('dev', 'bbbbb')));
    expect(publish).toContain(topics.ruleEvtState('dev'));
    expect(publish).toContain(topics.ruleAck('dev'));
    expect(publish).toContain(star(topics.sim('dev', 'run')));
    expect(publish).not.toContain('ops');
    expect(resourcesFor(simulator, 'iot:Connect')).toContain('client/sim-*');
    expect(resourcesFor(simulator, 'iot:Connect')).not.toContain(
      'cognito-identity.amazonaws.com:sub',
    );
    const read = resourcesFor(simulator, 'iot:Subscribe');
    expect(read).toContain(topics.simctl('dev'));
    expect(read).toContain(star(topics.hz('dev', 'bbbbb')));
    expect(read).not.toContain('ops');
  });

  it('NFR-07 a sandbox has no simulator role', () => {
    const sandbox = templateFor(loadStage('sbx-muhir'));
    const sandboxNames = identityNames('sbx-muhir');
    expect(roleNames(sandbox)).not.toContain(sandboxNames.simulatorRole);
    const publish = resourcesFor(
      statementsForRole(sandbox, sandboxNames.driverRole),
      'iot:Publish',
    );
    expect(publish).toContain(topics.ruleEvtState('sbx-muhir'));
    expect(publish).toContain('kohra/v1/sbx-muhir/evt/*');
    expect(publish).toContain('kohra_evt_state_sbx_muhir');
    expect(
      resourcesFor(statementsForRole(sandbox, sandboxNames.responderRole), 'iot:Subscribe'),
    ).not.toContain('/sim/');
  });

  it('NFR-07 demo retains the user pool and the identity pool, and dev deletes them', () => {
    const demo = templateFor(loadStage('demo'));
    demo.hasResource('AWS::Cognito::UserPool', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
    demo.hasResource('AWS::Cognito::IdentityPool', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
    });
    expect(roleNames(demo)).toContain(identityNames('demo').simulatorRole);

    devTemplate.hasResource('AWS::Cognito::UserPool', {
      DeletionPolicy: 'Delete',
      UpdateReplacePolicy: 'Delete',
    });
    devTemplate.hasResource('AWS::Cognito::IdentityPool', {
      DeletionPolicy: 'Delete',
      UpdateReplacePolicy: 'Delete',
    });
    const sandbox = templateFor(loadStage('sbx-shreyas'));
    sandbox.hasResource('AWS::Cognito::UserPool', { DeletionPolicy: 'Delete' });
    sandbox.hasResource('AWS::Cognito::IdentityPool', { DeletionPolicy: 'Delete' });
  });

  it('NFR-13 the identity stack carries the project and stage cost tags', () => {
    const app = new App();
    const { identity } = buildApp(app, dev);
    expect(identity.stackName).toBe('Kohra-dev-Identity');
    devTemplate.hasResourceProperties('AWS::IAM::Role', {
      RoleName: names.driverRole,
      Tags: [
        { Key: 'project', Value: 'kohra' },
        { Key: 'stage', Value: 'dev' },
      ],
    });
    const outputs = (devTemplate.toJSON() as { Outputs: Record<string, { Value: unknown }> })
      .Outputs;
    expect(Object.keys(outputs).sort()).toEqual([
      'AdminIotPolicyName',
      'ConsoleIotPolicyName',
      'IdentityPoolId',
      'UserPoolClientId',
      'UserPoolId',
    ]);
  });
});
