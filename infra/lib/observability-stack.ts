import { CfnResource, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import { SnsAction } from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subscriptions from 'aws-cdk-lib/aws-sns-subscriptions';
import {
  AckSource,
  AlertLevel,
  EvtTopicEventType,
  ResponderEventType,
  StateRuleEventType,
  config,
  type StageConfig,
} from '@kohra/core/contracts';
import type { Construct } from 'constructs';
import { hazardNames } from './hazard-stack';
import { messagingNames } from './messaging-stack';

/**
 * Inboxes for the alarm topic and the dev budget.
 * Committed so synth and deploy-dev need no environment variable.
 * Tests pass a fixture and do not assert these addresses.
 */
export const ALARM_EMAILS = ['shreyasbs2006@gmail.com', 'kapoormuhir@gmail.com'] as const;

/**
 * One minute. Lambda, Kinesis stream, SQS and IoT metrics are published every minute
 * (IoT metrics page; CDK canned metrics for Kinesis, Lambda and SQS). The CDK helpers
 * default a graph to five minutes. That default is not the publish interval.
 */
const PERIOD = Duration.minutes(1);
/** TD 17.3: three of five minutes, and five minutes of Hazard errors. */
const FIVE_MINUTES = 5;
/** TD 17.3: any visible message in the Hazard dead-letter queue. */
const ANY_VISIBLE_MESSAGE = 1;
/** TD 17.3: RuleMessageThrottled > 0. */
const ANY_THROTTLE = 0;

export interface ObservabilityStackProps extends StackProps {
  readonly stageConfig: StageConfig;
  /** Fixture in tests. Deploy passes {@link ALARM_EMAILS}. */
  readonly alarmEmails: readonly string[];
}

/** Demo keeps the dashboard and alarms. Dev and sandboxes do not (Q52). */
export function observabilityRemovalPolicy(stage: string): RemovalPolicy {
  return stage === 'demo' ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;
}

interface AwsMetric {
  readonly namespace: string;
  readonly metricName: string;
  readonly statistic: string;
  readonly dimensions?: Record<string, string>;
  readonly label?: string;
}

function awsMetric(props: AwsMetric): cloudwatch.Metric {
  return new cloudwatch.Metric({
    namespace: props.namespace,
    metricName: props.metricName,
    statistic: props.statistic,
    period: PERIOD,
    label: props.label,
    dimensionsMap: props.dimensions,
  });
}

/**
 * Dashboard, alarms, the alarm email topic and the dev-only budget (TD 15.1, TD 17.3).
 * Construct id `Observability`; stack name `Kohra-<stage>-Observability`.
 * Names come from {@link messagingNames} and {@link hazardNames}. No lookup and no export.
 */
export class ObservabilityStack extends Stack {
  constructor(scope: Construct, id: string, props: ObservabilityStackProps) {
    const { stageConfig, alarmEmails, ...stackProps } = props;
    super(scope, id, stackProps);
    if (alarmEmails.length === 0) {
      throw new Error('Observability needs an alarm email');
    }
    const stage = stageConfig.stage;
    const namespace = `KOHRA/${stage}`;
    const streamName = messagingNames(stage).stream;
    const hazardFn = hazardNames(stage).fn;
    const dlqName = hazardNames(stage).dlq;
    const keep = observabilityRemovalPolicy(stage);

    const topic = new sns.Topic(this, 'Alarms', {
      topicName: `kohra-alarms-${stage}`,
      displayName: `KOHRA ${stage}`,
    });
    for (const email of alarmEmails) {
      topic.addSubscription(new subscriptions.EmailSubscription(email));
    }

    const kohra = (
      metricName: string,
      dimensions: Record<string, string>,
      statistic: string,
      label: string,
    ): cloudwatch.Metric => awsMetric({ namespace, metricName, statistic, dimensions, label });

    const alarms: cloudwatch.Alarm[] = [];
    const arm = (
      constructId: string,
      alarmName: string,
      metric: cloudwatch.IMetric,
      threshold: number,
      evaluationPeriods: number,
      datapointsToAlarm: number,
      comparison: cloudwatch.ComparisonOperator,
      description: string,
    ): void => {
      const alarm = new cloudwatch.Alarm(this, constructId, {
        alarmName,
        alarmDescription: description,
        metric,
        threshold,
        evaluationPeriods,
        datapointsToAlarm,
        comparisonOperator: comparison,
        treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
      });
      alarm.addAlarmAction(new SnsAction(topic));
      alarms.push(alarm);
    };

    for (const lvl of AlertLevel.options) {
      arm(
        `Latency${lvl}`,
        `kohra-latency-${lvl}-${stage}`,
        kohra('AlertLatencyMs', { lvl }, 'p95', `${lvl} p95`),
        config.alarm.latencyP95Ms,
        FIVE_MINUTES,
        config.alarm.latencyBreachesIn5,
        cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
        `Alert latency p95 for ${lvl} is above ${config.alarm.latencyP95Ms} ms`,
      );
    }

    const hazardErrors = awsMetric({
      namespace: 'AWS/Lambda',
      metricName: 'Errors',
      statistic: 'Sum',
      dimensions: { FunctionName: hazardFn },
      label: 'Errors',
    });
    const hazardInvocations = awsMetric({
      namespace: 'AWS/Lambda',
      metricName: 'Invocations',
      statistic: 'Sum',
      dimensions: { FunctionName: hazardFn },
    });
    arm(
      'HazardErrors',
      `kohra-hazard-errors-${stage}`,
      new cloudwatch.MathExpression({
        expression: '100 * (errors / invocations)',
        usingMetrics: {
          errors: hazardErrors.with({ visible: false }),
          invocations: hazardInvocations.with({ visible: false }),
        },
        period: PERIOD,
        label: 'Hazard error percent',
      }),
      config.alarm.errorPct,
      FIVE_MINUTES,
      FIVE_MINUTES,
      cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      `Hazard Service error rate is above ${config.alarm.errorPct} percent`,
    );

    const iteratorAge = awsMetric({
      namespace: 'AWS/Kinesis',
      metricName: 'GetRecords.IteratorAgeMilliseconds',
      statistic: 'Maximum',
      dimensions: { StreamName: streamName },
      label: streamName,
    });
    arm(
      'IteratorAge',
      `kohra-iterator-age-${stage}`,
      iteratorAge,
      config.alarm.iteratorAgeMs,
      1,
      1,
      cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      `Iterator age on ${streamName} is above ${config.alarm.iteratorAgeMs} ms`,
    );

    const visibleMessages = awsMetric({
      namespace: 'AWS/SQS',
      metricName: 'ApproximateNumberOfMessagesVisible',
      statistic: 'Maximum',
      dimensions: { QueueName: dlqName },
      label: dlqName,
    });
    arm(
      'DeadLetters',
      `kohra-dlq-${stage}`,
      visibleMessages,
      ANY_VISIBLE_MESSAGE,
      1,
      1,
      cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      `The Hazard dead-letter queue ${dlqName} has a visible message`,
    );

    // AWS/IoT RuleMessageThrottled (TD 17.3). Published every minute.
    // No RuleName dimension: one alarm covers all five rules (Q52).
    arm(
      'RuleThrottle',
      `kohra-rule-throttle-${stage}`,
      awsMetric({
        namespace: 'AWS/IoT',
        metricName: 'RuleMessageThrottled',
        statistic: 'Sum',
        label: 'RuleMessageThrottled',
      }),
      ANY_THROTTLE,
      1,
      1,
      cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      'An IoT rule throttled a message',
    );

    topic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'CloudWatchPublish',
        principals: [new iam.ServicePrincipal('cloudwatch.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [topic.topicArn],
        conditions: {
          ArnEquals: { 'aws:SourceArn': alarms.map((alarm) => alarm.alarmArn) },
        },
      }),
    );

    const levels = (metricName: string, statistic: string): cloudwatch.Metric[] =>
      AlertLevel.options.map((lvl) => kohra(metricName, { lvl }, statistic, `${lvl} ${statistic}`));

    const eventTypes: readonly string[] = [
      ...EvtTopicEventType.options,
      ...StateRuleEventType.options,
      ...ResponderEventType.options,
      'ACK',
    ];

    // Connect.Success is published with Protocol. Valid values are MQTT and HTTP.
    const connections = (['MQTT', 'HTTP'] as const).map((protocol) =>
      awsMetric({
        namespace: 'AWS/IoT',
        metricName: 'Connect.Success',
        statistic: 'Sum',
        dimensions: { Protocol: protocol },
        label: protocol,
      }),
    );

    const graph = (
      title: string,
      metrics: cloudwatch.IMetric[],
      width: number,
    ): cloudwatch.GraphWidget =>
      new cloudwatch.GraphWidget({ title, width, height: 6, period: PERIOD, left: metrics });

    new cloudwatch.Dashboard(this, 'Dashboard', {
      dashboardName: `KOHRA-${stage}`,
      widgets: [
        [
          graph(
            'Alert latency',
            AlertLevel.options.flatMap((lvl) => [
              kohra('AlertLatencyMs', { lvl }, 'p50', `${lvl} p50`),
              kohra('AlertLatencyMs', { lvl }, 'p95', `${lvl} p95`),
            ]),
            24,
          ),
        ],
        [
          graph(
            'Lead time',
            AlertLevel.options.flatMap((lvl) =>
              AckSource.options.map((src) =>
                kohra('LeadTimeS', { lvl, src }, 'Average', `${lvl} ${src}`),
              ),
            ),
            24,
          ),
        ],
        [
          graph(
            'events per minute',
            eventTypes.map((type) => kohra('EventsIn', { type }, 'Sum', type)),
            24,
          ),
        ],
        [
          graph('Active clusters', levels('ClustersActive', 'Average'), 12),
          graph('Pileups forming', levels('PileupsForming', 'Average'), 12),
        ],
        [
          graph('Iterator age', [iteratorAge], 8),
          graph('Lambda errors', [hazardErrors], 8),
          graph('IoT connections', connections, 8),
        ],
      ],
    });

    if (stage === 'dev') {
      const limit = Math.max(...config.alarm.budgetUsd);
      const subscribers = alarmEmails.map((address) => ({
        subscriptionType: 'EMAIL',
        address,
      }));
      new budgets.CfnBudget(this, 'Monthly', {
        budget: {
          budgetName: 'kohra-monthly-dev',
          budgetType: 'COST',
          timeUnit: 'MONTHLY',
          budgetLimit: { amount: limit, unit: 'USD' },
          costTypes: { includeCredit: false },
        },
        notificationsWithSubscribers: config.alarm.budgetUsd.map((amount) => ({
          notification: {
            comparisonOperator: 'GREATER_THAN',
            notificationType: 'ACTUAL',
            threshold: amount,
            thresholdType: 'ABSOLUTE_VALUE',
          },
          subscribers,
        })),
      });
    }

    for (const child of this.node.findAll()) {
      if (CfnResource.isCfnResource(child)) child.applyRemovalPolicy(keep);
    }
  }
}
