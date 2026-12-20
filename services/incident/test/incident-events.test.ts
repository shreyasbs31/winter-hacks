import { HazardDomainEvent, IncidentChange, IncidentId } from '@kohra/core/contracts';
import { describe, expect, it } from 'vitest';
import { buildSamples, toLambdaEvents } from '../../../tools/sample-domain-events/src/samples';
import { IncidentNotFoundForTransitionError } from '../src/domain/incidents';
import { INCIDENT_TTL_SECONDS } from '../src/domain/types';
import { createEventBridgeHandler } from '../src/handlers/eventbridge';
import {
  createLogCapture,
  InMemoryClusterReader,
  InMemoryIncidentRepository,
  RecordingIncidentPublisher,
} from './fakes';

describe('incident EventBridge consumer', () => {
  const now = 1_766_030_400_000;
  const crashClusterId = 'C-01JFXA0000CRASH0000000000A';
  const crashIncidentKey = IncidentId.parse('I-01JFXA0000CRASH0000000000A');
  const pileupIncidentKey = IncidentId.parse(`P-${crashClusterId}`);
  const cancelIncidentKey = IncidentId.parse('I-01JFXA0000CANCE0000000000B');

  it('FR-SOS-06 processes buildSamples full lifecycle through all 6 domain event types', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    const { logger } = createLogCapture();
    const handle = createEventBridgeHandler({ stage: 'dev', repo, publisher, logger });

    const lambdaEvents = toLambdaEvents(buildSamples(now));
    for (const ev of lambdaEvents) {
      await handle(ev, { awsRequestId: 'req-sample' });
    }

    expect(publisher.published).toHaveLength(7);

    const changes = publisher.published.map((p) => p.change);
    expect(changes.map((c) => [c.id, c.status, c.sos])).toEqual([
      [crashIncidentKey, 'UNCONFIRMED', 'PROMPTED'],
      [crashIncidentKey, 'CONFIRMED', 'HELP'],
      [pileupIncidentKey, 'CONFIRMED', 'NONE'],
      [crashIncidentKey, 'RESOLVED', 'HELP'],
      [pileupIncidentKey, 'RESOLVED', 'NONE'],
      [cancelIncidentKey, 'UNCONFIRMED', 'PROMPTED'],
      [cancelIncidentKey, 'CANCELLED', 'OK'],
    ]);

    const resolvedCrash = await repo.getById(crashIncidentKey);
    const resolvedPileup = await repo.getById(pileupIncidentKey);
    const cancelledCrash = await repo.getById(cancelIncidentKey);

    expect(resolvedCrash?.status).toBe('RESOLVED');
    expect(resolvedCrash?.timeline.map((t) => t.event)).toEqual([
      'CrashReported',
      'CrashConfirmed',
      'ClusterEnded',
    ]);
    expect(resolvedPileup?.status).toBe('RESOLVED');
    expect(resolvedPileup?.members).toBe(3);
    expect(resolvedPileup?.qlen).toBe(320);
    expect(cancelledCrash?.status).toBe('CANCELLED');
    expect(cancelledCrash?.roadName).toBeNull();
  });

  it('FR-SOS-06 ClusterEnded that arrives before CrashReported still resolves the later incident', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    const handle = createEventBridgeHandler({ stage: 'dev', repo, publisher });
    const hz = '01JFXB0000REORD0000000000D';
    const clusterId = `C-${hz}`;

    await handle({
      source: 'kohra.hazard',
      'detail-type': 'ClusterEnded',
      detail: {
        v: 1,
        clusterId,
        home: 'tsyz8',
        at: now + 2_000,
        reason: 'CLEARED',
      },
    });
    await handle({
      source: 'kohra.hazard',
      'detail-type': 'CrashReported',
      detail: {
        v: 1,
        clusterId,
        home: 'tsyz8',
        at: now + 1_000,
        hz,
        pos: { lat: 28.07121, lon: 77.03452 },
        roadName: 'NH 48',
        hdg: 92,
      },
    });

    const incident = await repo.getById(IncidentId.parse(`I-${hz}`));
    expect(incident?.status).toBe('RESOLVED');
    expect(incident?.timeline.map((entry) => entry.event)).toEqual([
      'CrashReported',
      'ClusterEnded',
    ]);
  });

  it('FR-SOS-06 ClusterEnded resolves active incidents for clusterId and leaves CANCELLED untouched', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    const handle = createEventBridgeHandler({ stage: 'sbx-muhir', repo, publisher });

    const samples = buildSamples(now);
    const events = toLambdaEvents(samples);
    const cancelClusterEvents = events.slice(5);
    for (const ev of cancelClusterEvents) {
      await handle(ev);
    }

    const beforeEnded = publisher.published.length;
    await handle({
      version: '0',
      id: 'ended-cancel',
      'detail-type': 'ClusterEnded',
      source: 'kohra.hazard',
      account: '000000000000',
      time: new Date(now + 20_000).toISOString(),
      region: 'ap-south-1',
      resources: [],
      detail: {
        v: 1,
        clusterId: 'C-01JFXA0000CANCE0000000000B',
        home: 'tsyz8',
        at: now + 20_000,
        reason: 'CLEARED',
      },
    });

    const cancelled = await repo.getById(cancelIncidentKey);
    expect(cancelled?.status).toBe('CANCELLED');
    expect(cancelled?.sos).toBe('OK');
    expect(publisher.published).toHaveLength(beforeEnded);
  });

  it('FR-SOS-06 duplicate delivery is idempotent and emits no duplicate IncidentChange', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    const handle = createEventBridgeHandler({ stage: 'dev', repo, publisher });

    const events = toLambdaEvents(buildSamples(now));
    for (const ev of events) {
      await handle(ev);
      await handle(ev);
    }

    expect(publisher.published).toHaveLength(7);
    const counts = await repo.countByStatus();
    expect(counts).toEqual({
      UNCONFIRMED: 0,
      CONFIRMED: 0,
      CANCELLED: 1,
      RESOLVED: 2,
    });
  });

  it('FR-SOS-06 CrashReported copies members and qlen from the live cluster', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    const handle = createEventBridgeHandler({
      stage: 'dev',
      repo,
      publisher,
      clusters: new InMemoryClusterReader([
        {
          id: crashClusterId,
          lvl: 'RED_PLUS',
          kind: 'CRASH',
          state: 'ACTIVE',
          road: { way: 1, dir: 1, layer: 0, cls: 'motorway' },
          head: { lat: 28.07121, lon: 77.03452, way: 1, dir: 1, layer: 0, s: 100 },
          tail: { lat: 28.07433, lon: 77.03401, way: 1, dir: 1, layer: 0, s: 50 },
          qlen: 345,
          members: 3,
          warned: 2,
          hzs: ['01JFXA0000CRASH0000000000A'],
          since: now,
          updated: now,
          expires: now + 1_800_000,
          gh5: 'tsyz8',
        },
      ]),
    });

    await handle({
      source: 'kohra.hazard',
      'detail-type': 'CrashReported',
      detail: {
        v: 1,
        clusterId: crashClusterId,
        home: 'tsyz8',
        at: now,
        hz: '01JFXA0000CRASH0000000000A',
        pos: { lat: 28.07121, lon: 77.03452 },
        roadName: 'NH 48',
        hdg: 92,
      },
    });

    const incident = await repo.getById(crashIncidentKey);
    expect(incident?.members).toBe(3);
    expect(incident?.qlen).toBe(345);
  });

  it('FR-SOS-06 retries publication after the incident write succeeds and MQTT fails', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    let rejectNext = false;
    const handle = createEventBridgeHandler({
      stage: 'dev',
      repo,
      publisher: {
        publish(stage, change) {
          if (rejectNext) {
            rejectNext = false;
            return Promise.reject(new Error('MQTT unavailable'));
          }
          return publisher.publish(stage, change);
        },
      },
    });

    for (const event of toLambdaEvents(buildSamples(now))) {
      if (HazardDomainEvent.parse(event)['detail-type'] !== 'ClusterOpened') {
        rejectNext = true;
        await expect(handle(event)).rejects.toThrow('MQTT unavailable');
      }
      await handle(event);
      const delivered = publisher.published.length;
      await handle(event);
      expect(publisher.published).toHaveLength(delivered);
    }

    expect(publisher.published).toHaveLength(7);
    expect([...repo.items.values()].every((item) => !item.publishPending)).toBe(true);
  });

  it('FR-SOS-06 SECOND_DEVICE confirms without overwriting PROMPTED and retries out-of-order updates', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    const handle = createEventBridgeHandler({ stage: 'dev', repo, publisher });

    const hz = '01JFXB0000SECND0000000000C';
    const clusterId = `C-${hz}`;
    const confirmSecondDevice = {
      source: 'kohra.hazard',
      'detail-type': 'CrashConfirmed',
      detail: { v: 1, clusterId, home: 'tsyz8', at: now + 5000, hz, reason: 'SECOND_DEVICE' },
    };

    await expect(handle(confirmSecondDevice)).rejects.toThrow(IncidentNotFoundForTransitionError);

    await handle({
      source: 'kohra.hazard',
      'detail-type': 'CrashReported',
      detail: {
        v: 1,
        clusterId,
        home: 'tsyz8',
        at: now + 1000,
        hz,
        pos: { lat: 28.07121, lon: 77.03452 },
        roadName: 'NH 48',
        hdg: 92,
      },
    });
    await handle(confirmSecondDevice);
    await handle({
      source: 'kohra.hazard',
      'detail-type': 'CrashConfirmed',
      detail: { v: 1, clusterId, home: 'tsyz8', at: now + 16_000, hz, reason: 'SOS_HELP' },
    });

    expect(publisher.published.map((p) => [p.change.status, p.change.sos])).toEqual([
      ['UNCONFIRMED', 'PROMPTED'],
      ['CONFIRMED', 'PROMPTED'],
      ['CONFIRMED', 'HELP'],
    ]);
  });

  it('FR-SOS-06 rejects invalid EventBridge input via HazardDomainEvent.parse', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    const { logger, lines } = createLogCapture();
    const handle = createEventBridgeHandler({ stage: 'dev', repo, publisher, logger });

    await expect(
      handle({
        source: 'other.source',
        'detail-type': 'CrashReported',
        detail: {},
      }),
    ).rejects.toThrow();

    await expect(
      handle({
        source: 'kohra.hazard',
        'detail-type': 'CrashReported',
        detail: {
          v: 1,
          clusterId: crashClusterId,
          home: 'tsyz8',
          at: now,
          hz: '01JFXA0000CRASH0000000000A',
          pos: { lat: 28.07121, lon: 77.03452 },
          roadName: null,
          hdg: 180,
          did: 'secret-device-id',
        },
      }),
    ).rejects.toThrow();

    expect(lines.join('\n')).not.toContain('secret-device-id');
    expect(lines.join('\n')).not.toContain('28.07121');
  });

  it('FR-SOS-07 validates every published IncidentChange with dir in degrees and strictly no home', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    const handle = createEventBridgeHandler({ stage: 'demo', repo, publisher });

    for (const ev of toLambdaEvents(buildSamples(now))) {
      await handle(ev);
    }

    for (const entry of publisher.published) {
      expect(entry.stage).toBe('demo');
      const parsed = IncidentChange.parse(entry.change);
      expect('home' in parsed).toBe(false);
      expect(parsed.dir).toBeGreaterThanOrEqual(0);
      expect(parsed.dir).toBeLessThanOrEqual(360);
    }

    const first = publisher.published[0]?.change;
    expect(first?.dir).toBe(184);
    expect(first?.roadName).toBe('Delhi-Mumbai Expressway');
  });

  it('NFR-08 sets 90-day DynamoDB TTL in epoch seconds and keeps logs free of did and coordinates', async () => {
    const repo = new InMemoryIncidentRepository();
    const publisher = new RecordingIncidentPublisher();
    const { logger, lines } = createLogCapture();
    const handle = createEventBridgeHandler({ stage: 'dev', repo, publisher, logger });

    for (const ev of toLambdaEvents(buildSamples(now))) {
      await handle(ev, { awsRequestId: 'req-nfr08' });
    }

    const item = await repo.getById(crashIncidentKey);
    expect(item).not.toBeNull();
    expect(item?.ttl).toBe(Math.floor((now + 1_800_000) / 1000) + INCIDENT_TTL_SECONDS);
    expect(item?.ttl).toBeLessThan(10_000_000_000);
    expect(JSON.stringify(item)).not.toContain('did');

    const logText = lines.join('\n');
    expect(logText).not.toContain('28.07121');
    expect(logText).not.toContain('77.03452');
    expect(logText).not.toContain('did');
  });
});
