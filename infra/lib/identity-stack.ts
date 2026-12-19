import { CfnOutput, Fn, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as iot from 'aws-cdk-lib/aws-iot';
import { topics } from '@kohra/core/contracts';
import type { StageConfig } from '@kohra/core/contracts';
import type { Construct } from 'constructs';

/** A valid tile, discarded after the topic builders run; policies use the `*` suffix. */
const SAMPLE_GH5 = 'bbbbb';
const SAMPLE_RUN = 'run';

export interface IdentityStackProps extends StackProps {
  readonly stageConfig: StageConfig;
}

/** Physical names. Every one carries the stage (TD 15.2). */
export function identityNames(stage: string): {
  readonly userPool: string;
  readonly userPoolClient: string;
  readonly identityPool: string;
  readonly driverRole: string;
  readonly responderRole: string;
  readonly adminRole: string;
  readonly simulatorRole: string;
  readonly consolePolicy: string;
  readonly adminPolicy: string;
} {
  return {
    userPool: `kohra-users-${stage}`,
    userPoolClient: `kohra-console-${stage}`,
    identityPool: `kohra-identities-${stage}`,
    driverRole: `kohra-driver-${stage}`,
    responderRole: `kohra-responder-${stage}`,
    adminRole: `kohra-admin-${stage}`,
    simulatorRole: `kohra-simulator-${stage}`,
    consolePolicy: `kohra-console-${stage}`,
    adminPolicy: `kohra-admin-${stage}`,
  };
}

/**
 * Simulator role and `sim/*` reads exist only on dev and demo when the stage
 * file has simulation on (TD 16.3). A sandbox stays without them.
 */
export function stageAllowsSimulation(stage: StageConfig): boolean {
  return stage.simulation && (stage.stage === 'dev' || stage.stage === 'demo');
}

/** Demo keeps accounts across a stack delete. Dev and sandboxes do not (provisional Q46). */
export function poolRemovalPolicy(stage: string): RemovalPolicy {
  return stage === 'demo' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
}

interface AccessTopics {
  readonly evt: string;
  readonly hz: string;
  readonly state: string;
  readonly sim: string;
  readonly ops: string;
  readonly simctl: string;
  readonly ruleEvtState: string;
  readonly ruleAck: string;
  readonly ruleRevt: string;
}

function wildcard(topic: string): string {
  const slash = topic.lastIndexOf('/');
  return `${topic.slice(0, slash)}/*`;
}

/** Topic strings from the contract builders (Q44). The sample tile and run id become `*`. */
export function accessTopics(stage: string): AccessTopics {
  const ops = wildcard(topics.opsClusters(stage));
  if (ops !== wildcard(topics.opsIncidents(stage))) {
    throw new Error(`ops topics for ${stage} do not share a prefix`);
  }
  return {
    evt: wildcard(topics.evt(stage, SAMPLE_GH5)),
    hz: wildcard(topics.hz(stage, SAMPLE_GH5)),
    state: wildcard(topics.state(stage, SAMPLE_GH5)),
    sim: wildcard(topics.sim(stage, SAMPLE_RUN)),
    ops,
    simctl: topics.simctl(stage),
    ruleEvtState: topics.ruleEvtState(stage),
    ruleAck: topics.ruleAck(stage),
    ruleRevt: topics.ruleRevt(stage),
  };
}

/**
 * IoT ARN whose last segment may be an IAM policy variable (`${cognito-identity.amazonaws.com:sub}`).
 * Fn::Join keeps that `${...}` literal. Fn::Sub would try to resolve it and the connect grant would be wrong.
 */
function iotArn(stack: Stack, kind: 'client' | 'topic' | 'topicfilter', name: string): string {
  return Fn.join('', [
    'arn:',
    stack.partition,
    ':iot:',
    stack.region,
    ':',
    stack.account,
    ':',
    kind,
    '/',
    name,
  ]);
}

function connectOwn(stack: Stack): iam.PolicyStatement {
  return new iam.PolicyStatement({
    actions: ['iot:Connect'],
    resources: [iotArn(stack, 'client', '${cognito-identity.amazonaws.com:sub}')],
  });
}

function publish(stack: Stack, names: readonly string[]): iam.PolicyStatement {
  return new iam.PolicyStatement({
    actions: ['iot:Publish'],
    resources: names.map((name) => iotArn(stack, 'topic', name)),
  });
}

function subscribe(stack: Stack, names: readonly string[]): iam.PolicyStatement {
  return new iam.PolicyStatement({
    actions: ['iot:Subscribe'],
    resources: names.map((name) => iotArn(stack, 'topicfilter', name)),
  });
}

function receive(stack: Stack, names: readonly string[]): iam.PolicyStatement {
  return new iam.PolicyStatement({
    actions: ['iot:Receive'],
    resources: names.map((name) => iotArn(stack, 'topic', name)),
  });
}

/** TD 16.2, with the stage segment from Q44. Implicit deny covers hz, state, ops and sim. */
function driverStatements(stack: Stack, stage: string): iam.PolicyStatement[] {
  const t = accessTopics(stage);
  return [
    connectOwn(stack),
    publish(stack, [t.evt, t.ruleEvtState, t.ruleAck]),
    subscribe(stack, [t.hz, t.state]),
    receive(stack, [t.hz, t.state]),
  ];
}

function readTopics(stage: StageConfig): string[] {
  const t = accessTopics(stage.stage);
  const names = [t.hz, t.state, t.ops];
  if (stageAllowsSimulation(stage)) names.push(t.sim);
  return names;
}

/** Responder rights (TD 16.3). `extraPublish` is how admin adds simctl. */
function consoleStatements(
  stack: Stack,
  stage: StageConfig,
  extraPublish: readonly string[],
): iam.PolicyStatement[] {
  const t = accessTopics(stage.stage);
  const read = readTopics(stage);
  return [
    connectOwn(stack),
    publish(stack, [t.ruleRevt, ...extraPublish]),
    subscribe(stack, read),
    receive(stack, read),
  ];
}

/** TD 16.3 simulator. Connects as `sim-*`. No ops. */
function simulatorStatements(stack: Stack, stage: string): iam.PolicyStatement[] {
  const t = accessTopics(stage);
  const read = [t.hz, t.state, t.simctl];
  return [
    new iam.PolicyStatement({
      actions: ['iot:Connect'],
      resources: [iotArn(stack, 'client', 'sim-*')],
    }),
    publish(stack, [t.evt, t.ruleEvtState, t.ruleAck, t.sim]),
    subscribe(stack, read),
    receive(stack, read),
  ];
}

function cognitoPrincipal(
  identityPoolId: string,
  amr: 'authenticated' | 'unauthenticated',
): iam.IPrincipal {
  return new iam.FederatedPrincipal(
    'cognito-identity.amazonaws.com',
    {
      StringEquals: { 'cognito-identity.amazonaws.com:aud': identityPoolId },
      'ForAnyValue:StringLike': { 'cognito-identity.amazonaws.com:amr': amr },
    },
    'sts:AssumeRoleWithWebIdentity',
  );
}

function attach(role: iam.Role, statements: readonly iam.PolicyStatement[]): void {
  for (const statement of statements) role.addToPolicy(statement);
}

function iotPolicy(
  scope: Construct,
  id: string,
  policyName: string,
  statements: iam.PolicyStatement[],
): iot.CfnPolicy {
  return new iot.CfnPolicy(scope, id, {
    policyName,
    policyDocument: new iam.PolicyDocument({ statements }),
  });
}

/**
 * Per-stage identity (TD 15.1): user pool, identity pool, driver / responder / admin
 * roles, the two IoT policies Muhir's iot-attach will attach, and the simulator role
 * on dev and demo. Construct id `Identity`; stack name `Kohra-<stage>-Identity`.
 */
export class IdentityStack extends Stack {
  constructor(scope: Construct, id: string, props: IdentityStackProps) {
    const { stageConfig, ...stackProps } = props;
    super(scope, id, stackProps);
    const stage = stageConfig.stage;
    const names = identityNames(stage);
    const removal = poolRemovalPolicy(stage);

    const userPool = new cognito.UserPool(this, 'Users', {
      userPoolName: names.userPool,
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      // Cognito requires case-insensitive usernames when email is the username.
      signInCaseSensitive: false,
      mfa: cognito.Mfa.OFF,
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      featurePlan: cognito.FeaturePlan.LITE,
      enableSmsRole: false,
      removalPolicy: removal,
    });
    userPool.addGroup('Responders', { groupName: 'responders' });
    userPool.addGroup('Admins', { groupName: 'admins' });

    const client = userPool.addClient('ConsoleClient', {
      userPoolClientName: names.userPoolClient,
      generateSecret: false,
      authFlows: { userSrp: true },
    });

    const identityPool = new cognito.CfnIdentityPool(this, 'Identities', {
      identityPoolName: names.identityPool,
      allowUnauthenticatedIdentities: true,
      allowClassicFlow: false,
      cognitoIdentityProviders: [
        {
          clientId: client.userPoolClientId,
          providerName: userPool.userPoolProviderName,
          serverSideTokenCheck: true,
        },
      ],
    });
    identityPool.applyRemovalPolicy(removal);

    const driverRole = new iam.Role(this, 'DriverRole', {
      roleName: names.driverRole,
      description: 'Unauthenticated drivers. Connect only as their own identity (TD 16.2).',
      assumedBy: cognitoPrincipal(identityPool.ref, 'unauthenticated'),
    });
    const responderRole = new iam.Role(this, 'ResponderRole', {
      roleName: names.responderRole,
      description: 'Authenticated responders (TD 16.3).',
      assumedBy: cognitoPrincipal(identityPool.ref, 'authenticated'),
    });
    const adminRole = new iam.Role(this, 'AdminRole', {
      roleName: names.adminRole,
      description: 'Authenticated admins. Responder rights plus simctl (TD 16.3).',
      assumedBy: cognitoPrincipal(identityPool.ref, 'authenticated'),
    });

    attach(driverRole, driverStatements(this, stage));
    attach(responderRole, consoleStatements(this, stageConfig, []));
    attach(adminRole, consoleStatements(this, stageConfig, [accessTopics(stage).simctl]));

    // Admins match the group claim. Everyone else authenticated gets the responder role.
    new cognito.CfnIdentityPoolRoleAttachment(this, 'RoleMap', {
      identityPoolId: identityPool.ref,
      roles: {
        authenticated: responderRole.roleArn,
        unauthenticated: driverRole.roleArn,
      },
      roleMappings: {
        console: {
          type: 'Rules',
          ambiguousRoleResolution: 'AuthenticatedRole',
          identityProvider: Fn.join(':', [userPool.userPoolProviderName, client.userPoolClientId]),
          rulesConfiguration: {
            rules: [
              {
                claim: 'cognito:groups',
                matchType: 'Contains',
                value: 'admins',
                roleArn: adminRole.roleArn,
              },
            ],
          },
        },
      },
    });

    // Same rights as the IAM roles. iot-attach (Muhir) attaches one of these per identity.
    const consoleIot = iotPolicy(
      this,
      'ConsoleIotPolicy',
      names.consolePolicy,
      consoleStatements(this, stageConfig, []),
    );
    const adminIot = iotPolicy(
      this,
      'AdminIotPolicy',
      names.adminPolicy,
      consoleStatements(this, stageConfig, [accessTopics(stage).simctl]),
    );

    if (stageAllowsSimulation(stageConfig)) {
      const simulatorRole = new iam.Role(this, 'SimulatorRole', {
        roleName: names.simulatorRole,
        description: 'Virtual devices on dev and demo (TD 16.3). Trusts this account.',
        assumedBy: new iam.AccountRootPrincipal(),
      });
      attach(simulatorRole, simulatorStatements(this, stage));
    }

    new CfnOutput(this, 'IdentityPoolId', {
      value: identityPool.ref,
      description: 'Paste into stages/<stage>.json as identityPoolId',
    });
    new CfnOutput(this, 'UserPoolId', {
      value: userPool.userPoolId,
      description: 'Paste into stages/<stage>.json as userPoolId',
    });
    new CfnOutput(this, 'UserPoolClientId', {
      value: client.userPoolClientId,
      description: 'Paste into stages/<stage>.json as userPoolClientId',
    });
    new CfnOutput(this, 'ConsoleIotPolicyName', {
      value: consoleIot.ref,
      description: 'kohra-console-<stage>, for iot-attach. Not a stage-file key.',
    });
    new CfnOutput(this, 'AdminIotPolicyName', {
      value: adminIot.ref,
      description: 'kohra-admin-<stage>, for iot-attach. Not a stage-file key.',
    });
  }
}
