import { App } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { config } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../lib/app';
import { hazardNames } from '../lib/hazard-stack';
import { messagingNames } from '../lib/messaging-stack';
import { ALARM_EMAILS, ObservabilityStack } from '../lib/observability-stack';
import { loadStage } from '../lib/stage';

const FIXTURE = ['alarm@example.com', 'budget@example.com'] as const;
const devApp = buildApp(new App(), loadStage('dev'), FIXTURE);
const dev = Template.fromStack(devApp.observability);
const demo = templateFor('demo');
const sandbox = templateFor('sbx-shreyas');

describe('Observability stack', () => {
  it('NFR-12 dev has the dashboard, the topic and the alarms', () => {
    expect(devApp.observability.stackName).toBe('Kohra-dev-Observability');
    expect(devApp.observability.dependencies).toEqual([]);
    expect(Object.keys(devApp).sort()).toEqual([
      'ci',
      'edge',
      'hazard',
      'identity',
      'incident',
      'messaging',
      'observability',
      'origin',
      'visibility',
    ]);
    dev.resourceCountIs('AWS::CloudWatch::Dashboard', 1);
    dev.resourceCountIs('AWS::SNS::Topic', 1);
    dev.resourceCountIs('AWS::SNS::Subscription', FIXTURE.length);
    dev.resourceCountIs('AWS::CloudWatch::Alarm', 7);
    dev.hasResourceProperties('AWS::CloudWatch::Dashboard', { DashboardName: 'KOHRA-dev' });
    dev.hasResourceProperties('AWS::SNS::Topic', { TopicName: 'kohra-alarms-dev' });
    for (const email of FIXTURE) {
      dev.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'email', Endpoint: email });
    }
    for (const name of [
      'kohra-latency-AMBER-dev',
      'kohra-latency-RED-dev',
      'kohra-latency-RED_PLUS-dev',
      'kohra-hazard-errors-dev',
      'kohra-iterator-age-dev',
      'kohra-dlq-dev',
      'kohra-rule-throttle-dev',
    ]) {
      dev.hasResourceProperties('AWS::CloudWatch::Alarm', { AlarmName: name });
    }

    const board = JSON.stringify(dev.findResources('AWS::CloudWatch::Dashboard'));
    expect(board).toContain('KOHRA/dev');
    expect(board).toContain('AlertLatencyMs');
    expect(board).toContain('p50');
    expect(board).toContain('p95');
    expect(board).toContain('LeadTimeS');
    expect(board).toContain('EventsIn');
    expect(board).toContain('events per minute');
    expect(board).toContain('ClustersActive');
    expect(board).toContain('PileupsForming');
    expect(board).toContain('GetRecords.IteratorAgeMilliseconds');
    expect(board).toContain(messagingNames('dev').stream);
    expect(board).toContain('Connect.Success');
    expect(board).toContain('IoT connections');
    expect(board).toContain('period\\":60');
    for (const lvl of ['AMBER', 'RED', 'RED_PLUS']) expect(board).toContain(lvl);
  });

  it('NFR-12 latency alarms are p95 per level, three of five minutes', () => {
    for (const lvl of ['AMBER', 'RED', 'RED_PLUS']) {
      const alarm = byName(dev, `kohra-latency-${lvl}-dev`);
      const text = JSON.stringify(alarm);
      expect(text).toContain('"Namespace":"KOHRA/dev"');
      expect(text).toContain('"MetricName":"AlertLatencyMs"');
      expect(text).toContain('"Stat":"p95"');
      expect(text).toContain('"Name":"lvl"');
      expect(text).toContain(`"Value":"${lvl}"`);
      expect(text).toContain('"Period":60');
      expect(text).not.toContain('VisibilityCacheHit');
      expect(prop(alarm, 'Threshold')).toBe(config.alarm.latencyP95Ms);
      expect(prop(alarm, 'EvaluationPeriods')).toBe(5);
      expect(prop(alarm, 'DatapointsToAlarm')).toBe(config.alarm.latencyBreachesIn5);
      expect(prop(alarm, 'TreatMissingData')).toBe('notBreaching');
      expect(prop(alarm, 'ComparisonOperator')).toBe('GreaterThanThreshold');
    }
  });

  it('NFR-12 the hazard error alarm uses the hazard function and not the sweeper', () => {
    const alarm = byName(dev, 'kohra-hazard-errors-dev');
    const text = JSON.stringify(alarm);
    expect(text).toContain('100 * (errors / invocations)');
    expect(text).toContain('"Namespace":"AWS/Lambda"');
    expect(text).toContain('"MetricName":"Errors"');
    expect(text).toContain('"MetricName":"Invocations"');
    expect(text).toContain('"Stat":"Sum"');
    expect(text).toContain(hazardNames('dev').fn);
    expect(text).not.toContain(hazardNames('dev').sweeper);
    expect(prop(alarm, 'Threshold')).toBe(config.alarm.errorPct);
    expect(prop(alarm, 'EvaluationPeriods')).toBe(5);
    expect(prop(alarm, 'DatapointsToAlarm')).toBe(5);
    expect(prop(alarm, 'TreatMissingData')).toBe('notBreaching');
    expect(prop(alarm, 'ComparisonOperator')).toBe('GreaterThanThreshold');
    expect(JSON.stringify(dev.toJSON())).not.toContain(hazardNames('dev').sweeper);
  });

  it('NFR-12 iterator age, dead letters and rule throttling page the same topic', () => {
    const age = byName(dev, 'kohra-iterator-age-dev');
    const ageText = JSON.stringify(age);
    expect(ageText).toContain('"Namespace":"AWS/Kinesis"');
    expect(ageText).toContain('"MetricName":"GetRecords.IteratorAgeMilliseconds"');
    expect(ageText).toContain('"Stat":"Maximum"');
    expect(ageText).toContain(messagingNames('dev').stream);
    expect(prop(age, 'Threshold')).toBe(config.alarm.iteratorAgeMs);
    expect(prop(age, 'EvaluationPeriods')).toBe(1);
    expect(prop(age, 'ComparisonOperator')).toBe('GreaterThanThreshold');
    expect(prop(age, 'TreatMissingData')).toBe('notBreaching');

    const dlq = byName(dev, 'kohra-dlq-dev');
    const dlqText = JSON.stringify(dlq);
    expect(dlqText).toContain('"Namespace":"AWS/SQS"');
    expect(dlqText).toContain('"MetricName":"ApproximateNumberOfMessagesVisible"');
    expect(dlqText).toContain('"Stat":"Maximum"');
    expect(dlqText).toContain(hazardNames('dev').dlq);
    expect(dlqText).not.toContain('ApproximateNumberOfMessagesNotVisible');
    expect(prop(dlq, 'Threshold')).toBe(1);
    expect(prop(dlq, 'EvaluationPeriods')).toBe(1);
    expect(prop(dlq, 'ComparisonOperator')).toBe('GreaterThanOrEqualToThreshold');

    const rule = byName(dev, 'kohra-rule-throttle-dev');
    const ruleText = JSON.stringify(rule);
    expect(ruleText).toContain('"Namespace":"AWS/IoT"');
    expect(ruleText).toContain('"MetricName":"RuleMessageThrottled"');
    expect(ruleText).toContain('"Stat":"Sum"');
    expect(ruleText).not.toContain('RuleName');
    expect(ruleText).not.toContain('RuleExecutionThrottled');
    expect(ruleText).not.toContain('"Dimensions"');
    expect(prop(rule, 'Threshold')).toBe(0);
    expect(prop(rule, 'EvaluationPeriods')).toBe(1);
    expect(prop(rule, 'ComparisonOperator')).toBe('GreaterThanThreshold');
  });

  it('NFR-12 there is no API alarm, incidents widget or visibility metric', () => {
    const json = JSON.stringify(dev.toJSON());
    expect(json).not.toContain('AWS::ApiGateway');
    expect(json).not.toContain('AWS/ApiGateway');
    expect(json).not.toContain('incidents');
    expect(json).not.toContain('VisibilityCacheHit');
    expect(json).not.toContain('UpstreamWeatherError');
    dev.resourceCountIs('AWS::CloudWatch::Dashboard', 1);
  });

  it('NFR-12 CloudWatch may publish to the alarm topic and AWS star may not', () => {
    const policies = dev.findResources('AWS::SNS::TopicPolicy');
    const text = JSON.stringify(policies);
    expect(text).toContain('cloudwatch.amazonaws.com');
    expect(text).toContain('sns:Publish');
    expect(text).toContain('aws:SourceArn');
    expect(text).not.toContain('"AWS":"*"');
    expect(text).not.toContain('AWS:*');
    expect(JSON.stringify(dev.toJSON())).not.toContain('"AWS":"*"');
  });

  it('NFR-13 the dev budget excludes credits and other stages have none', () => {
    dev.resourceCountIs('AWS::Budgets::Budget', 1);
    demo.resourceCountIs('AWS::Budgets::Budget', 0);
    sandbox.resourceCountIs('AWS::Budgets::Budget', 0);
    const budget = only(dev, 'AWS::Budgets::Budget');
    const body = child(prop(budget, 'Budget'), 'BudgetLimit');
    expect(prop(budget, 'Budget') && child(prop(budget, 'Budget'), 'BudgetName')).toBe(
      'kohra-monthly-dev',
    );
    expect(numberish(child(body, 'Amount'))).toBe(Math.max(...config.alarm.budgetUsd));
    expect(child(body, 'Unit')).toBe('USD');
    expect(child(child(prop(budget, 'Budget'), 'CostTypes'), 'IncludeCredit')).toBe(false);
    const notes = prop(budget, 'NotificationsWithSubscribers');
    expect(Array.isArray(notes)).toBe(true);
    if (!Array.isArray(notes)) return;
    expect(notes).toHaveLength(config.alarm.budgetUsd.length);
    const thresholds = notes.map((note) =>
      numberish(child(child(note, 'Notification'), 'Threshold')),
    );
    expect(thresholds.sort((a, b) => a - b)).toEqual(
      [...config.alarm.budgetUsd].sort((a, b) => a - b),
    );
    for (const note of notes) {
      const notification = child(note, 'Notification');
      expect(child(notification, 'ComparisonOperator')).toBe('GREATER_THAN');
      expect(child(notification, 'ThresholdType')).toBe('ABSOLUTE_VALUE');
      expect(child(notification, 'NotificationType')).toBe('ACTUAL');
      const subscribers = child(note, 'Subscribers');
      expect(JSON.stringify(subscribers)).not.toContain('sns');
      for (const email of FIXTURE) expect(JSON.stringify(subscribers)).toContain(email);
    }
  });

  it('NFR-12 demo retains the topic, the alarms and the dashboard, and dev deletes them', () => {
    expect(policies(demo, 'AWS::SNS::Topic')).toEqual(['Retain']);
    expect(policies(demo, 'AWS::CloudWatch::Alarm')).toEqual(
      Array.from({ length: 7 }, () => 'Retain'),
    );
    expect(policies(demo, 'AWS::CloudWatch::Dashboard')).toEqual(['Retain']);
    expect(policies(demo, 'AWS::SNS::Subscription').every((policy) => policy === 'Retain')).toBe(
      true,
    );
    expect(policies(dev, 'AWS::SNS::Topic')).toEqual(['Delete']);
    expect(policies(dev, 'AWS::CloudWatch::Alarm').every((policy) => policy === 'Delete')).toBe(
      true,
    );
    expect(policies(dev, 'AWS::CloudWatch::Dashboard')).toEqual(['Delete']);
    expect(policies(dev, 'AWS::SNS::Subscription').every((policy) => policy === 'Delete')).toBe(
      true,
    );
    expect(policies(dev, 'AWS::Budgets::Budget')).toEqual(['Delete']);
    expect(policies(sandbox, 'AWS::SNS::Topic')).toEqual(['Delete']);
    expect(policies(sandbox, 'AWS::CloudWatch::Dashboard')).toEqual(['Delete']);
  });

  it('NFR-12 the template has no account id and no real inbox', () => {
    for (const template of [dev, demo, sandbox]) {
      const json = JSON.stringify(template.toJSON());
      expect(json).not.toMatch(/\d{12}/);
      for (const email of ALARM_EMAILS) expect(json).not.toContain(email);
    }
    expect(JSON.stringify(dev.toJSON())).toContain('alarm@example.com');
  });

  it('NFR-12 Ci, Identity, Messaging and Hazard still synthesize', () => {
    expect(devApp.ci.stackName).toBe('KohraCi');
    expect(devApp.identity.stackName).toBe('Kohra-dev-Identity');
    expect(devApp.messaging.stackName).toBe('Kohra-dev-Messaging');
    expect(devApp.hazard.stackName).toBe('Kohra-dev-Hazard');
    const hazard = Template.fromStack(devApp.hazard);
    hazard.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: hazardNames('dev').sweeper,
    });
    hazard.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: hazardNames('dev').fn,
      Timeout: 30,
    });
    hazard.hasResourceProperties('AWS::Lambda::EventSourceMapping', {
      StartingPosition: 'LATEST',
      BatchSize: config.kinesis.batchSize,
      MaximumBatchingWindowInSeconds: config.kinesis.batchWindowS,
      MaximumRetryAttempts: config.kinesis.retries,
      ParallelizationFactor: config.kinesis.parallelisation,
    });
    hazard.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'kohra-hazards-dev',
      TimeToLiveSpecification: { AttributeName: 'ttl', Enabled: true },
    });
    const json = JSON.stringify(hazard.toJSON());
    expect(json).not.toContain('kohra/v1/dev/hz');
    expect(json).toContain('AWS::StackId');
    expect(json).toContain('KOHRA_HASH_SALT');
    const functions = Object.values(hazard.findResources('AWS::Lambda::Function'));
    for (const fn of functions) expect(prop(fn, 'ReservedConcurrentExecutions')).toBeUndefined();
  });
});

function templateFor(stageName: string): Template {
  const stage = loadStage(stageName);
  const stack = new ObservabilityStack(new App(), 'Observability', {
    stackName: `Kohra-${stage.stage}-Observability`,
    env: { region: stage.region },
    stageConfig: stage,
    alarmEmails: FIXTURE,
  });
  return Template.fromStack(stack);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function child(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

function prop(resource: unknown, key: string): unknown {
  return child(child(resource, 'Properties'), key);
}

function byName(template: Template, alarmName: string): unknown {
  const found = Object.values(template.findResources('AWS::CloudWatch::Alarm')).find(
    (resource) => prop(resource, 'AlarmName') === alarmName,
  );
  expect(found, alarmName).toBeDefined();
  return found;
}

function only(template: Template, type: string): unknown {
  const found = Object.values(template.findResources(type));
  expect(found).toHaveLength(1);
  return found[0];
}

function policies(template: Template, type: string): string[] {
  return Object.values(template.findResources(type)).map((resource) => {
    const policy = child(resource, 'DeletionPolicy');
    return typeof policy === 'string' ? policy : '';
  });
}

function numberish(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value !== '' && Number.isFinite(Number(value)))
    return Number(value);
  throw new Error(`not a number: ${JSON.stringify(value)}`);
}
