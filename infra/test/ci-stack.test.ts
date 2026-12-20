import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/app';
import { loadStage } from '../lib/stage';

function ciTemplate(): Template {
  return Template.fromStack(buildApp(new App(), loadStage('dev')).ci);
}

describe('CI stack', () => {
  it('NFR-07 the CI stack has termination protection enabled', () => {
    const app = new App();
    const { ci } = buildApp(app, loadStage('dev'));
    expect(ci.terminationProtection).toBe(true);
  });

  it('NFR-07 deploy role trusts GitHub OIDC only for shreyasbs31/winter-hacks', () => {
    ciTemplate().hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: 'sts:AssumeRoleWithWebIdentity',
            Condition: {
              StringEquals: {
                'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
              },
              StringLike: {
                'token.actions.githubusercontent.com:sub': 'repo:shreyasbs31@*/winter-hacks@*:*',
              },
            },
          }),
        ],
      },
    });
  });

  it('NFR-07 deploy role assumes the CDK bootstrap roles and can sync hosting buckets', () => {
    const policies = ciTemplate().findResources('AWS::IAM::Policy');
    const statements = Object.values(policies).flatMap(
      (p) =>
        (p as { Properties: { PolicyDocument: { Statement: unknown[] } } }).Properties
          .PolicyDocument.Statement,
    );
    expect(statements.length).toBeGreaterThanOrEqual(1);
    expect(statements[0]).toMatchObject({ Action: 'sts:AssumeRole', Effect: 'Allow' });
    expect(JSON.stringify(statements[0])).toContain(':role/cdk-hnb659fds-*-');
    expect(JSON.stringify(statements)).toContain('s3:PutObject');
    expect(JSON.stringify(statements)).toContain('kohra-origin-web-*');
  });

  it('NFR-07 GitHub OIDC provider registers thumbprints for token.actions.githubusercontent.com', () => {
    ciTemplate().hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: 'https://token.actions.githubusercontent.com',
      ThumbprintList: [
        '6938fd4d98bab03faadb97b34396831e8c60b289',
        '1c58a3a8518e8779fa71a8168397ad6ae9d5d8a9',
      ],
    });
  });

  it('NFR-07 no stored keys: the stack creates no IAM users or access keys', () => {
    const template = ciTemplate();
    template.resourceCountIs('AWS::IAM::User', 0);
    template.resourceCountIs('AWS::IAM::AccessKey', 0);
    template.resourceCountIs('AWS::IAM::OIDCProvider', 1);
  });

  it('NFR-13 the stack carries the project and stage cost tags', () => {
    ciTemplate().hasResourceProperties('AWS::IAM::Role', {
      Tags: Match.arrayWith([
        { Key: 'project', Value: 'kohra' },
        { Key: 'stage', Value: 'shared' },
      ]),
    });
  });
});
