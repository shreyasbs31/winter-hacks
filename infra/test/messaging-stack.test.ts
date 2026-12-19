import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { topics } from '@kohra/core/contracts';
import type { StageConfig } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/app';
import { messagingNames } from '../lib/messaging-stack';
import { loadStage } from '../lib/stage';

interface Resource {
  readonly Type: string;
  readonly Properties: Record<string, unknown>;
  readonly DeletionPolicy?: string;
  readonly UpdateReplacePolicy?: string;
  readonly DependsOn?: readonly string[];
}

interface Statement {
  readonly Effect?: string;
  readonly Action?: string | readonly string[];
  readonly Resource?: unknown;
}

interface RuleAction {
  readonly Republish?: Record<string, unknown>;
  readonly Kinesis?: Record<string, unknown>;
  readonly [other: string]: unknown;
}

interface RulePayload {
  readonly Sql: string;
  readonly AwsIotSqlVersion?: string;
  readonly RuleDisabled?: boolean;
  readonly Actions: readonly RuleAction[];
  readonly ErrorAction?: unknown;
}

function templateFor(stage: StageConfig): Template {
  return Template.fromStack(buildApp(new App(), stage).messaging);
}

function resources(template: Template): Record<string, Resource> {
  const json = template.toJSON() as { Resources: Record<string, Resource> };
  return json.Resources;
}

function ofType(template: Template, type: string): [string, Resource][] {
  return Object.entries(resources(template)).filter(([, resource]) => resource.Type === type);
}

function streamId(template: Template): string {
  const streams = ofType(template, 'AWS::Kinesis::Stream');
  expect(streams).toHaveLength(1);
  return streams[0]?.[0] ?? '';
}

function rule(template: Template, name: string): RulePayload {
  const found = ofType(template, 'AWS::IoT::TopicRule').filter(
    ([, resource]) => resource.Properties.RuleName === name,
  );
  expect(found, name).toHaveLength(1);
  return found[0]?.[1].Properties.TopicRulePayload as RulePayload;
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

function roleId(template: Template, roleName: string): string {
  const id = ofType(template, 'AWS::IAM::Role').find(
    ([, resource]) => resource.Properties.RoleName === roleName,
  )?.[0];
  expect(id, roleName).toBeDefined();
  return id ?? '';
}

function statementsForRole(template: Template, roleName: string): Statement[] {
  const id = roleId(template, roleName);
  return ofType(template, 'AWS::IAM::Policy').flatMap(([, resource]) => {
    if (!JSON.stringify(resource.Properties.Roles).includes(`"${id}"`)) return [];
    return readStatements(resource.Properties.PolicyDocument);
  });
}

function actions(statement: Statement): readonly string[] {
  if (statement.Action === undefined) return [];
  return typeof statement.Action === 'string' ? [statement.Action] : statement.Action;
}

function allActions(statements: readonly Statement[]): string[] {
  return [...new Set(statements.flatMap(actions))].sort();
}

function resourcesFor(statements: readonly Statement[], action: string): string {
  return JSON.stringify(
    statements.filter((statement) => actions(statement).includes(action)).map((s) => s.Resource),
  );
}

/** The role a rule action runs as, as the logical id inside its `Fn::GetAtt`. */
function actionRoleId(action: Record<string, unknown> | undefined): string {
  const arn = JSON.stringify(action?.RoleArn);
  return /"Fn::GetAtt":\["([^"]+)","Arn"\]/.exec(arn)?.[1] ?? '';
}

const STREAM_WRITE = ['kinesis:ListShards', 'kinesis:PutRecord', 'kinesis:PutRecords'];

describe('Messaging stack', () => {
  const dev = loadStage('dev');
  const devTemplate = templateFor(dev);
  const names = messagingNames('dev');
  const devStream = streamId(devTemplate);

  it('FR-RLY-03 the fast rule republishes onto hz with sts added, no device id and no stream write', () => {
    const fast = rule(devTemplate, 'kohra_evt_fast_dev');
    expect(fast.Sql).toBe("SELECT *, timestamp() as sts FROM 'kohra/v1/dev/evt/+'");
    expect(fast.Sql).not.toContain('clientid');
    expect(fast.Sql).not.toContain('did');
    expect(fast.AwsIotSqlVersion).toBe('2016-03-23');
    expect(fast.RuleDisabled).toBe(false);
    expect(fast.Actions).toHaveLength(1);
    const republish = fast.Actions[0]?.Republish;
    expect(Object.keys(fast.Actions[0] ?? {})).toEqual(['Republish']);
    expect(republish?.Topic).toBe('kohra/v1/dev/hz/${topic(5)}');
    expect(republish?.Topic).not.toContain('topic(4)');
    expect(republish?.Qos).toBe(1);
    expect(Object.keys(republish ?? {}).sort()).toEqual(['Qos', 'RoleArn', 'Topic']);
    expect(actionRoleId(republish)).toBe(roleId(devTemplate, names.roles.fast));
  });

  it('FR-RLY-03 the fast path needs no service: no Lambda, queue, event source or consumer', () => {
    const types = Object.values(resources(devTemplate)).map((resource) => resource.Type);
    expect([...new Set(types)].sort()).toEqual([
      'AWS::IAM::Policy',
      'AWS::IAM::Role',
      'AWS::IoT::TopicRule',
      'AWS::Kinesis::Stream',
    ]);
    devTemplate.resourceCountIs('AWS::IoT::TopicRule', 5);
    devTemplate.resourceCountIs('AWS::IAM::Role', 5);
    for (const type of [
      'AWS::Lambda::Function',
      'AWS::Lambda::EventSourceMapping',
      'AWS::SQS::Queue',
      'AWS::Kinesis::StreamConsumer',
    ]) {
      devTemplate.resourceCountIs(type, 0);
    }
  });

  it('FR-DET-08 the stream, state and ack rules add the device id from the connection and partition by home', () => {
    const expected: [string, string][] = [
      ['kohra_evt_stream_dev', 'kohra/v1/dev/evt/+'],
      ['kohra_evt_state_dev', topics.ruleEvtState('dev')],
      ['kohra_ack_dev', topics.ruleAck('dev')],
    ];
    expect(expected.map(([, from]) => from)).toEqual([
      'kohra/v1/dev/evt/+',
      '$aws/rules/kohra_evt_state_dev',
      '$aws/rules/kohra_ack_dev',
    ]);
    const roleFor: Record<string, string> = {
      kohra_evt_stream_dev: names.roles.stream,
      kohra_evt_state_dev: names.roles.state,
      kohra_ack_dev: names.roles.ack,
    };
    for (const [name, from] of expected) {
      const payload = rule(devTemplate, name);
      expect(payload.Sql).toBe(`SELECT *, clientid() as did, timestamp() as sts FROM '${from}'`);
      expect(payload.AwsIotSqlVersion).toBe('2016-03-23');
      expect(payload.Actions).toHaveLength(1);
      expect(Object.keys(payload.Actions[0] ?? {})).toEqual(['Kinesis']);
      const kinesis = payload.Actions[0]?.Kinesis;
      expect(kinesis?.PartitionKey).toBe('${home}');
      expect(kinesis?.StreamName).toEqual({ Ref: devStream });
      expect(actionRoleId(kinesis)).toBe(roleId(devTemplate, roleFor[name] ?? ''));
    }
  });

  it('FR-DET-08 the responder rule adds no device id and republishes to the marker tile and the stream', () => {
    const revt = rule(devTemplate, 'kohra_revt_dev');
    expect(revt.Sql).toBe("SELECT *, timestamp() as sts FROM '$aws/rules/kohra_revt_dev'");
    expect(revt.Sql).not.toContain('clientid');
    expect(revt.AwsIotSqlVersion).toBe('2016-03-23');
    expect(revt.Actions).toHaveLength(2);
    const republish = revt.Actions.find((action) => action.Republish)?.Republish;
    const kinesis = revt.Actions.find((action) => action.Kinesis)?.Kinesis;
    expect(republish?.Topic).toBe('kohra/v1/dev/hz/${gh5}');
    expect(republish?.Qos).toBe(1);
    expect(Object.keys(republish ?? {}).sort()).toEqual(['Qos', 'RoleArn', 'Topic']);
    expect(kinesis?.PartitionKey).toBe('${home}');
    expect(kinesis?.StreamName).toEqual({ Ref: devStream });
    const revtRole = roleId(devTemplate, names.roles.revt);
    expect(actionRoleId(republish)).toBe(revtRole);
    expect(actionRoleId(kinesis)).toBe(revtRole);
  });

  it('NFR-07 each rule role holds only its own rights: hz publish and this stream', () => {
    const hz = 'topic/kohra/v1/dev/hz/*';
    const fast = statementsForRole(devTemplate, names.roles.fast);
    expect(allActions(fast)).toEqual(['iot:Publish']);
    expect(resourcesFor(fast, 'iot:Publish')).toContain(hz);

    for (const key of ['stream', 'state', 'ack'] as const) {
      const statements = statementsForRole(devTemplate, names.roles[key]);
      expect(allActions(statements)).toEqual(STREAM_WRITE);
      expect(JSON.stringify(statements.map((s) => s.Resource))).toBe(
        JSON.stringify([{ 'Fn::GetAtt': [devStream, 'Arn'] }]),
      );
    }

    const revt = statementsForRole(devTemplate, names.roles.revt);
    expect(allActions(revt)).toEqual([...STREAM_WRITE, 'iot:Publish'].sort());
    expect(resourcesFor(revt, 'iot:Publish')).toContain(hz);
    expect(resourcesFor(revt, 'kinesis:PutRecord')).toBe(
      JSON.stringify([{ 'Fn::GetAtt': [devStream, 'Arn'] }]),
    );

    for (const roleName of Object.values(names.roles)) {
      const statements = statementsForRole(devTemplate, roleName);
      const publish = resourcesFor(statements, 'iot:Publish');
      expect(publish).not.toContain('/evt/');
      expect(publish).not.toContain('/state/');
      expect(publish).not.toContain('/ops/');
      expect(publish).not.toContain('simctl');
      expect(publish.match(/topic\//g)?.length ?? 0).toBeLessThanOrEqual(1);
      expect(statements.every((s) => s.Effect === 'Allow')).toBe(true);
    }
    for (const [key, ruleName] of Object.entries(names.rules)) {
      const roleName = names.roles[key as keyof typeof names.roles];
      const policyIds = ofType(devTemplate, 'AWS::IAM::Policy')
        .filter(([, p]) =>
          JSON.stringify(p.Properties.Roles).includes(`"${roleId(devTemplate, roleName)}"`),
        )
        .map(([id]) => id);
      const ruleResource = ofType(devTemplate, 'AWS::IoT::TopicRule').find(
        ([, r]) => r.Properties.RuleName === ruleName,
      )?.[1];
      expect(policyIds).toHaveLength(1);
      expect(ruleResource?.DependsOn).toEqual(expect.arrayContaining(policyIds));
    }

    const text = JSON.stringify(resources(devTemplate));
    expect(text).not.toContain('iot:RetainPublish');
    expect(text).not.toContain('iot:Subscribe');
    expect(text).not.toContain('iot:Receive');
    expect(text).not.toContain('kms:');

    for (const [, role] of ofType(devTemplate, 'AWS::IAM::Role')) {
      expect(JSON.stringify(role.Properties.AssumeRolePolicyDocument)).toContain(
        '"Service":"iot.amazonaws.com"',
      );
    }
    expect(
      ofType(devTemplate, 'AWS::IAM::Role')
        .map(([, r]) => r.Properties.RoleName)
        .sort(),
    ).toEqual([
      'kohra-rule-ack-dev',
      'kohra-rule-fast-dev',
      'kohra-rule-revt-dev',
      'kohra-rule-state-dev',
      'kohra-rule-stream-dev',
    ]);
  });

  it('NFR-08 the stream keeps records 24 hours, AWS-managed encryption, deleted with the stack; rules log nothing', () => {
    devTemplate.hasResource('AWS::Kinesis::Stream', {
      DeletionPolicy: 'Delete',
      UpdateReplacePolicy: 'Delete',
      Properties: {
        Name: 'kohra-events-dev',
        RetentionPeriodHours: 24,
        StreamEncryption: { EncryptionType: 'KMS', KeyId: 'alias/aws/kinesis' },
      },
    });
    devTemplate.resourceCountIs('AWS::KMS::Key', 0);
    devTemplate.resourceCountIs('AWS::Logs::LogGroup', 0);
    for (const [, resource] of ofType(devTemplate, 'AWS::IoT::TopicRule')) {
      const payload = resource.Properties.TopicRulePayload as RulePayload;
      expect(payload.ErrorAction).toBeUndefined();
      for (const action of payload.Actions) {
        expect(Object.keys(action).every((k) => k === 'Republish' || k === 'Kinesis')).toBe(true);
      }
    }
  });

  it('NFR-13 the messaging stack is Kohra-dev-Messaging with 2 provisioned shards and the cost tags', () => {
    const { messaging } = buildApp(new App(), dev);
    expect(messaging.stackName).toBe('Kohra-dev-Messaging');
    expect(messaging.region).toBe('ap-south-1');
    devTemplate.hasResourceProperties('AWS::Kinesis::Stream', {
      ShardCount: 2,
      StreamModeDetails: { StreamMode: 'PROVISIONED' },
      Tags: [
        { Key: 'project', Value: 'kohra' },
        { Key: 'stage', Value: 'dev' },
      ],
    });
    devTemplate.hasResourceProperties('AWS::IoT::TopicRule', {
      RuleName: 'kohra_evt_fast_dev',
      Tags: [
        { Key: 'project', Value: 'kohra' },
        { Key: 'stage', Value: 'dev' },
      ],
    });
    const outputs = (devTemplate.toJSON() as { Outputs: Record<string, unknown> }).Outputs;
    expect(Object.keys(outputs).sort()).toEqual(['StreamArn', 'StreamName']);
    expect(JSON.stringify(devTemplate.toJSON())).not.toContain('Fn::ImportValue');
  });

  it('FR-RLY-03, FR-DET-08 a sandbox stage gets its own stream, rule names and topics', () => {
    const sandbox = templateFor(loadStage('sbx-muhir'));
    const sandboxNames = messagingNames('sbx-muhir');
    const fast = rule(sandbox, 'kohra_evt_fast_sbx_muhir');
    expect(fast.Sql).toBe("SELECT *, timestamp() as sts FROM 'kohra/v1/sbx-muhir/evt/+'");
    expect(fast.Actions[0]?.Republish?.Topic).toBe('kohra/v1/sbx-muhir/hz/${topic(5)}');
    expect(rule(sandbox, 'kohra_evt_stream_sbx_muhir').Sql).toContain("'kohra/v1/sbx-muhir/evt/+'");
    expect(rule(sandbox, 'kohra_evt_state_sbx_muhir').Sql).toContain(
      "FROM '$aws/rules/kohra_evt_state_sbx_muhir'",
    );
    expect(rule(sandbox, 'kohra_ack_sbx_muhir').Sql).toContain(
      "FROM '$aws/rules/kohra_ack_sbx_muhir'",
    );
    const revt = rule(sandbox, 'kohra_revt_sbx_muhir');
    expect(revt.Sql).toContain("FROM '$aws/rules/kohra_revt_sbx_muhir'");
    expect(revt.Actions.find((a) => a.Republish)?.Republish?.Topic).toBe(
      'kohra/v1/sbx-muhir/hz/${gh5}',
    );
    sandbox.hasResourceProperties('AWS::Kinesis::Stream', { Name: 'kohra-events-sbx-muhir' });
    expect(
      resourcesFor(statementsForRole(sandbox, sandboxNames.roles.fast), 'iot:Publish'),
    ).toContain('topic/kohra/v1/sbx-muhir/hz/*');
    expect(sandboxNames.roles.revt).toBe('kohra-rule-revt-sbx-muhir');

    const devRules = Object.values(names.rules);
    for (const name of Object.values(sandboxNames.rules)) expect(devRules).not.toContain(name);
    expect(buildApp(new App(), loadStage('demo')).messaging.stackName).toBe('Kohra-demo-Messaging');
    templateFor(loadStage('demo')).hasResource('AWS::Kinesis::Stream', {
      DeletionPolicy: 'Delete',
      Properties: { Name: 'kohra-events-demo' },
    });
  });
});
