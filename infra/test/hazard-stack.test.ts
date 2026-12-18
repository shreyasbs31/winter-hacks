import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { config } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/app';
import { loadStage } from '../lib/stage';

const devApp = buildApp(new App(), loadStage('dev'));
const dev = Template.fromStack(devApp.hazard);

describe('Hazard stack', () => {
  it('FR-RLY-03 Hazard is registered beside Ci, Identity and Messaging', () => {
    expect(devApp.hazard.stackName).toBe('Kohra-dev-Hazard');
    expect(devApp.identity.stackName).toBe('Kohra-dev-Identity');
    expect(devApp.messaging.stackName).toBe('Kohra-dev-Messaging');
    expect(devApp.ci.stackName).toBe('KohraCi');
    expect(devApp.hazard.dependencies.map((dep) => dep.stackName)).toContain('Kohra-dev-Messaging');
    expect(buildApp(new App(), loadStage('demo')).hazard.stackName).toBe('Kohra-demo-Hazard');
  });

  it('FR-RLY-03 tables, bus, consumer and dead-letter queue follow TD 4 S2 and TD 7', () => {
    dev.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'kohra-hazards-dev',
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
      GlobalSecondaryIndexes: [
        Match.objectLike({
          IndexName: 'byExpiry',
          KeySchema: [
            { AttributeName: 'exp', KeyType: 'HASH' },
            { AttributeName: 'expSk', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'ALL' },
        }),
      ],
    });
    dev.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'kohra-devices-dev',
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }],
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    dev.hasResourceProperties('AWS::Events::EventBus', { Name: 'kohra-bus-dev' });
    dev.hasResourceProperties('AWS::SQS::Queue', {
      QueueName: 'kohra-hazard-dlq-dev',
      MessageRetentionPeriod: config.ops.dlqRetentionDays * 24 * 60 * 60,
    });
    dev.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'kohra-hazard-dev',
      Runtime: 'nodejs22.x',
      Timeout: 30,
      MemorySize: 256,
      Environment: {
        Variables: Match.objectLike({
          KOHRA_STAGE: 'dev',
          KOHRA_HAZARDS_TABLE: { Ref: Match.anyValue() },
          KOHRA_DEVICES_TABLE: { Ref: Match.anyValue() },
          KOHRA_BUS_NAME: { Ref: Match.anyValue() },
          KOHRA_HASH_SALT: { Ref: 'AWS::StackId' },
          KOHRA_TEST_AREAS: 'true',
          KOHRA_SIMULATION: 'true',
          KOHRA_IOT_ENDPOINT: 'aomj2jayoiwc7-ats.iot.ap-south-1.amazonaws.com',
        }),
      },
    });
    dev.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      StartingPosition: 'LATEST',
      BatchSize: config.kinesis.batchSize,
      MaximumBatchingWindowInSeconds: config.kinesis.batchWindowS,
      BisectBatchOnFunctionError: true,
      MaximumRetryAttempts: config.kinesis.retries,
      ParallelizationFactor: config.kinesis.parallelisation,
    });
    dev.hasResourceProperties('AWS::Logs::LogGroup', {
      RetentionInDays: config.ops.logRetentionDays,
    });
    for (const table of Object.values(dev.findResources('AWS::DynamoDB::Table'))) {
      expect(table.DeletionPolicy).toBe('Delete');
    }
  });

  it('NFR-07 the function publishes retained state and ops clusters, and not hz', () => {
    const json = JSON.stringify(dev.toJSON());
    expect(json).toContain('kohra-events-dev');
    expect(json).toContain('iot:Publish');
    expect(json).toContain('iot:RetainPublish');
    expect(json).toContain('kohra/v1/dev/state/*');
    expect(json).toContain('kohra/v1/dev/ops/clusters');
    expect(json).not.toContain('kohra/v1/dev/hz');
    expect(json).toContain('AWS::StackId');
    expect(json).not.toMatch(/arn:aws:[a-z0-9-]+:ap-south-1:\d{12}:/);
  });

  it('NFR-07 the sweeper runs each minute and does not publish hz', () => {
    expect(devApp.hazard.stackName).toBe('Kohra-dev-Hazard');
    expect(devApp.identity.stackName).toBe('Kohra-dev-Identity');
    expect(devApp.messaging.stackName).toBe('Kohra-dev-Messaging');
    expect(devApp.ci.stackName).toBe('KohraCi');
    dev.hasResourceProperties('AWS::Scheduler::Schedule', {
      Name: 'kohra-sweeper-dev',
      ScheduleExpression: 'rate(1 minute)',
      FlexibleTimeWindow: { Mode: 'OFF' },
      Target: Match.objectLike({
        RetryPolicy: Match.objectLike({ MaximumRetryAttempts: 0 }),
      }),
    });
    dev.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'kohra-sweeper-dev',
      Runtime: 'nodejs22.x',
      Timeout: config.hazard.sweeperLoops * config.hazard.sweeperLoopGapS,
      MemorySize: 256,
      Environment: {
        Variables: Match.objectLike({
          KOHRA_STAGE: 'dev',
          KOHRA_HAZARDS_TABLE: { Ref: Match.anyValue() },
          KOHRA_DEVICES_TABLE: { Ref: Match.anyValue() },
          KOHRA_BUS_NAME: { Ref: Match.anyValue() },
          KOHRA_IOT_ENDPOINT: 'aomj2jayoiwc7-ats.iot.ap-south-1.amazonaws.com',
        }),
      },
    });

    const sweeperId = logicalId(dev, 'AWS::Lambda::Function', 'kohra-sweeper-dev');
    const hazardId = logicalId(dev, 'AWS::Lambda::Function', 'kohra-hazard-dev');
    const hazardFn = resourceById(dev, 'AWS::Lambda::Function', hazardId);
    const sweeperFn = resourceById(dev, 'AWS::Lambda::Function', sweeperId);
    expect(prop(hazardFn, 'Timeout')).toBe(30);
    expect(prop(hazardFn, 'ReservedConcurrentExecutions')).toBeUndefined();
    expect(prop(sweeperFn, 'ReservedConcurrentExecutions')).toBeUndefined();
    expect(child(child(prop(hazardFn, 'Environment'), 'Variables'), 'KOHRA_HASH_SALT')).toEqual({
      Ref: 'AWS::StackId',
    });
    const sweeperVars = child(prop(sweeperFn, 'Environment'), 'Variables');
    expect(child(sweeperVars, 'KOHRA_HASH_SALT')).toBeUndefined();
    expect(child(sweeperVars, 'KOHRA_TEST_AREAS')).toBeUndefined();

    const sweeperPolicy = policiesFor(dev, roleId(prop(sweeperFn, 'Role')));
    expect(sweeperPolicy).toContain('iot:RetainPublish');
    expect(sweeperPolicy).toContain('kohra/v1/dev/state/*');
    expect(sweeperPolicy).toContain('kohra/v1/dev/ops/clusters');
    expect(sweeperPolicy).not.toContain('kohra/v1/dev/hz');
    expect(sweeperPolicy).not.toContain('kinesis:');
    expect(sweeperPolicy).not.toContain('simctl');

    const invoke = values(dev.findResources('AWS::IAM::Policy')).filter((policy) =>
      JSON.stringify(prop(policy, 'PolicyDocument') ?? {}).includes('lambda:InvokeFunction'),
    );
    expect(invoke).toHaveLength(1);
    const invokeText = JSON.stringify(invoke[0]);
    expect(sweeperId).not.toBe('');
    expect(invokeText).toContain(sweeperId);
    expect(invokeText).not.toContain(`"${hazardId}"`);

    const schedules = values(dev.findResources('AWS::Scheduler::Schedule'));
    expect(schedules).toHaveLength(1);
    expect(child(prop(schedules[0], 'Target'), 'DeadLetterConfig')).toBeUndefined();
    expect(JSON.stringify(schedules)).not.toContain('kohra-hazard-dlq');
    expect(JSON.stringify(schedules)).not.toContain('kohra-sweeper-dlq');
    expect(values(dev.findResources('AWS::Lambda::EventSourceMapping'))).toHaveLength(1);
    expect(values(dev.findResources('AWS::SQS::Queue'))).toHaveLength(1);

    const groups = values(dev.findResources('AWS::Logs::LogGroup'));
    expect(groups.length).toBeGreaterThanOrEqual(2);
    for (const group of groups) {
      expect(prop(group, 'RetentionInDays')).toBe(config.ops.logRetentionDays);
      expect(child(group, 'DeletionPolicy')).toBe('Delete');
    }
    const json = JSON.stringify(dev.toJSON());
    expect(json).not.toMatch(/arn:aws:[a-z0-9-]+:ap-south-1:\d{12}:/);
  });
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function values(found: unknown): readonly unknown[] {
  if (!isRecord(found)) return [];
  return Object.keys(found).map((key) => found[key]);
}

function child(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

function prop(resource: unknown, key: string): unknown {
  return child(child(resource, 'Properties'), key);
}

function logicalId(template: Template, type: string, functionName: string): string {
  const found = template.findResources(type);
  if (!isRecord(found)) return '';
  return Object.keys(found).find((id) => prop(found[id], 'FunctionName') === functionName) ?? '';
}

function resourceById(template: Template, type: string, id: string): unknown {
  const found = template.findResources(type);
  return isRecord(found) ? found[id] : undefined;
}

function roleId(value: unknown): string {
  const ref = child(value, 'Ref');
  if (typeof ref === 'string') return ref;
  const att = child(value, 'Fn::GetAtt');
  if (!Array.isArray(att)) return '';
  const head: unknown = att[0];
  return typeof head === 'string' ? head : '';
}

function policiesFor(template: Template, role: string): string {
  const chunks: string[] = [];
  for (const policy of values(template.findResources('AWS::IAM::Policy'))) {
    const roles = prop(policy, 'Roles');
    const list = Array.isArray(roles) ? roles : [];
    if (list.some((item) => roleId(item) === role)) chunks.push(JSON.stringify(policy));
  }
  return chunks.join('\n');
}
