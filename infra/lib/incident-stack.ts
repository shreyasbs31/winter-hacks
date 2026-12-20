import { fileURLToPath } from 'node:url';
import {
  DOMAIN_EVENT_NAMES,
  HAZARD_EVENT_SOURCE,
  domainEventBusName,
  topics,
  type StageConfig,
} from '@kohra/core/contracts';
import {
  ArnFormat,
  CfnCondition,
  CfnOutput,
  CfnParameter,
  CfnResource,
  CfnRule,
  Duration,
  Fn,
  RemovalPolicy,
  Stack,
  type CfnRuleAssertion,
  type StackProps,
} from 'aws-cdk-lib';
import { HttpApi, HttpMethod, HttpStage } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { EventBus, Rule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Queue, QueueEncryption } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';

const WORKSPACE = new URL('../../', import.meta.url);
const BY_STATUS = 'byStatus';
const BY_CLUSTER = 'byCluster';
const CONSOLE_ROUTE_RPS = 20; // Q30
const READ_ROUTES = [
  '/api/v1/clusters',
  '/api/v1/incidents',
  '/api/v1/incidents/{id}',
  '/api/v1/metrics',
];

export interface IncidentStackProps extends StackProps {
  readonly stage: StageConfig;
}

export class IncidentStack extends Stack {
  constructor(scope: Construct, id: string, props: IncidentStackProps) {
    super(scope, id, props);
    const { stage } = props;
    const stageName = stage.stage;

    const stageReady =
      stage.userPoolId !== null &&
      stage.userPoolClientId !== null &&
      stage.identityPoolId !== null &&
      stage.iotEndpoint !== null;
    // Synth-time, not a CloudFormation parameter: a previous deploy can leave
    // EnableIncident=false even after stages/dev.json is filled, and updates keep that value.
    const enabled = new CfnCondition(this, 'IncidentEnabled', {
      expression: Fn.conditionEquals(stageReady ? 'true' : 'false', 'true'),
    });
    const assertions: CfnRuleAssertion[] = [];
    const stageInput = (name: string, value: string | null, pattern: string): string => {
      if (value !== null) return value;
      const parameter = new CfnParameter(this, name, {
        type: 'String',
        default: '',
        allowedPattern: `^(?:${pattern})?$`,
      });
      assertions.push({
        assert: Fn.conditionNot(Fn.conditionEquals(parameter.valueAsString, '')),
        assertDescription: `${name} is required when Incident serving is enabled`,
      });
      return parameter.valueAsString;
    };
    const userPoolId = stageInput(
      'IncidentUserPoolId',
      stage.userPoolId,
      'ap-south-1_[A-Za-z0-9]+',
    );
    const userPoolClientId = stageInput(
      'IncidentUserPoolClientId',
      stage.userPoolClientId,
      '[A-Za-z0-9_+]+',
    );
    const identityPoolId = stageInput(
      'IncidentIdentityPoolId',
      stage.identityPoolId,
      'ap-south-1:[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}',
    );
    const iotEndpoint = stageInput(
      'IncidentIotEndpoint',
      stage.iotEndpoint,
      '[A-Za-z0-9-]+\\.iot\\.ap-south-1\\.amazonaws\\.com',
    );
    if (assertions.length > 0) {
      new CfnRule(this, 'RequireIncidentStageInputs', {
        ruleCondition: Fn.conditionEquals(stageReady ? 'true' : 'false', 'true'),
        assertions,
      });
    }
    const incidents = new Table(this, 'Incidents', {
      tableName: `kohra-incidents-${stageName}`,
      partitionKey: { name: 'PK', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy: RemovalPolicy.RETAIN,
    });
    incidents.addGlobalSecondaryIndex({
      indexName: BY_STATUS,
      partitionKey: { name: 'statusPk', type: AttributeType.STRING },
      sortKey: { name: 'updated', type: AttributeType.NUMBER },
    });
    incidents.addGlobalSecondaryIndex({
      indexName: BY_CLUSTER,
      partitionKey: { name: 'clusterId', type: AttributeType.STRING },
    });

    const serving = new Construct(this, 'Serving');
    const deadLetters = new Queue(serving, 'DeadLetters', {
      queueName: `kohra-incident-dlq-${stageName}`,
      encryption: QueueEncryption.SQS_MANAGED,
      enforceSSL: true,
      retentionPeriod: Duration.days(14),
    });
    const bundle = {
      runtime: Runtime.NODEJS_22_X,
      handler: 'handler',
      projectRoot: fileURLToPath(WORKSPACE),
      depsLockFilePath: fileURLToPath(new URL('pnpm-lock.yaml', WORKSPACE)),
      bundling: { bundleAwsSDK: true },
    };
    const incidentEnv = { STAGE: stageName, INCIDENTS_TABLE: incidents.tableName };
    const hazardsTableName = `kohra-hazards-${stageName}`;
    const consumer = new NodejsFunction(serving, 'Consumer', {
      ...bundle,
      entry: fileURLToPath(new URL('services/incident/src/handlers/eventbridge.ts', WORKSPACE)),
      functionName: `kohra-incident-events-${stageName}`,
      environment: { ...incidentEnv, IOT_ENDPOINT: iotEndpoint, HAZARDS_TABLE: hazardsTableName },
      deadLetterQueue: deadLetters,
      timeout: Duration.seconds(30),
    });
    const readApi = new NodejsFunction(serving, 'ReadApi', {
      ...bundle,
      entry: fileURLToPath(new URL('services/incident/src/handlers/api.ts', WORKSPACE)),
      functionName: `kohra-incident-api-${stageName}`,
      environment: { ...incidentEnv, HAZARDS_TABLE: hazardsTableName },
      timeout: Duration.seconds(25),
    });
    const attach = new NodejsFunction(serving, 'IotAttach', {
      ...bundle,
      entry: fileURLToPath(new URL('services/iot-attach/src/handlers/attach.ts', WORKSPACE)),
      functionName: `kohra-iot-attach-${stageName}`,
      environment: {
        CONSOLE_IOT_POLICY_NAME: `kohra-console-${stageName}`,
        ADMIN_IOT_POLICY_NAME: `kohra-admin-${stageName}`,
        COGNITO_USER_POOL_ID: userPoolId,
        COGNITO_IDENTITY_POOL_ID: identityPoolId,
      },
      timeout: Duration.seconds(10),
    });

    consumer.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
        resources: [incidents.tableArn],
      }),
    );
    consumer.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:Query'],
        resources: [`${incidents.tableArn}/index/${BY_CLUSTER}`],
      }),
    );
    consumer.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:GetItem'],
        resources: [
          this.formatArn({
            service: 'dynamodb',
            resource: 'table',
            resourceName: hazardsTableName,
            arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
          }),
        ],
      }),
    );
    consumer.addToRolePolicy(
      new PolicyStatement({
        actions: ['iot:Publish'],
        resources: [
          this.formatArn({
            service: 'iot',
            resource: 'topic',
            resourceName: topics.opsIncidents(stageName),
            arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
          }),
        ],
      }),
    );
    readApi.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:GetItem'],
        resources: [incidents.tableArn],
      }),
    );
    readApi.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:Query'],
        resources: [`${incidents.tableArn}/index/${BY_STATUS}`],
      }),
    );
    readApi.addToRolePolicy(
      new PolicyStatement({
        actions: ['dynamodb:Query', 'dynamodb:Scan'],
        resources: [
          this.formatArn({
            service: 'dynamodb',
            resource: 'table',
            resourceName: hazardsTableName,
            arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
          }),
        ],
      }),
    );
    readApi.addToRolePolicy(
      new PolicyStatement({
        actions: ['cloudwatch:GetMetricData'],
        resources: ['*'],
      }),
    );
    attach.addToRolePolicy(
      new PolicyStatement({
        actions: ['cognito-identity:GetId'],
        resources: [
          this.formatArn({
            service: 'cognito-identity',
            resource: 'identitypool',
            resourceName: identityPoolId,
            arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
          }),
        ],
      }),
    );
    // Cognito identity targets have no supported IoT AttachPolicy resource ARN.
    attach.addToRolePolicy(
      new PolicyStatement({
        actions: ['iot:AttachPolicy'],
        resources: ['*'],
        conditions: { StringEquals: { 'aws:RequestedRegion': stage.region } },
      }),
    );

    new Rule(serving, 'DomainEvents', {
      ruleName: `kohra-incident-events-${stageName}`,
      eventBus: EventBus.fromEventBusName(serving, 'HazardBus', domainEventBusName(stageName)),
      eventPattern: { source: [HAZARD_EVENT_SOURCE], detailType: DOMAIN_EVENT_NAMES },
      targets: [new LambdaFunction(consumer, { deadLetterQueue: deadLetters })],
    });

    const authorizer = new HttpJwtAuthorizer(
      'Cognito',
      `https://cognito-idp.${stage.region}.amazonaws.com/${userPoolId}`,
      { jwtAudience: [userPoolClientId] },
    );
    const api = new HttpApi(serving, 'ConsoleApi', {
      apiName: `kohra-incident-${stageName}`,
      defaultAuthorizer: authorizer,
      createDefaultStage: false,
    });
    const integration = new HttpLambdaIntegration('ReadIncident', readApi);
    for (const path of READ_ROUTES) {
      api.addRoutes({ path, methods: [HttpMethod.GET], integration });
    }
    api.addRoutes({
      path: '/api/v1/iot/attach',
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration('AttachConsolePolicy', attach),
    });
    new HttpStage(serving, 'ConsoleStage', {
      httpApi: api,
      autoDeploy: true,
      throttle: { rateLimit: CONSOLE_ROUTE_RPS, burstLimit: CONSOLE_ROUTE_RPS },
    });

    for (const resource of serving.node.findAll()) {
      if (CfnResource.isCfnResource(resource)) resource.cfnOptions.condition = enabled;
    }
    new CfnOutput(this, 'IncidentApiDomain', {
      value: Fn.select(2, Fn.split('/', api.apiEndpoint)),
      condition: enabled,
    });
  }
}
