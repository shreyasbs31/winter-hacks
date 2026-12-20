import { CfnOutput, Duration, Fn, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import { HttpApi, HttpMethod, HttpStage } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import { Schedule, ScheduleExpression, TimeWindow } from 'aws-cdk-lib/aws-scheduler';
import { LambdaInvoke } from 'aws-cdk-lib/aws-scheduler-targets';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, type StageConfig } from '@kohra/core/contracts';
import type { Construct } from 'constructs';

const MEMORY_MB = 256;
const VISIBILITY_TIMEOUT_S = 15;
const TIME_TIMEOUT_S = 5;
const REFRESH_TIMEOUT_S = 30;
const REFRESH_SCHEDULE_RETRIES = 0;

export interface VisibilityStackProps extends StackProps {
  readonly stageConfig: StageConfig;
}

/** Physical names. Every one carries the stage (TD 15.2). */
export function visibilityNames(stage: string): {
  readonly table: string;
  readonly api: string;
  readonly visibilityFn: string;
  readonly timeFn: string;
  readonly refreshFn: string;
} {
  return {
    table: `kohra-visibility-${stage}`,
    api: `kohra-visibility-${stage}`,
    visibilityFn: `kohra-visibility-${stage}`,
    timeFn: `kohra-visibility-time-${stage}`,
    refreshFn: `kohra-visibility-refresh-${stage}`,
  };
}

/** Demo keeps visibility rows if the stack is deleted. Dev and sandboxes do not. */
export function visibilityRemovalPolicy(stage: string): RemovalPolicy {
  return stage === 'demo' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
}

/**
 * Visibility Service (TD 15.1): table `kohra-visibility`, the visibility and time Lambdas,
 * a public HTTP API, and the refresh schedule.
 * Construct id `Visibility`; stack name `Kohra-<stage>-Visibility`.
 */
export class VisibilityStack extends Stack {
  constructor(scope: Construct, id: string, props: VisibilityStackProps) {
    const { stageConfig, ...stackProps } = props;
    const stage = stageConfig.stage;
    super(scope, id, {
      ...stackProps,
      stackName: stackProps.stackName ?? `Kohra-${stage}-Visibility`,
      env: stackProps.env ?? { region: stageConfig.region },
    });
    const names = visibilityNames(stage);
    const keep = visibilityRemovalPolicy(stage);
    if (config.ops.logRetentionDays !== Number(logs.RetentionDays.TWO_WEEKS)) {
      throw new Error('ops.logRetentionDays does not match the Lambda log group');
    }

    const table = new dynamodb.Table(this, 'Visibility', {
      tableName: names.table,
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      encryption: dynamodb.TableEncryption.AWS_MANAGED,
      timeToLiveAttribute: 'ttl',
      removalPolicy: keep,
    });

    const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const bundling = {
      minify: false,
      sourceMap: true,
      target: 'node22',
      externalModules: ['@aws-sdk/*'],
      format: OutputFormat.CJS,
    };

    const visibilityLogs = new logs.LogGroup(this, 'VisibilityLogs', {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const visibilityFn = new NodejsFunction(this, 'VisibilityApi', {
      functionName: names.visibilityFn,
      entry: join(repoRoot, 'services/visibility/src/handler.ts'),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'pnpm-lock.yaml'),
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: MEMORY_MB,
      timeout: Duration.seconds(VISIBILITY_TIMEOUT_S),
      logGroup: visibilityLogs,
      environment: {
        KOHRA_STAGE: stage,
        KOHRA_VISIBILITY_TABLE: table.tableName,
      },
      bundling,
    });
    table.grantReadWriteData(visibilityFn);

    const timeLogs = new logs.LogGroup(this, 'TimeLogs', {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const timeFn = new NodejsFunction(this, 'TimeApi', {
      functionName: names.timeFn,
      entry: join(repoRoot, 'services/visibility/src/time-handler.ts'),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'pnpm-lock.yaml'),
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: MEMORY_MB,
      timeout: Duration.seconds(TIME_TIMEOUT_S),
      logGroup: timeLogs,
      environment: {
        KOHRA_STAGE: stage,
      },
      bundling,
    });

    const refreshLogs = new logs.LogGroup(this, 'RefreshLogs', {
      retention: logs.RetentionDays.TWO_WEEKS,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const refreshFn = new NodejsFunction(this, 'Refresh', {
      functionName: names.refreshFn,
      entry: join(repoRoot, 'services/visibility/src/refresh-handler.ts'),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'pnpm-lock.yaml'),
      runtime: lambda.Runtime.NODEJS_22_X,
      memorySize: MEMORY_MB,
      timeout: Duration.seconds(REFRESH_TIMEOUT_S),
      logGroup: refreshLogs,
      environment: {
        KOHRA_STAGE: stage,
        KOHRA_VISIBILITY_TABLE: table.tableName,
      },
      bundling,
    });
    table.grantReadWriteData(refreshFn);

    new Schedule(this, 'RefreshSchedule', {
      scheduleName: names.refreshFn,
      description: 'Refresh visibility cells requested in the last hour (TD 4 S5)',
      schedule: ScheduleExpression.rate(Duration.minutes(config.vis.refreshMin)),
      timeWindow: TimeWindow.off(),
      target: new LambdaInvoke(refreshFn, { retryAttempts: REFRESH_SCHEDULE_RETRIES }),
    });

    const api = new HttpApi(this, 'Api', {
      apiName: names.api,
      createDefaultStage: false,
    });
    api.addRoutes({
      path: '/api/v1/visibility',
      methods: [HttpMethod.GET],
      integration: new HttpLambdaIntegration('VisibilityIntegration', visibilityFn),
    });
    api.addRoutes({
      path: '/api/v1/time',
      methods: [HttpMethod.GET],
      integration: new HttpLambdaIntegration('TimeIntegration', timeFn),
    });
    new HttpStage(this, 'Stage', {
      httpApi: api,
      stageName: '$default',
      autoDeploy: true,
      throttle: {
        rateLimit: config.vis.throttleRps,
        burstLimit: config.vis.throttleBurst,
      },
    });

    new CfnOutput(this, 'VisibilityApiDomain', {
      value: Fn.select(2, Fn.split('/', api.apiEndpoint)),
      description:
        'Visibility HTTP API hostname. Paste into stages/<stage>.json visibilityApiDomain.',
    });
  }
}
