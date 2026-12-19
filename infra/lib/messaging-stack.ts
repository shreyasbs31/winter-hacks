import { ArnFormat, CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as iot from 'aws-cdk-lib/aws-iot';
import * as kinesis from 'aws-cdk-lib/aws-kinesis';
import { IOT_EVT_GH5_TOPIC_INDEX, ruleName, topics } from '@kohra/core/contracts';
import type { Ack, Event, ResponderEvent, RuleBase, StageConfig } from '@kohra/core/contracts';
import type { Construct } from 'constructs';

/** A valid tile, replaced after the topic builders run. */
const SAMPLE_GH5 = 'bbbbb';

/** Payload fields used in substitution templates; `satisfies` ties them to the schemas. */
const HOME = 'home' satisfies keyof Event & keyof Ack & keyof ResponderEvent;
const GH5 = 'gh5' satisfies keyof ResponderEvent;

/** TD 15.1: 2 provisioned shards (on-demand is the launch setting, TD 18). */
const SHARD_COUNT = 2;
/** TD 4 S2: the stream keeps records 1 day. */
const RETENTION = Duration.hours(24);
const SQL_VERSION = '2016-03-23';

export interface MessagingStackProps extends StackProps {
  readonly stageConfig: StageConfig;
}

type RoleKey = 'fast' | 'stream' | 'state' | 'ack' | 'revt';

const CONSTRUCT_IDS: Record<RoleKey, string> = {
  fast: 'Fast',
  stream: 'Stream',
  state: 'State',
  ack: 'Ack',
  revt: 'Revt',
};

/** Physical names. Every one carries the stage (TD 15.2); rule names come from contracts (Q44). */
export function messagingNames(stage: string): {
  readonly stream: string;
  readonly rules: Readonly<Record<RoleKey, string>>;
  readonly roles: Readonly<Record<RoleKey, string>>;
} {
  const bases: Record<RoleKey, RuleBase> = {
    fast: 'kohra_evt_fast',
    stream: 'kohra_evt_stream',
    state: 'kohra_evt_state',
    ack: 'kohra_ack',
    revt: 'kohra_revt',
  };
  const keys = Object.keys(bases) as RoleKey[];
  const map = (f: (key: RoleKey) => string): Record<RoleKey, string> =>
    Object.fromEntries(keys.map((key) => [key, f(key)])) as Record<RoleKey, string>;
  return {
    stream: `kohra-events-${stage}`,
    rules: map((key) => ruleName(bases[key], stage)),
    roles: map((key) => `kohra-rule-${key}-${stage}`),
  };
}

function withLastLevel(topic: string, level: string): string {
  return `${topic.slice(0, topic.lastIndexOf('/'))}/${level}`;
}

/** Topic strings for the rules, built from the contract builders (Q44). */
export function messagingTopics(stage: string): {
  readonly evtFilter: string;
  readonly hzFromTopic: string;
  readonly hzFromPayload: string;
  readonly hzPublish: string;
  readonly ruleEvtState: string;
  readonly ruleAck: string;
  readonly ruleRevt: string;
} {
  const evt = topics.evt(stage, SAMPLE_GH5);
  if (evt.split('/').indexOf(SAMPLE_GH5) + 1 !== IOT_EVT_GH5_TOPIC_INDEX) {
    throw new Error(`the tile in ${evt} is not topic(${IOT_EVT_GH5_TOPIC_INDEX})`);
  }
  const hz = topics.hz(stage, SAMPLE_GH5);
  return {
    evtFilter: withLastLevel(evt, '+'),
    hzFromTopic: withLastLevel(hz, `\${topic(${IOT_EVT_GH5_TOPIC_INDEX})}`),
    hzFromPayload: withLastLevel(hz, `\${${GH5}}`),
    hzPublish: withLastLevel(hz, '*'),
    ruleEvtState: topics.ruleEvtState(stage),
    ruleAck: topics.ruleAck(stage),
    ruleRevt: topics.ruleRevt(stage),
  };
}

/**
 * Rule SQL (TD 5). The fast and responder rules add only `sts`, so nothing a follower
 * receives carries a device ID (decided Q4); the stream rules add `did` from `clientid()`.
 */
function sql(from: string, withDeviceId: boolean): string {
  const adds = withDeviceId ? 'clientid() as did, timestamp() as sts' : 'timestamp() as sts';
  return `SELECT *, ${adds} FROM '${from}'`;
}

/**
 * Per-stage messaging (TD 15.1): Kinesis stream and the five IoT rules of TD 5, each with
 * its own role. Construct id `Messaging`; stack name `Kohra-<stage>-Messaging`.
 */
export class MessagingStack extends Stack {
  constructor(scope: Construct, id: string, props: MessagingStackProps) {
    const { stageConfig, ...stackProps } = props;
    super(scope, id, stackProps);
    const stage = stageConfig.stage;
    const names = messagingNames(stage);
    const t = messagingTopics(stage);

    const stream = new kinesis.Stream(this, 'Events', {
      streamName: names.stream,
      streamMode: kinesis.StreamMode.PROVISIONED,
      shardCount: SHARD_COUNT,
      retentionPeriod: RETENTION,
      encryption: kinesis.StreamEncryption.MANAGED,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const hzPublish = new iam.PolicyStatement({
      actions: ['iot:Publish'],
      resources: [
        this.formatArn({
          service: 'iot',
          resource: 'topic',
          resourceName: t.hzPublish,
          arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
        }),
      ],
    });

    const role = (key: RoleKey, writesStream: boolean, publishesHz: boolean): iam.Role => {
      const r = new iam.Role(this, `${CONSTRUCT_IDS[key]}RuleRole`, {
        roleName: names.roles[key],
        description: `IoT rule ${names.rules[key]} (TD 16.3).`,
        assumedBy: new iam.ServicePrincipal('iot.amazonaws.com'),
      });
      if (writesStream) stream.grantWrite(r);
      if (publishesHz) r.addToPolicy(hzPublish);
      return r;
    };

    const republish = (r: iam.Role, topic: string): iot.CfnTopicRule.ActionProperty => ({
      republish: { topic, qos: 1, roleArn: r.roleArn },
    });
    const toStream = (r: iam.Role): iot.CfnTopicRule.ActionProperty => ({
      kinesis: { streamName: stream.streamName, partitionKey: `\${${HOME}}`, roleArn: r.roleArn },
    });

    const rule = (
      key: RoleKey,
      from: string,
      withDeviceId: boolean,
      r: iam.Role,
      actions: iot.CfnTopicRule.ActionProperty[],
    ): void => {
      const topicRule = new iot.CfnTopicRule(this, `${CONSTRUCT_IDS[key]}Rule`, {
        ruleName: names.rules[key],
        topicRulePayload: {
          sql: sql(from, withDeviceId),
          awsIotSqlVersion: SQL_VERSION,
          ruleDisabled: false,
          actions,
        },
      });
      // The role's inline policy must exist before the rule sends its first message.
      topicRule.node.addDependency(r);
    };

    const fastRole = role('fast', false, true);
    rule('fast', t.evtFilter, false, fastRole, [republish(fastRole, t.hzFromTopic)]);

    for (const [key, from] of [
      ['stream', t.evtFilter],
      ['state', t.ruleEvtState],
      ['ack', t.ruleAck],
    ] as const) {
      const r = role(key, true, false);
      rule(key, from, true, r, [toStream(r)]);
    }

    const revtRole = role('revt', true, true);
    rule('revt', t.ruleRevt, false, revtRole, [
      republish(revtRole, t.hzFromPayload),
      toStream(revtRole),
    ]);

    new CfnOutput(this, 'StreamName', {
      value: stream.streamName,
      description: 'kohra-events-<stage>, for the Hazard Service (S-07). Not a stage-file key.',
    });
    new CfnOutput(this, 'StreamArn', { value: stream.streamArn });
  }
}
