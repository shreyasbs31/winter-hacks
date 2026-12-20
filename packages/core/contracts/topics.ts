import { z } from 'zod';
import { config } from './config';
import { Gh5 } from './primitives';
import { StageName } from './stage';

/**
 * Stage part of an IoT rule name: rule names allow only letters, digits and `_`,
 * so `sbx-muhir` becomes `sbx_muhir` (Q44).
 */
export function stageRuleSuffix(stage: string): string {
  return StageName.parse(stage).replace(/-/g, '_');
}

/** `kohra/v1/{stage}` (Q44). The TD 5 tables still show the path without the stage. */
export function topicPrefix(stage: string): string {
  return `kohra/v1/${StageName.parse(stage)}`;
}

export type RuleBase =
  'kohra_evt_fast' | 'kohra_evt_stream' | 'kohra_evt_state' | 'kohra_ack' | 'kohra_revt';

/** TD 5 rule name plus the stage suffix (Q44), for example `kohra_evt_state_sbx_muhir`. */
export function ruleName(base: RuleBase, stage: string): string {
  return `${base}_${stageRuleSuffix(stage)}`;
}

/** Basic Ingest topic of a rule (TD 5, Q44): `$aws/rules/<rule name>`. */
export function ruleTopic(
  base: 'kohra_evt_state' | 'kohra_ack' | 'kohra_revt',
  stage: string,
): string {
  return `$aws/rules/${ruleName(base, stage)}`;
}

/** A run id is one topic level: no `/`, `+` or `#`. */
const RunId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/** Topic builders for the TD 5 topics table, with the stage segment (Q44). */
export const topics = {
  /** Phone, simulator → rules: HARD_BRAKE, STOPPED, CRASH, RESUMED. QoS 1. */
  evt: (stage: string, gh5: string): string => `${topicPrefix(stage)}/evt/${Gh5.parse(gh5)}`,
  /** Fast rule and responder rule → phones on the tile. QoS 1. */
  hz: (stage: string, gh5: string): string => `${topicPrefix(stage)}/hz/${Gh5.parse(gh5)}`,
  /** Console subscribe filter for every fast-path hazard (FR-PRF-03, TD 16.3). */
  hzFilter: (stage: string): string => `${topicPrefix(stage)}/hz/+`,
  /** Retained TileState for clusters whose home tile is `gh5`. QoS 1. */
  state: (stage: string, gh5: string): string => `${topicPrefix(stage)}/state/${Gh5.parse(gh5)}`,
  /** Console subscribe filter for every retained tile state (TD 16.3). */
  stateFilter: (stage: string): string => `${topicPrefix(stage)}/state/+`,
  /** ClusterChange → console. QoS 0. */
  opsClusters: (stage: string): string => `${topicPrefix(stage)}/ops/clusters`,
  /** IncidentChange → console. QoS 1. */
  opsIncidents: (stage: string): string => `${topicPrefix(stage)}/ops/incidents`,
  /** SimFrame → console. QoS 0. */
  sim: (stage: string, runId: string): string => `${topicPrefix(stage)}/sim/${RunId.parse(runId)}`,
  /** Console subscribe filter for every live run (TD 13.1). */
  simFilter: (stage: string): string => `${topicPrefix(stage)}/sim/+`,
  /** SimCommand from admins → simulator. QoS 1. */
  simctl: (stage: string): string => `${topicPrefix(stage)}/simctl`,
  /** QUEUE_JOIN, QUEUE_POS, HEARTBEAT, SOS_OK, SOS_HELP. QoS 1. */
  ruleEvtState: (stage: string): string => ruleTopic('kohra_evt_state', stage),
  /** Ack. QoS 0. */
  ruleAck: (stage: string): string => ruleTopic('kohra_ack', stage),
  /** ResponderEvent from the console. QoS 1. */
  ruleRevt: (stage: string): string => ruleTopic('kohra_revt', stage),
} as const;

/** The two filters a phone holds per tile (TD 5): `hz` and `state`. */
export function tileFilters(stage: string, gh5s: readonly string[]): string[] {
  return gh5s.flatMap((gh5) => [topics.hz(stage, gh5), topics.state(stage, gh5)]);
}

/**
 * Index of the tile in `kohra/v1/{stage}/evt/{gh5}` for rule SQL `topic(n)` (Q44):
 * the fast rule republishes to `.../hz/${topic(5)}`.
 */
export const IOT_EVT_GH5_TOPIC_INDEX = 5;

/** Filters per SUBSCRIBE request, an AWS IoT limit (TD 5, TD 12.4). */
export const MQTT_MAX_FILTERS_PER_SUBSCRIBE = config.mqtt.maxFiltersPerSubscribe;
