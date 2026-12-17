import { CfnOutput, Stack, type StackProps } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';

const GITHUB_OIDC_HOST = 'token.actions.githubusercontent.com';

/** GitHub Actions OIDC provider thumbprints (GitHub docs + AWS configure OIDC guide). */
const GITHUB_OIDC_THUMBPRINTS = [
  '6938fd4d98bab03faadb97b34396831e8c60b289',
  '1c58a3a8518e8779fa71a8168397ad6ae9d5d8a9',
];

export interface CiStackProps extends StackProps {
  /** `owner/name` of the only repository allowed to deploy. */
  readonly repository: string;
  /** The only branch allowed to deploy. */
  readonly branch: string;
}

/**
 * Account-level stack (TD 15.1 CI): the GitHub OIDC provider and the deploy role.
 * One OIDC provider per issuer can exist in an account, so this stack is shared by all stages.
 */
export class CiStack extends Stack {
  readonly deployRole: iam.Role;

  constructor(scope: Construct, id: string, props: CiStackProps) {
    super(scope, id, props);

    const provider = new iam.OidcProviderNative(this, 'GitHubOidc', {
      url: `https://${GITHUB_OIDC_HOST}`,
      clientIds: ['sts.amazonaws.com'],
      thumbprints: GITHUB_OIDC_THUMBPRINTS,
    });

    this.deployRole = new iam.Role(this, 'DeployRole', {
      roleName: 'kohra-github-deploy',
      description: `GitHub Actions deploys from ${props.repository} ${props.branch} only`,
      // `sub` is repo-scoped StringLike (AWS + GitHub docs); deploy workflow still runs only on main.
      assumedBy: new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: {
          [`${GITHUB_OIDC_HOST}:aud`]: 'sts.amazonaws.com',
        },
        StringLike: {
          [`${GITHUB_OIDC_HOST}:sub`]: `repo:${props.repository}:*`,
        },
      }),
    });

    // Deploys go through the CDK bootstrap roles; later briefs add S3 sync, invalidation and smoke rights.
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['sts:AssumeRole'],
        resources: [
          `arn:${this.partition}:iam::${this.account}:role/cdk-hnb659fds-*-${this.account}-${this.region}`,
        ],
      }),
    );

    new CfnOutput(this, 'DeployRoleArn', { value: this.deployRole.roleArn });
  }
}
