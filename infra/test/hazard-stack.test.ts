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
});
