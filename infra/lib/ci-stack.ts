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
}

function parseRepository(repository: string): { owner: string; repo: string } {
  const slash = repository.indexOf('/');
  if (slash <= 0 || slash === repository.length - 1) {
    throw new Error(`repository must be owner/name, got "${repository}"`);
  }
  return { owner: repository.slice(0, slash), repo: repository.slice(slash + 1) };
}

/** GitHub OIDC `sub` (2024+): `repo:owner@ownerId/repo@repoId:ref:refs/heads/main`. */
function githubOidcSubPattern(repository: string): string {
  const { owner, repo } = parseRepository(repository);
  return `repo:${owner}@*/${repo}@*:*`;
}

/**
 * Account-level stack (TD 15.1 CI): the GitHub OIDC provider and the deploy role.
 * One OIDC provider per issuer can exist in an account, so this stack is shared by all stages.
 */
export class CiStack extends Stack {
  readonly deployRole: iam.Role;

  constructor(scope: Construct, id: string, props: CiStackProps) {
    super(scope, id, props);

    // CI is account-wide; keep accidental `cdk destroy` from dropping OIDC (NFR-07).
    this.terminationProtection = true;

    const provider = new iam.OidcProviderNative(this, 'GitHubOidc', {
      url: `https://${GITHUB_OIDC_HOST}`,
      clientIds: ['sts.amazonaws.com'],
      thumbprints: GITHUB_OIDC_THUMBPRINTS,
    });

    this.deployRole = new iam.Role(this, 'DeployRole', {
      roleName: 'kohra-github-deploy',
      description: `GitHub Actions deploys from ${props.repository} on main only (workflow enforces branch)`,
      assumedBy: new iam.FederatedPrincipal(
        provider.oidcProviderArn,
        {
          StringEquals: {
            [`${GITHUB_OIDC_HOST}:aud`]: 'sts.amazonaws.com',
          },
          StringLike: {
            [`${GITHUB_OIDC_HOST}:sub`]: githubOidcSubPattern(props.repository),
          },
        },
        'sts:AssumeRoleWithWebIdentity',
      ),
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
    const hostingBuckets = [
      'kohra-origin-tiles-*',
      'kohra-origin-web-*',
      'kohra-tiles-*',
      'kohra-web-*',
    ];
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: hostingBuckets.map((name) => `arn:${this.partition}:s3:::${name}`),
      }),
    );
    this.deployRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
        resources: hostingBuckets.map((name) => `arn:${this.partition}:s3:::${name}/*`),
      }),
    );

    new CfnOutput(this, 'DeployRoleArn', { value: this.deployRole.roleArn });
  }
}
