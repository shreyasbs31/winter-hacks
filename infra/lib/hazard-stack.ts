import { ArnFormat, CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kinesis from 'aws-cdk-lib/aws-kinesis';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { KinesisEventSource, SqsDlq } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Schedule, ScheduleExpression, TimeWindow } from 'aws-cdk-lib/aws-scheduler';
import { LambdaInvoke } from 'aws-cdk-lib/aws-scheduler-targets';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, domainEventBusName, topics, type StageConfig } from '@kohra/core/contracts';
import type { Construct } from 'constructs';
import { messagingNames } from './messaging-stack';

const SAMPLE_GH5 = 'bbbbb';
/** Room for a 100-record batch plus one retained-publish wait (TD 4 S2). */
const MEMORY_MB = 256;
const TIMEOUT_S = 30;
/**
 * Sleeps are (sweeperLoops - 1) * sweeperLoopGapS. One extra gap covers the queries,
 * the writes, and one throttled publish. Same product as the config values (Q51).
 */
const SWEEPER_TIMEOUT_S = config.hazard.sweeperLoops * config.hazard.sweeperLoopGapS;
/** A failed minute is not retried here. The next minute reads the previous bucket (Q34, Q51). */
const SWEEPER_SCHEDULE_RETRIES = 0;

export interface HazardStackProps extends StackProps {
  readonly stageConfig: StageConfig;
}

/** Physical names. Every one carries the stage (TD 15.2). */
export function hazardNames(stage: string): {
  readonly hazards: string;
  readonly devices: string;
  readonly bus: string;
  readonly dlq: string;
  readonly fn: string;
  readonly sweeper: string;
} {
  return {
    hazards: `kohra-hazards-${stage}`,
    devices: `kohra-devices-${stage}`,
    bus: domainEventBusName(stage),
    dlq: `kohra-hazard-dlq-${stage}`,
    fn: `kohra-hazard-${stage}`,
    sweeper: `kohra-sweeper-${stage}`,
  };
}

/** Demo keeps hazard rows if the stack is deleted. Dev and sandboxes do not. */
export function hazardRemovalPolicy(stage: string): RemovalPolicy {
  return stage === 'demo' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
}

function withLastLevel(topic: string, level: string): string {
  return `${topic.slice(0, topic.lastIndexOf('/'))}/${level}`;
}

function topicArn(stack: Stack, topic: string): string {
  return stack.formatArn({
    service: 'iot',
    resource: 'topic',
    resourceName: topic,
    arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
  });
}

/**
 * Hazard Service and Sweeper (TD 15.1): the two tables, the Kinesis consumer, its dead-letter
 * queue, the `kohra-bus-<stage>` bus, and the Sweeper Lambda with its one-minute schedule.
 * Construct id `Hazard`; stack name `Kohra-<stage>-Hazard`.
 */
export class HazardStack extends Stack {
  constructor(scope: Construct, id: string, props: HazardStackProps) {
    const { stageConfig, ...stackProps } = props;
    super(scope, id, stackProps);
    const stage = stageConfig.stage;
    const names = hazardNames(stage);
    const keep = hazardRemovalPolicy(stage);
    if (config.ops.logRetentionDays !== Number(logs.RetentionDays.TWO_WEEKS)) {
      throw new Error('ops.logRetentionDays does not match the Lambda log group');
    }

    const hazards = new dynamodb.Table(this, 'Hazards', {
      tableName: names.hazards,
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      timeToLiveAttribute: 'ttl',
      removalPolicy: keep,
    });
    hazards.addGlobalSecondaryIndex({
      indexName: 'byExpiry',
      partitionKey: { name: 'exp', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'expSk', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    const devices = new dynamodb.Table(this, 'Devices', {
      tableName: names.devices,
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      timeToLiveAttribute: 'ttl',
      removalPolicy: keep,
    });

    const bus = new events.EventBus(this, 'Bus', { eventBusName: names.bus });
    bus.applyRemovalPolicy(keep);

    const dlq = new sqs.Queue(this, 'Dlq', {
      queueName: names.dlq,
      retentionPeriod: Duration.days(config.ops.dlqRetentionDays),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      removalPolicy: keep,
    });

    const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const logGroup = new logs.LogGroup(this, 'Logs', {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const fn = new NodejsFunction(this, 'Service', {
      functionName: names.fn,
      entry: join(repoRoot, 'services/hazard/src/handler.ts'),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'pnpm-lock.yaml'),
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: MEMORY_MB,
      timeout: Duration.seconds(TIMEOUT_S),
      logGroup,
      environment: {
        KOHRA_STAGE: stage,
        KOHRA_HAZARDS_TABLE: hazards.tableName,
        KOHRA_DEVICES_TABLE: devices.tableName,
        KOHRA_BUS_NAME: bus.eventBusName,
        KOHRA_HASH_SALT: this.stackId,
        KOHRA_TEST_AREAS: stageConfig.testAreas ? 'true' : 'false',
        KOHRA_SIMULATION: stageConfig.simulation ? 'true' : 'false',
        KOHRA_IOT_ENDPOINT: stageConfig.iotEndpoint ?? '',
      },
      bundling: {
        minify: false,
        sourceMap: true,
        target: 'node22',
        externalModules: ['@aws-sdk/*'],
        format: OutputFormat.CJS,
      },
    });

    hazards.grantReadWriteData(fn);
    devices.grantReadWriteData(fn);
    bus.grantPutEventsTo(fn);

    const stateTopic = withLastLevel(topics.state(stage, SAMPLE_GH5), '*');
    const opsTopic = topics.opsClusters(stage);
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['iot:Publish'],
        resources: [topicArn(this, stateTopic), topicArn(this, opsTopic)],
      }),
    );
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['iot:RetainPublish'],
        resources: [topicArn(this, stateTopic)],
      }),
    );

    const stream = kinesis.Stream.fromStreamArn(
      this,
      'Events',
      this.formatArn({
        service: 'kinesis',
        resource: 'stream',
        resourceName: messagingNames(stage).stream,
      }),
    );
    fn.addEventSource(
      new KinesisEventSource(stream, {
        startingPosition: lambda.StartingPosition.LATEST,
        batchSize: config.kinesis.batchSize,
        maxBatchingWindow: Duration.seconds(config.kinesis.batchWindowS),
        parallelizationFactor: config.kinesis.parallelisation,
        bisectBatchOnError: true,
        retryAttempts: config.kinesis.retries,
        onFailure: new SqsDlq(dlq),
        reportBatchItemFailures: false,
      }),
    );

    const sweeperLogs = new logs.LogGroup(this, 'SweeperLogs', {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const sweeper = new NodejsFunction(this, 'Sweeper', {
      functionName: names.sweeper,
      entry: join(repoRoot, 'services/sweeper/src/handler.ts'),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'pnpm-lock.yaml'),
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: MEMORY_MB,
      timeout: Duration.seconds(SWEEPER_TIMEOUT_S),
      logGroup: sweeperLogs,
      environment: {
        KOHRA_STAGE: stage,
        KOHRA_HAZARDS_TABLE: hazards.tableName,
        KOHRA_DEVICES_TABLE: devices.tableName,
        KOHRA_BUS_NAME: bus.eventBusName,
        KOHRA_IOT_ENDPOINT: stageConfig.iotEndpoint ?? '',
      },
      bundling: {
        minify: false,
        sourceMap: true,
        target: 'node22',
        externalModules: ['@aws-sdk/*'],
        format: OutputFormat.CJS,
      },
    });
    hazards.grantReadWriteData(sweeper);
    devices.grantReadWriteData(sweeper);
    bus.grantPutEventsTo(sweeper);
    sweeper.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['iot:Publish'],
        resources: [topicArn(this, stateTopic), topicArn(this, opsTopic)],
      }),
    );
    sweeper.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['iot:RetainPublish'],
        resources: [topicArn(this, stateTopic)],
      }),
    );
    new Schedule(this, 'SweeperSchedule', {
      scheduleName: names.sweeper,
      description: 'Expire quiet clusters and republish their tiles (TD 10.7)',
      schedule: ScheduleExpression.rate(Duration.minutes(1)),
      timeWindow: TimeWindow.off(),
      target: new LambdaInvoke(sweeper, { retryAttempts: SWEEPER_SCHEDULE_RETRIES }),
    });

    new CfnOutput(this, 'HazardsTable', {
      value: hazards.tableName,
      description: 'kohra-hazards-<stage>. Not a stage-file key.',
    });
    new CfnOutput(this, 'DevicesTable', {
      value: devices.tableName,
      description: 'kohra-devices-<stage>. Not a stage-file key.',
    });
    new CfnOutput(this, 'BusName', {
      value: bus.eventBusName,
      description: 'kohra-bus-<stage>. Not a stage-file key.',
    });
  }
}
