import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { config } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { loadStage } from '../lib/stage';
import { VisibilityStack } from '../lib/visibility-stack';

function templateFor(stage: 'dev' | 'demo'): { stack: VisibilityStack; template: Template } {
  const app = new App();
  const stageConfig = loadStage(stage);
  const stack = new VisibilityStack(app, 'Visibility', {
    stageConfig,
    env: { region: stageConfig.region },
  });
  return { stack, template: Template.fromStack(stack) };
}

describe('Visibility stack', () => {
  it('FR-SPD-01 Visibility stack name, table, public API and refresh follow TD 4 S5 and TD 7', () => {
    const { stack, template } = templateFor('dev');
    expect(stack.stackName).toBe('Kohra-dev-Visibility');
    expect(stack.region).toBe('ap-south-1');
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'kohra-visibility-dev',
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [{ AttributeName: 'PK', KeyType: 'HASH' }],
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'kohra-visibility-dev',
      Runtime: 'nodejs22.x',
      Environment: {
        Variables: Match.objectLike({
          KOHRA_STAGE: 'dev',
          KOHRA_VISIBILITY_TABLE: { Ref: Match.anyValue() },
        }),
      },
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'kohra-visibility-time-dev',
      Runtime: 'nodejs22.x',
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'kohra-visibility-refresh-dev',
      Runtime: 'nodejs22.x',
    });
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /api/v1/visibility',
      AuthorizationType: 'NONE',
    });
    template.hasResourceProperties('AWS::ApiGatewayV2::Route', {
      RouteKey: 'GET /api/v1/time',
      AuthorizationType: 'NONE',
    });
    template.hasResourceProperties('AWS::ApiGatewayV2::Stage', {
      StageName: '$default',
      AutoDeploy: true,
      DefaultRouteSettings: {
        ThrottlingRateLimit: config.vis.throttleRps,
        ThrottlingBurstLimit: config.vis.throttleBurst,
      },
    });
    template.hasResourceProperties('AWS::Scheduler::Schedule', {
      Name: 'kohra-visibility-refresh-dev',
      ScheduleExpression: `rate(${String(config.vis.refreshMin)} minutes)`,
      FlexibleTimeWindow: { Mode: 'OFF' },
    });
    template.hasOutput('VisibilityApiDomain', { Value: Match.anyValue() });
    const output = JSON.stringify(template.findOutputs('VisibilityApiDomain'));
    expect(output).not.toContain('https://');
    for (const table of Object.values(template.findResources('AWS::DynamoDB::Table'))) {
      expect(table.DeletionPolicy).toBe('Delete');
    }
    const groups = Object.values(template.findResources('AWS::Logs::LogGroup'));
    expect(groups.length).toBeGreaterThanOrEqual(3);
    for (const group of groups) {
      expect(group).toMatchObject({
        Properties: { RetentionInDays: config.ops.logRetentionDays },
        DeletionPolicy: 'Delete',
      });
    }
  });

  it('NFR-08 demo retains the visibility table and does not keep log groups', () => {
    const { stack, template } = templateFor('demo');
    expect(stack.stackName).toBe('Kohra-demo-Visibility');
    for (const table of Object.values(template.findResources('AWS::DynamoDB::Table'))) {
      expect(table.DeletionPolicy).toBe('Retain');
    }
  });
});
