import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  Ack,
  AckWithDid,
  ClusterChange,
  DOMAIN_EVENT_NAMES,
  Event,
  EventWithDid,
  EventWithSts,
  Gh5,
  HazardDomainEvent,
  Hz,
  HzPayload,
  IncidentChange,
  IOT_EVT_GH5_TOPIC_INDEX,
  MQTT_MAX_FILTERS_PER_SUBSCRIBE,
  ROAD_CLASSES,
  ResponderEvent,
  RoadTile,
  SimCommand,
  SimFrame,
  TileState,
  ClustersResponse,
  IncidentsResponse,
  MetricsResponse,
  TimeResponse,
  VisibilityResponse,
  config,
  domainEventBusName,
  parseDomainEventDetail,
  ruleName,
  td5EventStopped,
  td5TileState,
  tileFilters,
  toPutEventsEntry,
  topics,
  type Ack as AckType,
  type DomainEventName,
} from './index';

const docPath = (rel: string): string => fileURLToPath(new URL(`../../../${rel}`, import.meta.url));
const td = readFileSync(docPath('docs/TECHNICAL_DESIGN.md'), 'utf8');
const configReference = readFileSync(docPath('docs/context/CONFIG_REFERENCE.md'), 'utf8');

function section(doc: string, start: string, end: string): string {
  const from = doc.indexOf(start);
  if (from < 0) throw new Error(`section ${start} not found`);
  const to = doc.indexOf(end, from + start.length);
  return doc.slice(from, to < 0 ? doc.length : to);
}

function jsonBlocks(text: string): unknown[] {
  return [...text.matchAll(/```json\n([\s\S]*?)```/g)].map(
    (m) => JSON.parse(m[1] ?? '') as unknown,
  );
}

function configHas(path: string): boolean {
  let node: unknown = config;
  for (const part of path.split('.')) {
    if (typeof node !== 'object' || node === null || !(part in node)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return true;
}

const td5Examples = jsonBlocks(section(td, '## 5. Messaging contracts', '## 6. '));
const td7Examples = jsonBlocks(section(td, '## 7. Data model', '## 8. '));

const crash = {
  ...td5EventStopped,
  type: 'CRASH',
  seq: 2,
  flags: { ...td5EventStopped.flags, manual: true },
};

const queueJoin = {
  ...td5EventStopped,
  type: 'QUEUE_JOIN',
  hz: null,
  seq: null,
  ref: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
  spdBefore: null,
  decel: null,
};

const ack: AckType = {
  v: 1,
  ref: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
  home: 'ttnfv',
  et: 1766030400123,
  rx: 1766030400500,
  play: 1766030400700,
  src: 'fast',
  dist: 556,
  spd: 22.2,
  vis: 150,
  lvl: 'RED',
  gh5: 'ttnfw',
};

const teamOn = {
  v: 1,
  id: '01JFX9A1B2C3D4E5F6G7H8J9K0',
  type: 'TEAM_ON',
  t: 1766030400123,
  gh5: 'ttnfv',
  home: 'ttnfv',
  pos: { lat: 28.07, lon: 77.03 },
  road: { way: 123456789, dir: 1, cls: 'motorway', layer: 0, s: 1500, name: null },
  note: 'Ambulance on site',
  until: 1766037600123,
};

const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;

describe('TD 5 examples', () => {
  it('NFR-11 the TD 5 Event and TileState examples parse, read straight from the TD', () => {
    expect(td5Examples).toHaveLength(2);
    expect(Event.parse(td5Examples[0]).type).toBe('STOPPED');
    expect(TileState.parse(td5Examples[1]).clusters).toHaveLength(1);
  });

  it('NFR-11 the exported fixtures equal the TD 5 examples', () => {
    expect(td5Examples[0]).toEqual(td5EventStopped);
    expect(td5Examples[1]).toEqual(td5TileState);
  });

  it('NFR-11 the TD 7 road tile example parses', () => {
    expect(td7Examples).toHaveLength(1);
    expect(RoadTile.parse(td7Examples[0]).ways).toHaveLength(1);
  });

  it('NFR-11 the TD 5 Event and an Ack serialise under 1 KB with the cloud fields (Q29)', () => {
    expect(
      bytes({ ...td5EventStopped, sts: 1766030400200, did: 'ap-south-1:'.padEnd(47, 'x') }),
    ).toBeLessThan(1024);
    expect(bytes(ack)).toBeLessThan(1024);
  });
});

describe('Event', () => {
  it('FR-DET-08 every event type parses with its TD 5 required and nullable fields', () => {
    const base = { ...td5EventStopped, seq: 0 };
    const samples = [
      { ...base, type: 'HARD_BRAKE', spdBefore: null },
      { ...base, type: 'STOPPED' },
      crash,
      { ...crash, road: null },
      { ...base, type: 'RESUMED', road: null, decel: null, spdBefore: null },
      { ...base, type: 'HEARTBEAT' },
      { ...base, type: 'SOS_OK', road: null },
      { ...base, type: 'SOS_HELP' },
      queueJoin,
      { ...queueJoin, type: 'QUEUE_POS', ref: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB' },
    ];
    expect(samples.map((s) => Event.parse(s).type)).toEqual([
      'HARD_BRAKE',
      'STOPPED',
      'CRASH',
      'CRASH',
      'RESUMED',
      'HEARTBEAT',
      'SOS_OK',
      'SOS_HELP',
      'QUEUE_JOIN',
      'QUEUE_POS',
    ]);
  });

  it('FR-DET-08 per-type rules: STOPPED needs spdBefore and road, HARD_BRAKE needs decel', () => {
    expect(() => Event.parse({ ...td5EventStopped, spdBefore: null })).toThrow();
    expect(() => Event.parse({ ...td5EventStopped, road: null })).toThrow();
    expect(() => Event.parse({ ...td5EventStopped, type: 'HARD_BRAKE', decel: null })).toThrow();
    expect(() => Event.parse({ ...td5EventStopped, type: 'HEARTBEAT', road: null })).toThrow();
  });

  it('FR-DET-08 queue events carry null hz and seq and require ref; beacons require hz', () => {
    expect(() => Event.parse({ ...queueJoin, hz: td5EventStopped.hz })).toThrow();
    expect(() => Event.parse({ ...queueJoin, ref: null })).toThrow();
    expect(() => Event.parse({ ...td5EventStopped, hz: null })).toThrow();
    expect(() => Event.parse({ ...td5EventStopped, ref: '01JFX7Q8M3K2W9V4T6R1Y5Z0AB' })).toThrow();
  });

  it('FR-DET-08 flags.manual exists only on CRASH and is required there (Q43)', () => {
    expect(() => Event.parse({ ...crash, manual: true })).toThrow();
    expect(() => Event.parse({ ...crash, flags: td5EventStopped.flags })).toThrow();
    expect(() =>
      Event.parse({ ...td5EventStopped, flags: { ...td5EventStopped.flags, manual: false } }),
    ).toThrow();
  });

  it('FR-DET-08 unknown fields, including an event id, are rejected', () => {
    expect(() => Event.parse({ ...td5EventStopped, id: 'x' })).toThrow();
    expect(() => EventWithSts.parse({ ...td5EventStopped, sts: 1, extra: 1 })).toThrow();
    expect(() => Event.parse({ ...td5EventStopped, pos: { lat: 1, lon: 2 } })).toThrow();
  });

  it('FR-DET-08 the device id appears only on stream records, never on hz', () => {
    expect(EventWithDid.parse({ ...td5EventStopped, sts: 1, did: 'abc' }).did).toBe('abc');
    expect(() => EventWithSts.parse({ ...td5EventStopped, sts: 1, did: 'abc' })).toThrow();
    expect(HzPayload.parse({ ...td5EventStopped, sts: 100 })).toMatchObject({ sts: 100 });
    expect(HzPayload.parse({ ...teamOn, sts: 100 })).toMatchObject({ type: 'TEAM_ON' });
    expect(() => HzPayload.parse({ ...td5EventStopped, sts: 1, did: 'x' })).toThrow(/did/);
    expect(() => HzPayload.parse({ ...teamOn, sts: 1, did: 'x' })).toThrow(/did/);
  });

  it('FR-PRF-03 the profile is CAR or HEAVY in P0', () => {
    expect(() => Event.parse({ ...td5EventStopped, prof: 'TWO_WHEELER' })).toThrow();
  });
});

describe('primitives', () => {
  it('NFR-11 geohash tiles use the full base32 alphabet, lowercase, 5 characters', () => {
    for (const ok of ['ttnfv', 'tdr1v', 'tyzzz', 'zzzzz', '00000']) expect(Gh5.parse(ok)).toBe(ok);
    for (const bad of ['ttnf', 'ttnfvv', 'TTNFV', 'ttnfa', 'ttnfi', 'ttnfl', 'ttnfo']) {
      expect(() => Gh5.parse(bad)).toThrow();
    }
  });

  it('NFR-11 ids are 26 uppercase letters or digits', () => {
    expect(Hz.parse('01JFX7Q8M3K2W9V4T6R1Y5Z0AB')).toBeTruthy();
    expect(() => Hz.parse('01jfx7q8m3k2w9v4t6r1y5z0ab')).toThrow();
    expect(() => Hz.parse('01JFX7Q8M3K2W9V4T6R1Y5Z0A')).toThrow();
  });

  it('NFR-11 road class names follow the TD 7 numeric order', () => {
    expect(ROAD_CLASSES[0]).toBe('motorway');
    expect(ROAD_CLASSES[3]).toBe(config.test.roadClass);
    expect(ROAD_CLASSES).toHaveLength(10);
  });
});

describe('topics', () => {
  it('NFR-11 topic builders carry protocol v1 and the stage (Q44)', () => {
    expect(topics.evt('dev', 'ttnfv')).toBe('kohra/v1/dev/evt/ttnfv');
    expect(topics.hz('sbx-muhir', 'tdr1v')).toBe('kohra/v1/sbx-muhir/hz/tdr1v');
    expect(topics.hzFilter('dev')).toBe('kohra/v1/dev/hz/+');
    expect(topics.state('demo', 'tdr1v')).toBe('kohra/v1/demo/state/tdr1v');
    expect(topics.stateFilter('dev')).toBe('kohra/v1/dev/state/+');
    expect(topics.opsClusters('dev')).toBe('kohra/v1/dev/ops/clusters');
    expect(topics.opsIncidents('dev')).toBe('kohra/v1/dev/ops/incidents');
    expect(topics.sim('dev', 'run-1')).toBe('kohra/v1/dev/sim/run-1');
    expect(topics.simFilter('dev')).toBe('kohra/v1/dev/sim/+');
    expect(topics.simctl('dev')).toBe('kohra/v1/dev/simctl');
    expect(topics.ruleEvtState('sbx-muhir')).toBe('$aws/rules/kohra_evt_state_sbx_muhir');
    expect(topics.ruleAck('dev')).toBe('$aws/rules/kohra_ack_dev');
    expect(topics.ruleRevt('demo')).toBe('$aws/rules/kohra_revt_demo');
    expect(ruleName('kohra_evt_fast', 'sbx-shreyas')).toBe('kohra_evt_fast_sbx_shreyas');
    expect(topics.evt('dev', 'ttnfv').split('/')[IOT_EVT_GH5_TOPIC_INDEX - 1]).toBe('ttnfv');
  });

  it('NFR-11 topic builders reject unknown stages, bad tiles and wildcard run ids', () => {
    expect(() => topics.hz('prod', 'ttnfv')).toThrow();
    expect(() => topics.hz('dev', '+')).toThrow();
    expect(() => topics.hz('dev', 'ttnf')).toThrow();
    expect(() => topics.sim('dev', 'a/b')).toThrow();
  });

  it('FR-RLY-02 nine tiles give 18 filters, sent in 3 SUBSCRIBE batches of at most 8', () => {
    const nine = ['ttnfv', 'ttnfy', 'ttnfz', 'ttnfu', 'ttnft', 'ttnfs', 'ttnfg', 'ttnff', 'ttnfe'];
    const filters = tileFilters('local', nine);
    expect(filters).toHaveLength(18);
    expect(MQTT_MAX_FILTERS_PER_SUBSCRIBE).toBe(8);
    expect(Math.ceil(filters.length / MQTT_MAX_FILTERS_PER_SUBSCRIBE)).toBe(3);
  });
});

describe('other payloads', () => {
  it('FR-DET-08 FR-SPD-06 Ack parses with visibility and the stream form adds did and sts', () => {
    expect(Ack.parse(ack).src).toBe('fast');
    expect(Ack.parse(ack).vis).toBe(150);
    expect(AckWithDid.parse({ ...ack, did: 'd', sts: 2 }).did).toBe('d');
    expect(() => Ack.parse({ ...ack, hz: td5EventStopped.hz })).toThrow();
    const withoutVis = {
      v: ack.v,
      ref: ack.ref,
      home: ack.home,
      et: ack.et,
      rx: ack.rx,
      play: ack.play,
      src: ack.src,
      dist: ack.dist,
      spd: ack.spd,
      lvl: ack.lvl,
      gh5: ack.gh5,
    };
    expect(() => Ack.parse(withoutVis)).toThrow();
  });

  it('FR-CON-04 a ResponderEvent parses; its note is at most 140 characters (Q36)', () => {
    expect(ResponderEvent.parse(teamOn).type).toBe('TEAM_ON');
    expect(ResponderEvent.parse({ ...teamOn, type: 'TEAM_OFF', until: null }).until).toBeNull();
    expect(() => ResponderEvent.parse({ ...teamOn, note: 'x'.repeat(141) })).toThrow();
  });

  it('FR-CON-02 ClusterChange is a TileState cluster plus gh5', () => {
    const cluster = td5TileState.clusters[0];
    expect(ClusterChange.parse({ ...cluster, gh5: 'ttnfv' }).gh5).toBe('ttnfv');
    expect(() => ClusterChange.parse(cluster)).toThrow();
  });

  it('FR-SOS-06 IncidentChange has the TD 5 fields, dir in degrees', () => {
    const change = {
      v: 1,
      id: 'P-C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      kind: 'PILEUP',
      status: 'CONFIRMED',
      pos: { lat: 28.07121, lon: 77.03452 },
      roadName: 'Delhi-Mumbai Expressway',
      dir: 184,
      clusterId: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      members: 3,
      qlen: 320,
      sos: 'NONE',
      updated: 1766030400123,
    };
    expect(IncidentChange.parse(change).dir).toBe(184);
    expect(IncidentChange.parse({ ...change, id: 'I-01JFX7Q8M3K2W9V4T6R1Y5Z0AB' }).id).toMatch(
      /^I-/,
    );
    expect(() => IncidentChange.parse({ ...change, id: 'X-1' })).toThrow();
    expect(() => IncidentChange.parse({ ...change, home: 'ttnfv' })).toThrow();
  });

  it('FR-SIM-03 SimFrame and SimCommand carry v 1 (Q5)', () => {
    SimFrame.parse({
      v: 1,
      run: 'r1',
      kohra: true,
      t: 1,
      vehicles: [{ i: 0, lat: 0, lon: 0, spd: 0, equipped: true, status: 'DRIVING' }],
    });
    SimCommand.parse({ v: 1, cmd: 'start', scenario: 'replay-nuh', adoption: 30, seed: 1 });
    expect(() =>
      SimCommand.parse({ cmd: 'start', scenario: 'x', adoption: 30, seed: 1 }),
    ).toThrow();
  });

  it('FR-SPD-01 the visibility and time responses parse (TD 6, Q31)', () => {
    VisibilityResponse.parse({
      cell: '28.0_77.0',
      now: { vis: 150, level: 'DENSE', at: 1 },
      outlook: [{ t: 2, vis: 400, level: 'MODERATE' }],
      worst3h: { level: 'DENSE', from: 1, to: 3 },
      source: 'open-meteo',
    });
    expect(TimeResponse.parse({ now: 1766030400123 }).now).toBe(1766030400123);
  });

  it('FR-CON-02 FR-CON-03 FR-CON-05 console REST envelopes parse (TD 6)', () => {
    expect(ClustersResponse.parse({ clusters: [] }).clusters).toEqual([]);
    expect(IncidentsResponse.parse({ incidents: [], next: null }).next).toBeNull();
    expect(
      MetricsResponse.parse({
        window: '15m',
        latencyP50: 800,
        latencyP95: 1800,
        acks: 0,
        clusters: 0,
        incidents: { UNCONFIRMED: 0, CONFIRMED: 0, CANCELLED: 0, RESOLVED: 0 },
      }).window,
    ).toBe('15m');
  });
});

describe('domain events (TD 10.6)', () => {
  const at = 1766030400123;
  const common = { v: 1, clusterId: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB', home: 'ttnfv', at } as const;
  const head = { lat: 28.07121, lon: 77.03452 };
  const details: Record<DomainEventName, unknown> = {
    ClusterOpened: {
      ...common,
      kind: 'CRASH',
      lvl: 'RED_PLUS',
      pos: head,
      road: { way: 123456789, dir: 1, layer: 0, cls: 'motorway', name: null },
      fog: true,
    },
    ClusterEnded: { ...common, reason: 'EXPIRED' },
    CrashReported: { ...common, hz: td5EventStopped.hz, pos: head, roadName: null, hdg: 184 },
    CrashConfirmed: { ...common, hz: td5EventStopped.hz, reason: 'SECOND_DEVICE' },
    CrashCancelled: { ...common, hz: td5EventStopped.hz },
    PileupForming: { ...common, pos: head, roadName: 'NH 48', hdg: 184, members: 3, qlen: 300 },
  };

  it('FR-SOS-06 every detail parses and none may carry a device id', () => {
    for (const name of DOMAIN_EVENT_NAMES) {
      expect(parseDomainEventDetail(name, details[name])).toMatchObject({ v: 1 });
      expect(() =>
        parseDomainEventDetail(name, { ...(details[name] as object), did: 'x' }),
      ).toThrow();
    }
  });

  it('FR-SOS-06 a PutEvents entry and the Lambda-delivered event round-trip', () => {
    const entry = toPutEventsEntry('dev', 'CrashReported', {
      v: 1,
      clusterId: 'C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB',
      home: 'ttnfv',
      at,
      hz: td5EventStopped.hz,
      pos: head,
      roadName: 'NH 48',
      hdg: 184,
    });
    expect(entry).toMatchObject({
      Source: 'kohra.hazard',
      DetailType: 'CrashReported',
      EventBusName: 'kohra-bus-dev',
    });
    const delivered = HazardDomainEvent.parse({
      version: '0',
      id: 'abc',
      'detail-type': entry.DetailType,
      source: entry.Source,
      account: '000000000000',
      time: '2026-12-18T00:00:00Z',
      region: 'ap-south-1',
      resources: [],
      detail: JSON.parse(entry.Detail) as unknown,
    });
    expect(delivered['detail-type']).toBe('CrashReported');
    if (delivered['detail-type'] === 'CrashReported') expect(delivered.detail.hdg).toBe(184);
    expect(domainEventBusName('sbx-muhir')).toBe('kohra-bus-sbx-muhir');
  });
});

describe('config', () => {
  it('FR-PRF-02 every TD 22 key exists in config', () => {
    const rows = section(td, '## 22. Configuration parameters', '## Sources')
      .split('\n')
      .filter(
        (line) => line.startsWith('| ') && !line.startsWith('| Group') && !line.startsWith('| ---'),
      );
    const keys = rows.flatMap((row) => {
      const cell = row.split('|')[2] ?? '';
      return [...cell.matchAll(/`([a-z]+\.[A-Za-z0-9]+)`/g)].map((m) => m[1] ?? '');
    });
    expect(keys.length).toBeGreaterThan(100);
    expect(keys.filter((key) => !configHas(key))).toEqual([]);
  });

  it('FR-PRF-02 every "Added from prose" key in CONFIG_REFERENCE exists in config', () => {
    const prose = section(configReference, '## Added from prose', '\n## ');
    const keys = [...prose.matchAll(/^\| `([a-z]+\.[A-Za-z0-9]+)`/gm)].map((m) => m[1] ?? '');
    expect(keys.length).toBeGreaterThan(30);
    expect(keys.filter((key) => !configHas(key))).toEqual([]);
  });

  it('FR-PRF-02 profile values are keyed by the event profile', () => {
    const prof = Event.parse(td5EventStopped).prof;
    expect(config.phys.reactionS[prof]).toBe(2.0);
    expect(config.phys.brakeMs2[prof]).toBe(3.5);
    expect(config.rel.leadS[prof].RED).toBe(30);
    expect(config.rel.minDistM.RED_PLUS).toBe(400);
  });
});
