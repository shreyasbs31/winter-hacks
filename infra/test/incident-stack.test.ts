import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../lib/app';
import { loadStage } from '../lib/stage';

describe('Incident stack (M-09)', () => {
  let app: App;
  let incident: ReturnType<typeof buildApp>['incident'];
  let template: Template;

  beforeAll(() => {
    app = new App({ analyticsReporting: true });
    ({ incident } = buildApp(app, loadStage('sbx-muhir')));
    template = Template.fromStack(incident);
  }, 60_000);

  it('FR-SOS-06 uses Kohra-<stage>-Incident stack name and carries project and stage tags', () => {
    const assembly = app.synth();
    expect(incident.stackName).toBe('Kohra-sbx-muhir-Incident');
    expect(incident.region).toBe('ap-south-1');
    expect(incident.tags.tagValues()).toEqual({
      project: 'kohra',
      stage: 'sbx-muhir',
    });
    expect(assembly.getStackArtifact(incident.artifactId).tags).toEqual({
      project: 'kohra',
      stage: 'sbx-muhir',
    });
  });

  it('NFR-11 synthesises cleanly with no IAM users or access keys', () => {
    template.resourceCountIs('AWS::IAM::User', 0);
    template.resourceCountIs('AWS::IAM::AccessKey', 0);
  });

  it('FR-SOS-06 keeps a retained incidents table with TTL and both query indexes', () => {
    template.hasResource('AWS::DynamoDB::Table', {
      DeletionPolicy: 'Retain',
      UpdateReplacePolicy: 'Retain',
      Properties: {
        TableName: 'kohra-incidents-sbx-muhir',
        BillingMode: 'PAY_PER_REQUEST',
        KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }],
        TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
        GlobalSecondaryIndexes: [
          Match.objectLike({
            IndexName: 'byStatus',
            KeySchema: [
              { AttributeName: 'statusPk', KeyType: 'HASH' },
              { AttributeName: 'updated', KeyType: 'RANGE' },
            ],
          }),
          Match.objectLike({
            IndexName: 'byCluster',
            KeySchema: [{ AttributeName: 'clusterId', KeyType: 'HASH' }],
          }),
        ],
      },
    });
  });

  it('FR-SOS-06 routes all incident events from the stage bus with dead-letter coverage', () => {
    template.resourceCountIs('AWS::Events::EventBus', 0);
    template.hasResource('AWS::Events::Rule', {
      Condition: 'IncidentEnabled',
      Properties: {
        EventBusName: 'kohra-bus-sbx-muhir',
        EventPattern: {
          source: ['kohra.hazard'],
          'detail-type': [
            'ClusterOpened',
            'ClusterEnded',
            'CrashReported',
            'CrashConfirmed',
            'CrashCancelled',
            'PileupForming',
          ],
        },
        Targets: [
          Match.objectLike({
            Arn: Match.anyValue(),
            DeadLetterConfig: { Arn: Match.anyValue() },
          }),
        ],
      },
    });
    template.hasResource('AWS::Lambda::Function', {
      Condition: 'IncidentEnabled',
      Properties: {
        FunctionName: 'kohra-incident-events-sbx-muhir',
        Runtime: 'nodejs22.x',
        Handler: 'index.handler',
        DeadLetterConfig: { TargetArn: Match.anyValue() },
        Environment: {
          Variables: {
            STAGE: 'sbx-muhir',
            INCIDENTS_TABLE: { Ref: Match.anyValue() },
            IOT_ENDPOINT: { Ref: 'IncidentIotEndpoint' },
            HAZARDS_TABLE: 'kohra-hazards-sbx-muhir',
          },
        },
      },
    });
  });

  it('FR-CON-01 protects all five console routes with Cognito JWT and caps each route at 20 rps', () => {
    template.hasResource('AWS::ApiGatewayV2::Authorizer', {
      Condition: 'IncidentEnabled',
      Properties: {
        AuthorizerType: 'JWT',
        IdentitySource: ['$request.header.Authorization'],
        JwtConfiguration: {
          Audience: [{ Ref: 'IncidentUserPoolClientId' }],
          Issuer: {
            'Fn::Join': [
              '',
              ['https://cognito-idp.ap-south-1.amazonaws.com/', { Ref: 'IncidentUserPoolId' }],
            ],
          },
        },
      },
    });
    const routes = [
      'GET /api/v1/clusters',
      'GET /api/v1/incidents',
      'GET /api/v1/incidents/{id}',
      'GET /api/v1/metrics',
      'POST /api/v1/iot/attach',
    ];
    template.resourceCountIs('AWS::ApiGatewayV2::Route', routes.length);
    for (const route of routes) {
      template.hasResource('AWS::ApiGatewayV2::Route', {
        Condition: 'IncidentEnabled',
        Properties: {
          RouteKey: route,
          AuthorizationType: 'JWT',
          AuthorizerId: { Ref: Match.anyValue() },
        },
      });
    }
    template.hasResource('AWS::ApiGatewayV2::Stage', {
      Condition: 'IncidentEnabled',
      Properties: {
        StageName: '$default',
        AutoDeploy: true,
        DefaultRouteSettings: { ThrottlingRateLimit: 20, ThrottlingBurstLimit: 20 },
      },
    });
    template.hasResource('AWS::Lambda::Function', {
      Condition: 'IncidentEnabled',
      Properties: {
        FunctionName: 'kohra-iot-attach-sbx-muhir',
        Environment: {
          Variables: {
            CONSOLE_IOT_POLICY_NAME: 'kohra-console-sbx-muhir',
            ADMIN_IOT_POLICY_NAME: 'kohra-admin-sbx-muhir',
            COGNITO_USER_POOL_ID: { Ref: 'IncidentUserPoolId' },
            COGNITO_IDENTITY_POOL_ID: { Ref: 'IncidentIdentityPoolId' },
          },
        },
      },
    });
  });

  it('NFR-07 lets iot-attach resolve the caller in the stage identity pool', () => {
    const policies = JSON.stringify(template.findResources('AWS::IAM::Policy'));
    expect(policies).toContain('cognito-identity:GetId');
    expect(policies).toContain('identitypool/');
    expect(policies).toContain('IncidentIdentityPoolId');
  });

  it('FR-SOS-06 enables serving by default on a stage whose identity IDs are already filled', () => {
    const ready = Template.fromStack(buildApp(new App(), loadStage('dev')).incident);
    expect(JSON.stringify(ready.toJSON())).not.toContain('EnableIncident');
    ready.hasCondition('IncidentEnabled', { 'Fn::Equals': ['true', 'true'] });
    ready.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'kohra-incident-api-dev',
    });
  });

  it('NFR-07 leaves serving resources disabled by default while shared stage inputs are pending', () => {
    expect(JSON.stringify(template.toJSON())).not.toContain('EnableIncident');
    template.hasCondition('IncidentEnabled', { 'Fn::Equals': ['false', 'true'] });
    template.hasOutput('IncidentApiDomain', {
      Condition: 'IncidentEnabled',
      Value: Match.anyValue(),
    });
    for (const type of [
      'AWS::ApiGatewayV2::Api',
      'AWS::Lambda::Permission',
      'AWS::IAM::Role',
      'AWS::IAM::Policy',
      'AWS::SQS::QueuePolicy',
    ]) {
      expect(Object.values(template.findResources(type))).not.toHaveLength(0);
      for (const resource of Object.values(template.findResources(type))) {
        expect(resource).toMatchObject({ Condition: 'IncidentEnabled' });
      }
    }
  });
});
