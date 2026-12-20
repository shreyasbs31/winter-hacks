# KOHRA: Technical Design (HLD and LLD)

Dec 17, 2026 · @Shreyas

## 1. Principles and key decisions

KOHRA is edge-first and event-driven: each phone senses and decides for itself, the cloud only relays and remembers, and cost grows with the number of hazards, not the number of drivers. This tab implements the PRD tab; where they disagree on behaviour, the PRD wins. Items marked P1 or P2 follow the PRD’s priorities; everything else is P0.

**Principles**

1. Edge decides, cloud relays. Detection and relevance run on the phone; the cloud fans out, merges and keeps state.
2. Events, not tracks. Phones send events (brake, stop, crash, queue, clear), never a continuous position stream.
3. Contracts first. Topics, schemas and the configuration are versioned (v1) and shared as one TypeScript package; both engineers build against them from hour one.
4. Managed and serverless. No servers to run: IoT Core, Lambda, DynamoDB, Kinesis, S3, CloudFront, API Gateway.
5. Idempotent effects. Events have no ID of their own; every effect in the cloud is an upsert keyed by device and hazard, so a repeated message changes nothing.
6. One rule, one place. Every decision rule (severity, merging, expiry, relevance) is one function in `@kohra/core`, used unchanged by the phone, the cloud and the simulator.
7. Least privilege, short-lived credentials. No keys ship in the app.
8. Observable by default. Every log line about a hazard carries its hazard ID.

**Key decisions (architecture decision records)**

| ID | Decision | Why | Rejected alternative |
| --- | --- | --- | --- |
| ADR-01 | Relevance is computed on the follower’s phone; the cloud fans out by tile | The phone has the exact road, direction and speed; the cloud needs no per-driver state | The cloud computes relevance per follower: needs every phone’s live position (cost, privacy) |
| ADR-02 | No continuous position streaming | Privacy (no trips stored) and cost (about 100 messages per driver-hour instead of 3,600) | 1 Hz telemetry from all phones |
| ADR-03 | Two delivery paths: fast (broker rule republish) and state (stream to the Hazard Service, then retained tile state) | The fast path meets the 2 s promise without waiting for any code; the state path gives merged places and queue tails | One path through a Lambda: adds latency and a failure point to every warning |
| ADR-04 | AWS IoT Core, MQTT over WebSockets, Cognito unauthenticated identities for drivers | Managed broker with fan-out, retained messages and IAM; drivers stay anonymous | Self-hosted MQTT on EC2; API Gateway WebSockets (no topic fan-out) |
| ADR-05 | Routine messages (queue, heartbeat, SOS answers, acknowledgements) use IoT Core Basic Ingest; the alertable events use one normal write-only topic | No messaging charge for the routine messages; a normal topic lets two rules treat alertable events differently (the fast rule drops the device ID, the stream rule keeps it) | Everything on Basic Ingest: one rule per topic, so the fast path would expose device IDs |
| ADR-06 | Kinesis Data Streams, partitioned by the cluster’s home tile, feeds the Hazard Service | All events about one cluster are processed in order by one consumer, even when its queue crosses a tile edge; batching coalesces to the limit of one retained publish per second per topic | An IoT rule invoking a Lambda per event (races on clusters, no batching); partitioning by the sender’s tile (a queue across a tile edge splits in two) |
| ADR-07 | OpenStreetMap road tiles pre-built per geohash-5 cell, served from CloudFront, matched on the phone | Works offline, no per-fix API cost or latency, carries the signal and toll data needed for expected stops | A map-matching API call per GPS fix: cost, latency, fails offline |
| ADR-08 | One TypeScript core library shared by the app, the services, the console and the simulator | Same algorithms everywhere; the simulator exercises the real code | Separate implementations per component |
| ADR-09 | Mobile web app (React, Vite, service worker) as the driver client, hosted on S3 and CloudFront; a native iPhone shell of the same build is P2 | One Mac on a fully remote team: both engineers build and test on their own phones, anyone can try KOHRA from a link, and it runs on Android unchanged | A native or Expo app (every install needs the Mac and a cable) |
| ADR-10 | Voice lines pre-generated with Amazon Polly and cached on the phone | Zero network at alert time, consistent voice | Live text-to-speech at alert time |
| ADR-11 | One region, ap-south-1 (Mumbai) | Lowest latency for Indian users; data stays in India | Multi-region (not needed for v1) |
| ADR-12 | EventBridge bus between the Hazard and Incident Services | Each engineer owns a service behind a clean event contract | Direct Lambda-to-Lambda calls |
| ADR-13 | DynamoDB tables with TTL; no relational database | Key-value access patterns, serverless scaling, automatic expiry | RDS |
| ADR-14 | Visibility from Open-Meteo behind our own Visibility Service API | Free for non-commercial use now; the provider can be swapped without touching the app | Phones calling the weather API directly |
| ADR-15 | No LLM in any path | Nothing in the safety path needs one | Generated alerts or summaries |
| ADR-16 | Deterministic rules shared by phone and cloud: a fixed severity table, fixed detection thresholds, and standard estimators only where they fix a measured problem (a speed filter with a stillness test against GPS drift at stops) | The same answer on every path; every rule is unit-testable and explainable; no labelled Indian fog-driving data exists to fit weights or train a model | Probability scores per hazard (their weights and thresholds would be guesses without labelled data); learned detectors now (no labels; public datasets are small) |
| ADR-17 | One random ID per hazard plus a per-hazard counter; events have no ID of their own | QoS 1, Kinesis and Lambda retries all deliver at least once; idempotent upserts make repeats harmless without a de-duplication table | A random ID per event checked against a table (one more table and one more write per event) |
| ADR-18 | A greedy map matcher with hysteresis first; a hidden Markov model matcher (P1) behind the same interface | The greedy matcher is a fraction of the code and is enough for most roads; the HMM is added only where accuracy demands it | The HMM first: more code before the loop works end to end |
| ADR-19 | Learned models enter only through shadow mode (P2): they run beside the rule, never alert, and replace it only after beating it on labelled drives | The system can improve with data without an untested model in charge of safety warnings | Ship a model directly |

## 2. High-level architecture

A phone publishes an event once; two IoT rules take it from there: the fast rule relays it to every phone on the tile in about a second with no code in the way, while the stream rule feeds the Hazard Service, which maintains the retained tile state, the tables and the incident events.

*Diagram: A warning takes the fast path; state and incidents follow (High-level architecture · fast path and state path)*

Not drawn: road tiles and visibility forecasts reach phones from CloudFront (S3 tiles, the Visibility Service API); emergency-team markers from the console enter through their own rule; the simulator uses the same topics as phones.

## 3. Tech stack and repository layout

Everything is TypeScript in one pnpm monorepo, so the phone, the services, the console and the simulator import the same core library and the same message schemas.

| Layer | Choice | Notes |
| --- | --- | --- |
| Language and runtime | TypeScript 5, Node.js 22 | Lambda runtime nodejs22.x on ARM64 (Graviton) |
| Monorepo | pnpm workspaces, Turborepo | One build, cached tasks |
| Schemas | zod | Runtime validation on the phone and in Lambdas |
| Geometry | ngeohash, rbush (spatial index), @mapbox/polyline, small hand-written vector maths | No heavy GIS dependency on the phone |
| Driver web app | React (latest stable), Vite, TypeScript, vite-plugin-pwa (Workbox service worker), zustand, MapLibre GL JS for the map view (12.8, loaded on first open) | Browser APIs only: Geolocation, DeviceMotion, Web Audio with the Audio Session API, Screen Wake Lock, Web Locks, IndexedDB (idb-keyval), Cache Storage, Web Share; eruda as an on-phone console behind ?debug=1 |
| Messaging client | mqtt.js v5 over WebSockets with a SigV4-signed URL built from Cognito credentials (AWS SDK v3), wrapped in `@kohra/iot-client` (section 12.4) | QoS 1 acknowledgements drive the outbox; Amplify PubSub is the fallback client |
| Console | React, Vite, MapLibre GL JS with an Amazon Location Service map style, TanStack Query, Amplify Auth | Hosted on S3 and CloudFront under /console/ |
| Simulator | Node.js CLI with batch and live modes | Imports `@kohra/core` and `@kohra/iot-client` |
| Infrastructure | AWS CDK v2 (TypeScript) | Every resource in code |
| Tests | Vitest, fast-check (property tests), aedes (in-process MQTT broker), Playwright (console and driver app smoke tests with emulated location) | Run in CI |
| CI | GitHub Actions | Lint, type-check, test, CDK synth on every push |

**Repository layout**

```
kohra/
  AGENTS.md          rules every AI coding agent follows (Build and Demo Plan, section 10)
  CLAUDE.md          one line: @AGENTS.md
  packages/
    core/            @kohra/core, pure TypeScript, no platform dependencies
      contracts/     topics, zod schemas, configuration defaults (section 22)
      estimate/      stillness test, mount calibration, speed filter (8.2)
      detect/        stop state machine, hard brake, queue join, crash report (8.3 to 8.6)
      match/         greedy matcher (HMM in P1), look-ahead path, stop context (8.5, 9.1, 9.2)
      relevance/     path test, distance window, alert scheduler rules (9.3, 9.4)
      severity/      the one severity function (10.3)
      cluster/       merging, head and tail, lifecycle, expiry (10.2 to 10.4)
      physics/       stopping distance, safe speed (9.5)
    iot-client/      @kohra/iot-client: Cognito credentials, SigV4 URL, MQTT (browser and Node)
    tiles-builder/   OpenStreetMap to road tiles (CLI)
  apps/
    drive/           driver web app, Vite + PWA
    console/         Responder Console, served under /console/
    simulator/       traffic model and virtual devices (batch and live)
  services/
    hazard/          Kinesis consumer: clusters, tails, levels, tile state
    sweeper/         scheduled expiry
    incident/        EventBridge consumer and the console HTTP API
    visibility/      visibility and time API, scheduled refresh
    iot-attach/      attaches the console IoT policy to signed-in responders
  infra/             CDK app, one stack per service
  data/              areas.json, test-areas.json, stop-overrides.json, built tiles
  audio/             Polly generation script; clips land in apps/drive/public/audio
  stages/            dev.json, demo.json: public endpoint values per stage
  tools/             fake-hazards, sample-domain-events, smoke, replay-report, create-responder
```

**Ownership in the repo** (50-50, each owns a path from phone to cloud). Muhir owns `core/estimate`, `core/detect`, `core/match`, `tiles-builder`, `data`, the shell, screens, SOS, debug overlay, route replay and trace recorder of `apps/drive`, `services/incident`, `services/iot-attach`, `apps/console` and `tools/replay-report`. Shreyas owns `core/contracts`, `core/severity`, `core/cluster`, `core/relevance`, `core/physics`, `iot-client`, the messaging, hazard cache, alert scheduler and audio modules of `apps/drive`, `services/hazard`, `services/sweeper`, `services/visibility`, `infra`, `stages`, `audio`, `apps/simulator` and the other tools. Changes to `core/contracts` need both to approve.

## 4. Service catalogue

Seven backend services, each deployable alone from its own CDK stack, talking to each other only through MQTT topics, the event stream, EventBridge events or HTTP APIs defined in sections 5 and 6.

| Service | Responsibility | Consumes | Produces | AWS resources | Owner |
| --- | --- | --- | --- | --- | --- |
| S1 Identity and messaging | Anonymous driver identities, responder sign-in, broker, routing rules (fast path) | Phone, console and simulator connections | Republished hazards on hz topics; records on the event stream | Cognito identity pool and user pool, IoT Core, 5 IoT rules, IAM roles | Shreyas |
| S2 Hazard Service | Validate, rate-limit, cluster, queue tails, levels, lifecycle, warned counts, retained tile state, acknowledgement metrics | Event stream (Kinesis), partitioned by home tile | Retained state topics, ops topic, EventBridge domain events, CloudWatch metrics | Lambda, Kinesis Data Streams, DynamoDB (hazards, devices) | Shreyas |
| S3 Sweeper | Expire clusters past their time limit; republish affected tiles | A 1-minute schedule; each run checks every 15 s for 45 s | Same outputs as S2 for expired clusters | Lambda, EventBridge Scheduler | Shreyas |
| S4 Incident Service | Incidents from crashes and forming pileups; the console API | EventBridge domain events; HTTP calls from the console | Incidents table, ops/incidents topic | Lambda, API Gateway HTTP API (Cognito JWT authorizer), DynamoDB (incidents) | Muhir |
| S5 Visibility Service | Visibility forecast per 0.1° cell and quarter hour; server time | HTTP calls from phones; a schedule | Cached forecasts | Lambda, API Gateway HTTP API, DynamoDB (visibility), EventBridge Scheduler | Shreyas |
| S6 Road tiles | Build road tiles from OpenStreetMap; serve them | Overpass queries for the hackathon areas; the stop overrides file | tiles/v1/{gh5}.json | S3, CloudFront; the builder runs on a laptop | Muhir |
| S7 Metrics | Alert latency, lead time, events, errors | Metrics from the Hazard Service and other Lambdas | CloudWatch dashboard and alarms | CloudWatch | Shreyas |

**S1 Identity and messaging**

- Drivers get an unauthenticated Cognito identity on first launch; its ID is the MQTT client ID and the anonymous device ID.
- Responders sign in to the Cognito user pool (group responders or admins), get an authenticated identity, and iot-attach attaches the console IoT policy to that identity once.
- Five IoT rules: `kohra_evt_fast` and `kohra_evt_stream` on the write-only topic `kohra/v1/evt/+`; `kohra_evt_state`, `kohra_ack` and `kohra_revt` on Basic Ingest. Section 5 gives each rule’s input and output.
- The device ID is always taken from `clientid()`, never from the payload, so it cannot be spoofed.

**S2 Hazard Service**

- Kinesis stream `kohra-events`, partition key = the event’s home tile, so every event about one cluster arrives in order at one consumer.
- Batch size 100, batching window 0, parallelisation factor 1, bisect on error, 2 retries, failures to an SQS dead-letter queue. The queue receives only batch pointers (shard and sequence numbers), never records, and keeps them 1 day, the same as the stream’s 24-hour retention.
- Per batch and home tile: load the tile’s active clusters (one DynamoDB query), apply events in order with `core/cluster`, write changed items, publish the tile snapshot to `kohra/v1/state/{gh5}` with retain at most once per second per tile (the IoT limit for retained publishes to one topic), emit domain events and metrics (section 10.1).

**S4 Incident Service**

- EventBridge rules on the `kohra-bus` bus: CrashReported, CrashConfirmed, CrashCancelled, PileupForming, ClusterEnded.
- Opens, confirms, cancels and resolves incidents (PRD FR-SOS-06) and publishes every change to `kohra/v1/ops/incidents`.
- HTTP API for the console (section 6).

**S5 Visibility Service**

- Grid cell = latitude and longitude rounded to 0.1° (about 11 km). Phones round before calling, so CloudFront caches the response.
- Cache miss: one Open-Meteo request for the cell (15-minute and hourly visibility, next 12 hours), stored for 30 minutes.
- Every 15 minutes a scheduled refresh re-fetches only cells requested in the last hour, up to 50 cells per Open-Meteo request (the API accepts lists of coordinates).

**S6 Road tiles**

- Hackathon areas: Manipal and Udupi (field tests), the Delhi-Mumbai Expressway near Nuh and the Yamuna Expressway near Mathura (simulator and video), and one area in Muhir’s city (his field tests), each a bounding box in `data/areas.json` fetched with one Overpass query.
- `data/stop-overrides.json` adds signals that OpenStreetMap is missing on the test routes; each override is snapped to its nearest way and marked as an override in the tile.
- Output per tile is gzip- and Brotli-compressed JSON; CloudFront and the phone cache tiles for 7 days. Geofabrik extracts for all of India are P2.

## 5. Messaging contracts

Phones publish alertable events to one write-only topic and everything else to Basic Ingest rule topics, and subscribe to two topics per tile; every payload is versioned JSON under 1 KB, validated by the same zod schema on both ends.

**Topics**

| Topic | From → to | QoS | Retained | Payload |
| --- | --- | --- | --- | --- |
| `kohra/v1/evt/{gh5}` | Phone, simulator → rules | 1 | No | Event: HARD\_BRAKE, STOPPED, CRASH, RESUMED |
| `$aws/rules/kohra_evt_state` | Phone, simulator → rule | 1 | No | Event: QUEUE\_JOIN, QUEUE\_POS, HEARTBEAT, SOS\_OK, SOS\_HELP (PASS\_THROUGH in P1) |
| `$aws/rules/kohra_ack` | Phone, simulator → rule | 0 | No | Ack |
| `$aws/rules/kohra_revt` | Console (responders) → rule | 1 | No | ResponderEvent |
| `kohra/v1/hz/{gh5}` | Fast rule and responder rule → phones on that tile | 1 | No | Event or ResponderEvent plus `sts` (never a device ID) |
| `kohra/v1/state/{gh5}` | Hazard Service, Sweeper → phones, console | 1 | Yes | TileState of the clusters whose home tile is `gh5` |
| `kohra/v1/ops/clusters` | Hazard Service, Sweeper → console | 0 | No | ClusterChange |
| `kohra/v1/ops/incidents` | Incident Service → console | 1 | No | IncidentChange |
| `kohra/v1/sim/{runId}` | Simulator → console | 0 | No | SimFrame |
| `kohra/v1/simctl` | Console (admins) → simulator | 1 | No | SimCommand |

A phone subscribes to `hz` and `state` for its tile and 8 neighbours: 18 subscriptions, sent as 3 SUBSCRIBE requests (IoT Core allows 8 per request and 50 per connection). Retained state arrives right after subscribing, which is how a phone entering an area learns of hazards that started earlier.

**Rules**

| Rule | Input | Adds | Actions |
| --- | --- | --- | --- |
| `kohra_evt_fast` | `kohra/v1/evt/+` | `sts` (server time) | Republish to `kohra/v1/hz/${topic(4)}`; no device ID |
| `kohra_evt_stream` | `kohra/v1/evt/+` | `did` = `clientid()`, `sts` | Kinesis `kohra-events`, partition key `${home}` |
| `kohra_evt_state` | Basic Ingest | `did`, `sts` | Kinesis, partition key `${home}` |
| `kohra_ack` | Basic Ingest | `did`, `sts` | Kinesis, partition key `${home}` |
| `kohra_revt` | Basic Ingest, responders only | `sts` only (the same message is republished to phones, so it never carries a device ID) | Republish to `kohra/v1/hz/${gh5}`; Kinesis, partition key `${home}` |

In P1 the fast rule also skips quarantined devices: `WHERE isUndefined(get_dynamodb('kohra-quarantine', 'did', clientid(), '<role ARN>'))`.

**Event** (phone → cloud)

```json
{
  "v": 1,
  "hz": "01JFX7Q8M3K2W9V4T6R1Y5Z0AB",
  "seq": 1,
  "ref": null,
  "home": "ttnfv",
  "type": "STOPPED",
  "t": 1766030400123,
  "gh5": "ttnfv",
  "pos": { "lat": 28.07121, "lon": 77.03452, "acc": 6.5 },
  "spd": 0.4,
  "spdBefore": 22.1,
  "hdg": 184.0,
  "road": { "way": 123456789, "dir": 1, "cls": "motorway", "layer": 0, "s": 1534.2, "name": "Delhi-Mumbai Expressway" },
  "prof": "HEAVY",
  "decel": 4.2,
  "flags": { "noMotion": false, "noMount": false, "gradual": false, "fog": true, "sim": false, "test": false },
  "app": "1.1.0"
}
```

- `hz` is the hazard ID: a ULID that a phone creates when its vehicle starts a hazard (HARD\_BRAKE, STOPPED or CRASH), never derived from the device. A phone has at most one own hazard at a time: a STOPPED within 90 s of its HARD\_BRAKE reuses the `hz` with a higher `seq`, a CRASH report upgrades it, HEARTBEAT, RESUMED, SOS\_OK and SOS\_HELP carry it, and after RESUMED or expiry the next hazard gets a new `hz`. Queue events and acks carry no `hz` of their own.
- `seq` counts a beacon’s events within one hazard, from 0. The cloud ignores a beacon event whose `seq` is not higher than the one it holds, so resends and retries change nothing.
- `ref` names what a queue event or ack refers to: a cluster ID (`C-` plus the `hz` that opened it) when the phone knows the cluster from tile state, otherwise the `hz` of the fast-path hazard it reacted to. A beacon event sets `ref` to a cluster it knows whose head or tail lies within 150 m of its position along the road (measured on its look-ahead path, so it crosses way splits and junctions), or null.
- `home` is the home tile: the tile of the cluster that `ref` names (for a hazard ID, the tile that hazard was published on), or the phone’s current tile when `ref` is null. Kinesis partitions by it (ADR-06).
- `t` is device time corrected by the server offset (8.8); speeds are in m/s; `hdg` is the last heading while moving; `road.s` is metres along the matched way in the direction of travel; `road.dir` is +1 or -1 against the way’s drawing order; `decel` is the peak filtered deceleration in the previous 10 s in m/s².
- HEARTBEAT carries the stop point in `pos`, not the phone’s current position.
- The stream rules add `did` from `clientid()` and `sts`; the fast rule and the responder rule add only `sts`, so followers never see a device ID.

**Required fields by event type.** Every event has every field in the example; the table says which may be null. The zod schema is a union on `type` that enforces it.

| Type | Sent on | `hz`, `seq` | `ref` | `road` | Notes |
| --- | --- | --- | --- | --- | --- |
| HARD\_BRAKE | `evt` topic | Required | Cluster ID or null | Required | `decel` required |
| STOPPED | `evt` topic | Required | Cluster ID or null | Required | `spdBefore` at least 25 km/h (15 with `flags.test`) |
| CRASH | `evt` topic | Required | Cluster ID or null | Current match, else the last match within 30 s, else null | `flags.manual` is true for the Report crash button (automatic detection, P1, sends false). With no road, followers use the heading test in 9.3 and the Incident Service still opens an incident |
| RESUMED | `evt` topic | Required | Cluster ID or null | May be null |  |
| HEARTBEAT | State rule | Required | Cluster ID or null | The stop’s road | `pos` is the stop point |
| SOS\_OK, SOS\_HELP | State rule | Required: the crash hazard, next `seq` | Cluster ID or null | May be null |  |
| QUEUE\_JOIN, QUEUE\_POS | State rule | Null | Required: cluster ID or `hz` | Required |  |

**Ack** (phone → cloud): `{ v, ref, home, et, rx, play, src, dist, spd, vis, lvl, gh5 }`: what was alerted, the triggering event time (`t` of the fast-path event, or the cluster’s `updated` time for alerts from tile state or the cache), receive time, audio start time, source (`fast`, `state` or `cache`), distance and speed at alert, visibility in use and level. Alert latency = `play - et`, sampled only from `src = fast` acks whose audio started within 1 s of receipt (17.1).

**TileState** (retained, about 400 bytes per cluster)

```json
{
  "v": 1, "gh5": "ttnfv", "seq": 4182, "ts": 1766030401950,
  "clusters": [{
    "id": "C-01JFX7Q8M3K2W9V4T6R1Y5Z0AB",
    "lvl": "RED", "kind": "STOPPED", "state": "ACTIVE",
    "road": { "way": 123456789, "dir": 1, "layer": 0, "cls": "motorway" },
    "head": { "lat": 28.07121, "lon": 77.03452, "way": 123456789, "dir": 1, "layer": 0, "s": 1534.2 },
    "tail": { "lat": 28.07433, "lon": 77.03401, "way": 123456789, "dir": 1, "layer": 0, "s": 1189.0 },
    "qlen": 345, "members": 6, "warned": 23,
    "hzs": ["01JFX7Q8M3K2W9V4T6R1Y5Z0AB", "01JFX7R2B6N1D8F3H5K7M9P0QS"],
    "since": 1766030380001, "updated": 1766030401900, "expires": 1766031001900
  }],
  "cleared": ["C-01JFX6NQ4V8W2E5R7T9Y1U3I0O"]
}
```

- `seq` increases with every publish for the tile, so phones ignore older snapshots; `cleared` lists clusters cleared or expired in the last 60 s, so phones that alerted can say “road clear”.
- `lvl` comes from the severity function (10.3); `kind` picks the voice line: CRASH, TEAM, STOPPED, HARD\_BRAKE or SLOW.
- `hzs` lists the hazard IDs of the cluster’s beacons, so a phone can merge a fast-path hazard into its cluster (9.3).

**Other payloads**

- ResponderEvent: `{ v, id, type: TEAM_ON | TEAM_OFF, t, gh5, home, pos, road, note, until }`; `id` is a ULID, `home` equals `gh5`.
- IncidentChange: `{ v, id, kind: CRASH | PILEUP, status: UNCONFIRMED | CONFIRMED | CANCELLED | RESOLVED, pos, roadName, dir, clusterId, members, qlen, sos: NONE | PROMPTED | HELP | OK, updated }` (ACKNOWLEDGED is added in P1).
- ClusterChange: one cluster object as in TileState, plus `gh5`.
- SimFrame: `{ run, kohra, t, vehicles: [{ i, lat, lon, spd, equipped, status: DRIVING | ALERTED | STOPPED | CRASHED }] }`; `kohra` is false for the without-KOHRA twin run.
- SimCommand: `{ cmd: start | stop | reset, scenario, adoption, seed }`.

**Versioning.** Every payload has `v`; every topic has `v1`. A breaking change ships as v2 topics running alongside v1 until all clients move.

## 6. REST APIs

Phones need only three read-only HTTP endpoints (tiles, visibility, time); everything else is the console’s API behind the Cognito user pool. Every path below is served through the one CloudFront distribution (section 15.1), so nothing needs CORS; the APIs are API Gateway HTTP APIs in ap-south-1 that return JSON, and RFC 7807 problem documents on error.

| Method and path | Caller | Auth | Purpose | Response (summary) |
| --- | --- | --- | --- | --- |
| `GET /tiles/v1/{gh5}.json` | Phone, simulator, console | None (static, CloudFront) | Road tile | Tile (section 7); `Cache-Control: max-age=604800`; 404 when no tile exists |
| `GET /api/v1/visibility?lat=&lon=` | Phone | None, throttled | Visibility now and for the next 12 h for the 0.1° cell | `{ cell, now: { vis, level, at }, outlook: [{ t, vis, level }], worst3h: { level, from, to }, source }`; cached 15 min |
| `GET /api/v1/time` | Phone | None | Clock offset | `{ now }` (ms) |
| `POST /api/v1/iot/attach` | Console | Cognito JWT | Attach the console IoT policy to the caller’s identity (idempotent) | 204 |
| `GET /api/v1/clusters?bbox=` | Console | JWT (responders) | Active clusters for the first paint; live updates follow on MQTT | `{ clusters: [...] }` |
| `GET /api/v1/incidents?status=&bbox=` | Console | JWT | Incident list | `{ incidents: [...], next }` |
| `GET /api/v1/incidents/{id}` | Console | JWT | Incident with its timeline | Incident plus `timeline[]` |
| `GET /api/v1/metrics?window=15m` | Console | JWT | Metrics panel | `{ latencyP50, latencyP95, acks, clusters, incidents }` from CloudWatch |
| `POST /api/v1/incidents/{id}/ack`, `/notes`, `/resolve` (P1) | Console | JWT | Incident actions | Updated incident |
| `POST /api/v1/privacy/delete` (P1) | Phone | IAM (the phone’s Cognito credentials) | Delete the events of this identity | 202 |

- `worst3h` feeds the P1 fog outlook banner; the P0 app reads only `now`.
- Responder accounts are created with `tools/create-responder` (Cognito AdminCreateUser plus the group), not through an API.
- Emergency-team markers travel over MQTT (`kohra_revt`, section 5), not REST.
- Simulator control in the dev and demo stages uses MQTT: admins publish SimCommand to `kohra/v1/simctl`, which only the admin IoT policy may publish to; the simulator reports runs on `kohra/v1/sim/{runId}`.

**Limits.** Stage throttling: visibility 100 requests per second (burst 200), console routes 20 per second per user. Visibility responses are cached by CloudFront on the rounded coordinates, so most phone calls never reach Lambda.

**Errors.** `400` invalid input (zod message in `detail`), `401` no or expired token, `403` wrong group, `404` unknown ID, `409` invalid state change, `429` throttled, `5xx` retried by clients with backoff.

## 7. Data model

Four small DynamoDB tables (all on-demand, all with TTL), two S3 buckets and one tile format; nothing stores a driver’s movements.

**DynamoDB tables**

| Table | Keys | Main attributes | Indexes | TTL | Writer |
| --- | --- | --- | --- | --- | --- |
| `kohra-hazards` | PK `TILE#{home}`, SK `CL#{clusterId}` or `META` | Cluster: `lvl`, `kind`, `state`, `road`, `head`, `tail`, `qlen`, `members` (map by device: role BEACON, QUEUE or TEAM, `hz`, `seq`, `kind`, `gradual`, `s`, `lat`, `lon`, `spd`, `last`, `expires`), `hzs`, `warnedBy` (set of hashed device IDs), `fog`, `since`, `updated`, `expires`, `ver`. META: `seq`, `lastPublishedAt` | GSI `byExpiry`: PK `EXP#{yyyyMMddHHmm}`, SK `{home}#{clusterId}` | `expires` + 24 h | Hazard Service, Sweeper |
| `kohra-devices` | PK `DEV#{did}` | `recentHz` (hazard IDs started in the last 10 minutes, with times) | None | 24 h after the last write | Hazard Service |
| `kohra-incidents` | PK `INC#{id}`: `I-{hz}` for a crash, `P-{clusterId}` for a pileup, so a repeated domain event cannot open a second incident | `status`, `kind`, `pos`, `roadName`, `dir`, `clusterId`, `home`, `members`, `qlen`, `sos`, `timeline[]`, `created`, `updated` | GSI `byStatus`: PK `STATUS#{status}`, SK `updated` | 90 days | Incident Service |
| `kohra-visibility` | PK `CELL#{lat1}_{lon1}` | `now`, `outlook[]`, `fetchedAt`, `lastRequested` | None | 30 minutes after fetch | Visibility Service |

Notes:

- Cluster members are embedded (about 120 bytes each); a cluster of 200 members stays far below the 400 KB item limit.
- `ver` gives optimistic concurrency: writes use `ConditionExpression ver = :old`, so the Hazard Service and the Sweeper never overwrite each other; a failed write is re-read and re-applied.
- There is no event-ID table: every effect is an idempotent upsert (10.2, ADR-17).
- P1 adds `kohra-quarantine` (PK `did`, TTL 24 h), read by the fast rule.

**S3**

| Bucket | Layout | Contents |
| --- | --- | --- |
| `kohra-tiles-{stage}` | `tiles/v1/{gh5}.json`, `tiles/v1/index.json` | Road tiles (Brotli and gzip encodings) and a manifest with the build time and the OpenStreetMap data time |
| `kohra-web-{stage}` | `/`, `/console/` | The driver app and the console builds |

**Road tile format** (`tiles/v1/{gh5}.json`)

```json
{
  "v": 1, "gh5": "tdr1v", "built": "2026-12-18T06:00:00Z", "osm": "2026-12-15T00:00:00Z",
  "ways": [
    { "id": 123456789, "c": 0, "lnk": 0, "o": 1, "l": 0, "b": 0, "t": 0,
      "ms": 100, "n": "Delhi-Mumbai Expressway",
      "g": "<encoded polyline, precision 6>",
      "nx": [123456790, 123456795], "pv": [123456780] }
  ],
  "stops": [
    { "k": "toll", "lat": 28.01, "lon": 77.02, "w": 123456789, "src": "osm" },
    { "k": "sig", "lat": 13.35, "lon": 74.79, "w": 223344, "src": "override" }
  ]
}
```

- `c` road class: 0 motorway, 1 trunk, 2 primary, 3 secondary, 4 tertiary, 5 unclassified, 6 residential, 7 service, 8 living street, 9 track; `lnk` marks slip roads.
- `o` direction: 0 two-way, 1 one-way along the drawing order, -1 against it. `l` layer, `b` bridge, `t` tunnel, `ms` speed limit in km/h when mapped, `n` name.
- Ways are split at every junction during the build, so `nx` (ways that continue from the end) and `pv` (ways that lead into the start) form the road graph used for matching and look-ahead paths.
- `stops.k`: `sig` signal, `stop` stop sign, `give` give way, `junc` junction of 3 or more ways, `rnd` roundabout, `toll` toll booth, `xing` level crossing, `bus` bus stop, `fuel` fuel station, `park` parking. `w` is the nearest way; `src` is `osm` or `override`.
- A way that crosses a tile edge is included in every tile it touches (same ID), so matching never breaks at an edge.
- Size: at most 512 KB compressed (FR-CTX-01). Dense cells simplify geometry first. If a cell is still over that budget, junction markers on residential, service, living street and track roads are omitted; FR-CTX-04 already treats a stop on those roads as expected.

**On the phone**

| Store | Keys | Notes |
| --- | --- | --- |
| Cache Storage (service worker) | app shell, `audio/*`, `tiles/v1/{gh5}.json` | Tiles: least recently used, 200 tiles maximum, 7-day freshness; app and audio cached at install |
| IndexedDB (idb-keyval) | `consent`, `language`, `profile`, `visibilitySetting`, `contacts`, `outbox`, `hazardCache`, `serverOffset`, `identityId`, `driveSession`, `traces` | Outbox holds at most 200 events; contacts and traces never leave the phone; `driveSession` lets a reload offer one-tap Resume |

## 8. Algorithms 1: sensors, estimation, detection

Detection works in two layers (ADR-16): an estimation layer turns noisy sensors into a filtered speed and acceleration (8.2), and fixed rules turn those estimates into events (8.3 to 8.6). Every threshold sits in the configuration table (section 22). Code lives in `@kohra/core/estimate` and `@kohra/core/detect`; detectors never read raw sensors or raw GPS speed.

**8.1 Inputs**

- GPS: `navigator.geolocation.watchPosition` with `enableHighAccuracy: true`, `maximumAge: 0`, `timeout: 10000`; iPhone Safari delivers about one fix per second while moving. Each fix gives latitude, longitude, accuracy and, when moving, speed and heading, either of which can be null. When speed or heading is missing, it is derived from consecutive fixes. The adapter keeps a Unix-epoch timestamp when the browser gives one, otherwise it stamps the fix with the phone receipt time. A watch timeout restarts the watch; it is not a permission denial.
- Motion: the `devicemotion` event (about 60 Hz on iPhone, once `DeviceMotionEvent.requestPermission()` was granted from the Start tap): acceleration including gravity (m/s²) and rotation rate (degrees per second). Resampled to a fixed 50 Hz buffer of 10 s. Axis signs differ between browsers, so nothing assumes them: the mount calibration learns the down and forward directions from the data.
- Clock: all times are device time plus the server offset (8.8).

**8.2 Estimation**

- **Stillness test.** Over a sliding 1 s window, the phone is still when the standard deviation of the acceleration magnitude is below `still.accStdMs2` and the mean rotation rate is below `still.gyroDegS`. It uses magnitudes only, so it works however the phone is held. It is a simplified form of the zero-velocity detectors used in inertial navigation. Its thresholds are defaults, checked at field test 1 in a stopped car with the engine running. It only feeds the speed filter; it never declares a stop on its own.
- **Down axis `uz`.** The mean acceleration including gravity during the mount check, refreshed whenever the phone is still for 2 s.
- **Forward axis `ux` (least squares).** While moving, pair each 1 s mean horizontal acceleration `ah,i` (acceleration minus its projection on `uz`) with the GPS longitudinal acceleration `gi = dv/dt`. The best fit is `ux = Σ ah,i gi / Σ gi²`, normalised. The mount counts as calibrated once the fit explains at least 60% of the variance over at least 10 samples with `|gi| > 0.5 m/s²`. If the down direction moves by more than 20° for 2 s (the phone was moved), calibration resets.
- **Speed filter, calibrated mount.** A Kalman filter with state `[v, b]`: speed along the road and accelerometer bias. Predict at 50 Hz with the longitudinal acceleration `along = ah · ux`: `v ← v + (along − b) Δt`, with process noise `kf.accelSigma` and a slow random walk on `b`. Update at each GPS fix with the reported speed (noise `kf.gpsSpeedSigma`) or, when the browser reports none, the derived speed (noise `kf.derivedSpeedSigma`). An update whose normalised innovation squared exceeds `kf.gateNis` (9, a 3-sigma gate) is rejected as a GPS jump. Outputs `vEst` and `aEst = along − b`.
- **Speed filter, no calibrated mount or no motion data.** The same filter with state `[v, a]` and a constant-acceleration model (process noise `kf.accelSigmaNoMount`), updated by GPS speed only; `aEst` is the filtered `a`.
- **Zero-velocity update.** In both modes, while the stillness test holds and GPS speed is below `still.maxGpsSpeedMs`, the filter is updated with `v = 0` (noise `kf.zuptSigma`), so GPS drift cannot fake motion. Without motion data there is no stillness test and no zero-velocity update.

**8.3 Hard brake**

```
on each motion sample (calibrated mount):
  if aEst <= -brake.decel for >= brake.holdS and vEst >= brake.minSpeedKmh and no candidate:
    candidate = { t0, v0 = vEst }
on each filter update after a GPS fix:
  if candidate and now - t0 <= brake.windowS and v0 - vEst >= brake.speedDropKmh:
    emit (queueAhead ? QUEUE_JOIN : HARD_BRAKE) { decel = peak(-aEst) }
    cooldown brake.cooldownS; clear candidate
  if candidate and now - t0 > brake.windowS: clear candidate
without a calibrated mount or motion data (on each GPS update):
  if max vEst over the last brake.windowS >= brake.noMountMinKmh
     and that max - vEst >= brake.noMountDropKmh:
    emit as above
```

3.5 m/s² (0.36 g) lies inside the range driving research uses for hard braking. Because it is applied to the filtered estimate and needs a confirmed speed drop, a single spike from a pothole or speed breaker cannot trigger it.

**8.4 Unexpected stop, heartbeat, resume, queue**

```
stop state machine on vEst (separate on and off thresholds, so noise cannot flicker it):
  MOVING   -> STOPPING  when vEst < stop.enterKmh (8)
  STOPPING -> STILL     when vEst < stop.stillKmh (3) for stop.stillHoldS (1 s)
  STOPPING -> MOVING    when vEst > stop.exitKmh (10)
  STILL    -> MOVING    when vEst > stop.exitKmh for stop.exitHoldS (3 s)
on entering STILL:
  vBefore = max vEst over the last stop.priorWindowS (60 s)
  peak    = peak filtered deceleration over the last stop.peakWindowS (10 s)
  if vBefore < stop.priorSpeedKmh (25):   nothing (crawl)
  ctx = stopContext(position, match)             # 8.5
  if ctx.expected:                        nothing
  if roadClass not in {motorway, trunk, primary, secondary, tertiary, unclassified}: nothing
  if queueAhead:                          emit QUEUE_JOIN { ref, home }; become a queue member
  else wait dwell(roadClass, peak); if still STILL:
                                          emit STOPPED { hz, seq, decel = peak,
                                                         gradual = peak < stop.gradualDecel (2) }
                                          become a beacon; say the beacon line
dwell:
  0 s   emergency stop: peak >= stop.emergencyDecel (4.5 m/s2), any eligible class
  3 s   motorway or trunk
  6 s   primary or secondary
  10 s  tertiary or unclassified
while a beacon:
  every beacon.heartbeatS (20 s) emit HEARTBEAT { hz, seq, pos = stop point }
  if vEst > resume.speedKmh (20) for resume.holdS (15 s): emit RESUMED { hz, seq }; the hz is retired
while a queue member (vEst < queue.speedKmh behind a known cluster):
  emit QUEUE_POS { ref, home } after moving queue.posMoveM (25 m) or queue.posMaxS (30 s)
  after vEst > queue.exitKmh (30) for queue.exitHoldS (15 s): emit a last QUEUE_POS with its speed; leave
```

- `queueAhead` is true when the phone knows (from tile state, the fast path or its cache) a hazard or cluster of level Amber or higher on its look-ahead path within `queue.aheadM` (300 m) ahead, or played an alert in the last `queue.alertWindowS` (60 s) for a target still within 1.5 times its warning distance. `ref` and `home` then name that cluster or hazard. A phone stopping behind a known queue therefore joins it and never starts a second hazard (PRD FR-TRU-04).
- A STOPPED or HARD\_BRAKE sets `ref` to a known cluster within `rel.placeMergeM` (150 m) on the same way and direction, ahead or behind, so it merges under that cluster’s home tile; otherwise `ref` is null and `home` is the phone’s tile.
- On an expressway the STOPPED leaves the phone 4 s after the speed falls below 3 km/h (1 s to become still plus a 3 s wait), or 1 s after an emergency stop.

**8.5 Stop context (is this stop expected?)**

A stop is expected if any of these holds, measured along the matched road in the direction of travel:

| Feature | Window |
| --- | --- |
| Signal, stop sign, give-way sign | 80 m ahead, or 15 m behind (stopped past the line) |
| Junction (3 or more ways), roundabout | 40 m |
| Toll booth | 400 m ahead |
| Level crossing | 200 m ahead |
| Bus stop | 30 m |
| Fuel station, parking | 50 m |
| Matched road class residential, service, living street or track | Always |
| No road within 30 m (parked off-road) | Always |

**Test areas.** Inside a box listed in `data/test-areas.json` (dev and demo stages only), the phone treats every road as secondary for detection, stop context and relevance, uses `test.brakeMinSpeedKmh` (20) and `test.stopPriorSpeedKmh` (15), shows TEST AREA and sets `flags.test` on every event. The Hazard Service accepts `flags.test` events only on stages with test areas.

**8.6 Crash**

- Report crash (P0): the button shows while `vEst` is below 10 km/h. A tap and a confirm emit CRASH `{ hz, seq, manual: true }` (the existing beacon’s `hz` with a higher `seq`, or a new one), start the post-crash flow (PRD FR-SOS-02) and keep the phone a beacon.
- Automatic detection (P1):

```
on motion sample:
  if |acceleration| >= crash.g (4 g): impact = { t, peak }
  if the 500 ms before impact contain free fall (|acceleration incl. gravity| < crash.freeFallG for >= crash.freeFallS):
    drop impact                                   # the phone was dropped
within crash.windowS (5 s) after impact:
  if vBefore >= crash.priorSpeedKmh (25) and vEst < 5 km/h:
    emit CRASH { g = peak }; start the post-crash flow; continue as a beacon
```

**8.7 Pass-through (P1)**

When the along-path distance from a follower to a known cluster’s head changes sign (the follower passed it) while moving above `pass.minSpeedKmh` (30 km/h), emit PASS\_THROUGH `{ ref, home }`.

**8.8 Clock offset**

At connect, call `GET /api/v1/time` 5 times; offset = median of `serverNow - (sendTime + roundTrip / 2)`. Refresh every 10 minutes and nudge with each `TileState.ts` when the difference exceeds 500 ms. All event times use the corrected clock.

**8.9 Why fixed rules**

Every threshold above is a default taken from published practice or from physics, stated in the configuration table and checked against recorded drives with `tools/replay-report`, which runs traces through the detector and lists every event it would have sent. No probability or confidence is computed or claimed. Learned detectors are P2: they would be trained on outcomes the system already observes (a stop that other phones queue behind was real; one cleared by two pass-throughs was not), run in shadow mode beside the rule, and replace it only after beating it on held-out drives (ADR-19).

## 9. Algorithms 2: map matching, look-ahead path, alert decision

Every GPS fix is matched to a road and direction, the phone projects its likely path 3 km ahead, and each known hazard is tested against that path; this is what makes KOHRA correct on any mapped road without corridor-specific rules. Code lives in `@kohra/core/match` and `@kohra/core/relevance`.

**9.1 Map matching (each fix, a few milliseconds)**

P0 uses a greedy matcher with hysteresis (ADR-18):

- Candidates: segments within max(`match.radiusM`, 2 × accuracy) of the fix from the R-tree (rbush), at most `match.maxCandidates` (8), each in each allowed direction (one-way roads allow only their legal direction).
- Cost of a candidate = distance term + heading term + link term. Distance term: (d / σ)² / 2 with d the distance from the fix to the segment and σ = max(accuracy, 5 m). Heading term, above 2 m/s only: (Δheading / `match.headingSigmaDeg`)² / 2. Link term from the previous match: 0 for the same way or a way directly linked by `nx` or `pv` in the travel direction, `match.costHop` (2.0) for a way two links away, `match.costUnlinked` (8.0) otherwise. A candidate on a different layer is allowed only when the two ways are linked.
- The lowest cost wins, but the held match changes only when another candidate is cheaper by at least `match.switchMargin` (1.0) for `match.switchFixes` (2) consecutive fixes, which stops flicker between parallel roads.
- Output: `{ way, dir, s (metres along the way in the travel direction), lateral, cls, layer, name }`. On a two-way road the direction comes from the heading while moving and is held while stopped. With no candidate the phone is unmatched; outside every tile it plays the road-map Fault line once.

P1 replaces it, behind the same interface, with the hidden Markov model matcher of Newson and Krumm (2009), the method behind the open-source matchers in OSRM and Valhalla: candidates as hidden states; a Gaussian emission probability in the distance (σ = max(accuracy, 5 m)) times a heading term; a transition probability exponential in |route distance − straight-line distance| (β = 5 m), with route distance from a bounded Dijkstra on the tile graph; the forward algorithm online, a switch only when a new state is 3 times as likely for 2 fixes, and a fixed-lag Viterbi pass over the last 5 fixes for the road an event reports.

**9.2 Look-ahead path**

This is the “most probable path” of in-car electronic horizons: deterministic rules on the road graph, kept because they are explainable, cheap and easy to test.

1. Walk forward from `s` to the end of the matched way.
2. At the end node choose one continuation from `nx` (or `pv` when travelling against the drawing order): the same road name first, then the same or a higher class, then the smallest turn angle under 60°; slip roads only when already on one.
3. Repeat until 3 km or a dead end. The result is a polyline with cumulative distance and the list of (way, dir) pairs on it.
4. Recompute when the match moves to a way not on the path, or when less than 1.5 km of path remains.

**9.3 Relevance and alert decision (each fix, and on every incoming hazard)**

```
places = clusters from tile state and the cache, with their levels (10.3)
for each fast-path hazard h not yet in a cluster:
  if some cluster lists h.hz in hzs, or its head or tail lies within rel.placeMergeM (150 m) of h
     along the look-ahead path (same way, dir and layer when either is off the path):
    merge h into it (the cluster's level is recomputed with h as a member)
  else: h becomes its own place, level = levelOf(h)
for each place p (skip if expired: now > p.expires):
  target = p.tail if known else p.head (or h.pos for a lone hazard)
  q = project(target, lookAheadPath)               # nearest point on the path
  relevant =
       q.lateral <= rel.lateralM (30 m)
   and (target.way, target.dir) is on the path at q   # same road, same direction
       or (target.way unknown and |p.hdg - path heading at q| < 45 deg)
   and target.layer == path layer at q
   and q.along > 0                                    # ahead of me
   and mySpeed >= rel.minFollowerKmh (15)
   and (p.road.cls not low-speed or p.lvl == RED_PLUS)
  if not relevant: continue
  T     = lead[profile][p.lvl]                        # e.g. Car RED 25 s
  Dwarn = min(rel.maxDistM, max(minDist[p.lvl], mySpeed * T))
  if q.along <= Dwarn: candidates.add(p, d = q.along)
alert = highest level, then nearest, among candidates
```

The level of a place comes from the same `levelOf` function the Hazard Service uses (10.3), so a hazard keeps its level whether it arrived by the fast path, the state path or the cache.

**9.4 Alert scheduler**

- Per alerted place it keeps `firstAt`, `lastBucket`, `lastVoiceAt`.
- Distance bucket = the largest of 1,000, 500, 300, 200 and 100 m that is at most `d`. A voice line plays when the bucket drops below `lastBucket` and at least 5 s have passed since `lastVoiceAt`; the first line plays at once.
- The voice line follows `kind`: STOPPED `red_stop_{d}`, CRASH `red_crash_{d}`, TEAM `red_responder`, HARD\_BRAKE `amber_brake`, SLOW `amber_slow`; a held hazard older than 5 minutes uses `amber_old`.
- Beep interval falls linearly from 1,000 ms at 500 m to 250 ms at 100 m and below; Amber beeps start at 200 m.
- While GPS is degraded (up to 10 s, PRD FR-RES-01) the no-distance line is used.
- Tail jump: if `d` shrinks by 100 m or more between updates, re-announce after at least 2 s.
- Dismiss when `q.along < -20 m`, the place appears in `cleared`, the RESUMED of a lone fast-path hazard arrives, or it expires; play `clear` only if an alert was spoken.
- After audio starts, publish the Ack.

**9.5 Safe speed and advice (each fix)**

`vsafe` from the PRD formula (section 13) with the profile’s reaction time and braking, rounded down to 5 km/h and capped at the way’s speed limit when mapped. In Fog Mode, advice plays when speed exceeds `vsafe + 10 km/h` for 10 s, at most every 180 s, never while an alert is active.

## 10. Algorithms 3: clusters, levels, lifecycle, validation

The Hazard Service turns a stream of individual events into a few clusters per road, each with a head, a tail, a level and an expiry. Kinesis delivers all events of one home tile in order to one consumer, so the logic is a simple fold over events; `ver` conditions protect the rare overlap with the Sweeper. Code lives in `@kohra/core/cluster` and `@kohra/core/severity` (pure) and `services/hazard` (I/O).

**10.1 Batch handler**

```
handler(kinesisBatch):
  for each home tile in the batch (records kept in arrival order):
    events   = decode, validate (10.5); invalid -> metric InvalidEvent, drop
    events   = drop exact repeats of (did, hz, seq, type, t) inside this batch
    clusters = query kohra-hazards PK = TILE#home, state ACTIVE
    devices  = batch get kohra-devices for every did that starts a new hazard
    for e in events ordered by sts:
      if e starts a new hazard and not withinRate(devices[e.did]): metric RateLimited; continue
      apply(e, clusters)                                  # 10.2, idempotent
    for each changed cluster: recompute head, tail, qlen, lvl, kind, expires (10.3)
    write changed clusters (condition ver = old) and devices
    publish TileState retained to kohra/v1/state/home (wait so that >= 1 s since the last publish)
    publish ClusterChange to kohra/v1/ops/clusters for each change
    put domain events on kohra-bus (10.6)
    emit metrics: EventsIn by type, AlertLatencyMs and LeadTimeS from acks
```

**10.2 Applying an event**

| Event | Effect |
| --- | --- |
| HARD\_BRAKE, STOPPED, CRASH | Find the cluster: the one named by `ref` if it exists; else the one on the same way, direction and layer whose head or tail lies within 150 m of the event’s `s`; else open a new cluster with ID `C-{hz}`. Upsert the device as a BEACON member keyed by device, with `hz`, `seq`, `kind`, `gradual`, position and `last`; ignore the event if its `seq` is not higher than the stored one. |
| TEAM\_ON | As a beacon, with kind TEAM, keyed by the marker `id`, expiring at `until`. |
| QUEUE\_JOIN, QUEUE\_POS | Resolve `ref`: a cluster ID, or the cluster whose `hzs` contain that hazard ID; else the nearest cluster ahead on the same way and direction within 1.5 km; else drop (metric). Upsert the device as a QUEUE member keyed by device, keeping the newest `t`. A QUEUE\_POS at 15 km/h or more removes the member. |
| HEARTBEAT | Refresh the beacon’s `last`, if its `seq` is higher. |
| RESUMED, TEAM\_OFF | Remove the beacon or marker. |
| SOS\_OK, SOS\_HELP | Mark the crash beacon’s SOS state; emit CrashCancelled or CrashConfirmed. |
| ACK | Add the hashed device ID to the referenced cluster’s `warnedBy` set (count only, capped at 10,000). |

**Idempotency.** Every effect above is an upsert keyed by device and hazard, a set insert or a removal, so applying an event twice leaves the cluster unchanged (a property test in section 21). This is why events need no ID of their own (ADR-17).

**10.3 Head, tail, level, expiry**

- Positions along the road use `s` in the direction of travel, so a larger `s` is further ahead.
- Head = the live beacon with the largest `s` on the cluster’s way (the way of the beacon that opened it); beacons on other ways, which join only through `ref`, become the head only when no beacon on the cluster’s way is live, and then the one nearest the previous head is chosen; with no live beacon, the queue member nearest the previous head. Tail = the member farthest behind the head whose speed is below 15 km/h and whose `last` is within 60 s: members on the head’s way compare by `s` (one with a larger `s` than the head is never the tail), members on other ways (a queue running back past a junction or a way split) by straight-line distance from the head; with none, the tail equals the head. Head and tail each carry their own `way`, `dir`, `layer` and `s`, so phones test each on its own road (9.3). `qlen` = distance from head to tail along the road when both are on one way, otherwise the straight-line distance.
- Level, from `@kohra/core/severity`, used unchanged on the phone (9.3):

```
levelOf(beacon):
  HARD_BRAKE           -> AMBER
  STOPPED              -> AMBER if gradual else RED
  CRASH, TEAM          -> RED_PLUS
levelOf(cluster):
  live = beacons whose own expiry has not passed
  if live is empty:
    return AMBER with kind SLOW if some queue member is below 15 km/h, else none (the cluster clears)
  lvl = max(levelOf(b) for b in live)
  devices = distinct devices among live beacons and queue members
  if lvl == AMBER and some live STOPPED is gradual and devices >= 2: lvl = RED
  kind = kind of the highest-level live beacon (CRASH before TEAM before STOPPED before HARD_BRAKE)
  return lvl, kind
```

- Member expiry: a HARD\_BRAKE beacon 90 s after its last event; a STOPPED beacon 600 s after its last heartbeat; a CRASH beacon 1,800 s after its last event; a TEAM marker at `until`; a queue member 60 s after its last update. Cluster `expires` = the latest member expiry. `expires` is indexed (GSI `byExpiry`) for the Sweeper.
- Fog flag: a cluster is in fog if any member event carried `flags.fog`; it drives PileupForming.

**10.4 Lifecycle**

| State | Entered when | Left when |
| --- | --- | --- |
| Active | The first beacon event | No live beacon and no queue member below 15 km/h heard within 60 s (to Cleared); `expires` passes (to Expired) |
| Cleared | As above, or (P1) two PASS\_THROUGH events from different devices within 60 s with no newer heartbeat or queue update | Terminal; listed in `cleared` for 60 s |
| Expired | The Hazard Service or the Sweeper finds `expires < now` | Terminal; listed in `cleared` for 60 s |

**10.5 Validation and rate limit**

- Schema: zod, the same schema the phone used.
- Time: if `sts - t` exceeds 60 s the event is late and is kept only while it still matters: HARD\_BRAKE, QUEUE\_JOIN and QUEUE\_POS up to `late.brakeMaxS` (60 s) old; STOPPED, CRASH, HEARTBEAT and RESUMED up to `late.stopMaxS` (600 s) old. Events from the future (more than 60 s) are dropped.
- STOPPED: `spdBefore` at least 25 km/h (15 km/h when `flags.test`), and a matched `road` present.
- `flags.test` is accepted only on stages with test areas; `flags.sim` only on stages with simulation (dev and demo).
- Rate limit: `recentHz` in `kohra-devices` keeps the hazard IDs a device started in the last 600 s; a 7th new hazard in that window is dropped (metric RateLimited). Heartbeats, queue events and acks are not limited.
- The fast path relays events before any of these checks. P1 closes the gap: two pass-throughs that clear a STOPPED count as a refutation, and a device refuted 3 times in 24 hours is written to `kohra-quarantine` for 24 hours, which the fast rule checks and the Hazard Service enforces.

**10.6 Domain events on the `kohra-bus` EventBridge bus**

| Event | Emitted when | Consumer |
| --- | --- | --- |
| ClusterOpened, ClusterEnded | A cluster is created; it clears or expires | Incident Service (resolves linked incidents) |
| CrashReported | A CRASH beacon joins a cluster | Incident Service opens an UNCONFIRMED crash incident |
| CrashConfirmed | SOS\_HELP (Get help or countdown expiry), or a second device joins a cluster holding a crash | Incident Service |
| CrashCancelled | SOS\_OK | Incident Service |
| PileupForming | A fog cluster reaches 3 or more devices or a queue of 300 m or more (once per cluster) | Incident Service opens a CONFIRMED pileup incident |

**Payloads.** Every domain event is put with source `kohra.hazard`, detail-type equal to the event name, and a detail of `{ v: 1, clusterId, home, at }` plus:

- ClusterOpened: `kind`, `lvl`, `pos` (the head), `road` (`way`, `dir`, `layer`, `cls`, `name`), `fog`
- ClusterEnded: `reason` (CLEARED or EXPIRED)
- CrashReported: `hz`, `pos`, `roadName`, `hdg`
- CrashConfirmed: `hz`, `reason` (SOS\_HELP or SECOND\_DEVICE)
- CrashCancelled: `hz`
- PileupForming: `pos` (the head), `roadName`, `hdg`, `members`, `qlen`

`hdg` is the direction of travel in degrees, shown as `dir` in IncidentChange. No device ID appears in any detail. The Incident Service keys crash incidents `I-{hz}` and pileup incidents `P-{clusterId}` with a conditional create, and builds IncidentChange (section 5) from these fields.

**10.7 Sweeper**

EventBridge Scheduler’s minimum rate is 1 minute, so the Sweeper runs every minute and loops 4 times, 15 s apart: it queries `byExpiry` for the current and previous minute buckets, marks expired clusters, republishes their tiles’ state (respecting the 1 per second limit, retrying once after 1 s if throttled) and emits ClusterEnded.

## 11. Sequence flows

The crash flow exercises every path at once: the fast path warns Phone B before any service runs, the state path then delivers the merged cluster and its tail, and the incident moves from unconfirmed to confirmed as Phone A’s driver answers (or does not answer) the 15-second prompt.

*Diagram: Followers hear a crash in about a second; responders see it at once (Crash sequence · phones, broker, Hazard Service, incidents)*

Other flows reuse the same steps:

- **Unexpected stop:** the first half of the crash flow with STOPPED instead of CRASH, no prompt, and no incident unless a pileup forms (3 devices or a 300 m queue in fog).
- **Queue growing:** each braking follower sends QUEUE\_JOIN through the state path only; the next retained state moves the tail back and every phone re-measures its distance to the tail.
- **Clear:** the beacon sends RESUMED on the fast path (followers drop a lone hazard at once); the state path then lists the cluster in `cleared` once no queue member is still stopped, and phones that alerted say “road clear”.
- **Emergency team:** a responder places a marker on the console, which publishes TEAM\_ON to `kohra_revt`; the rule republishes it to the tile’s `hz` topic (fast) and streams it to the Hazard Service (state).
- **Reconnect:** the phone re-subscribes, receives every tile’s retained state at once, then flushes its outbox in order.

## 12. Driver web app architecture

The driver app is a mobile web app: a thin React shell around a plain TypeScript engine. Screens only render the store; the engine owns sensors, timers, messaging and audio, so KOHRA behaves the same in Safari and inside the simulator.

**12.1 Layers**

| Layer | Contents | Notes |
| --- | --- | --- |
| Screens | Welcome, Language and profile, Start, Resume, Mount check, Drive, Map view, Beacon, Are you OK, SOS, Settings, Debug overlay | React; read the store; never call sensors directly |
| Store | zustand: session, visibility, Fog Mode, speed, safe speed, alert state, connectivity, beacon state | One store, small selectors |
| DriveEngine | Event loop that wires adapters to the core library; owns all timers | Plain TypeScript class, no React |
| Adapters | Location (Geolocation, or route replay, or trace player), Motion (devicemotion, or synthetic), TileStore (fetch plus Cache Storage), Messaging (`@kohra/iot-client`), Audio (Web Audio), WakeLock, Vibrate (`navigator.vibrate` where it exists), Storage (IndexedDB), Network (online and offline events plus MQTT status), Lifecycle (visibilitychange, pagehide), SOS (`tel:` and `sms:` links, Web Share), Clock, MapView (MapLibre GL JS, 12.8) | Each behind a TypeScript interface, so tests and the simulator swap in fakes |
| Core | `@kohra/core`: estimation, detection, matching, relevance, severity, physics, schemas | Pure functions, unit-tested |

**12.2 Engine loop**

| Trigger | Work |
| --- | --- |
| GPS fix (about 1 Hz) | Speed filter update; match; refresh the look-ahead path; GPS side of detection; relevance for all held hazards; alert scheduler; safe speed; tile and subscription change when the geohash-5 tile changes |
| Motion sample (resampled to 50 Hz) | Stillness test, calibration, speed filter predict, hard-brake candidates |
| Incoming `hz` event | Insert into the hazard cache keyed by hazard ID, or merge into a known cluster (9.3); immediate relevance check |
| Incoming `state` snapshot | Ignore if its `seq` is older; replace that tile’s clusters; fast-path hazards listed in a cluster’s `hzs` are merged into it |
| Timers | Heartbeat every 20 s while a beacon; queue position after 25 m or every 30 s while a queue member; visibility every 15 minutes or 10 km; clock offset every 10 minutes; tile prefetch along the look-ahead path |
| Page hidden or shown | Hidden: timers and detection stop (the browser suspends the page anyway), the outbox stays in IndexedDB, the time is noted. Shown: take the wake lock again, reconnect and re-subscribe if needed, and play the paused line if hidden for more than 10 s (PRD FR-WEB-03) |

**12.3 Start sequence (one tap)**

Safari grants motion access, audio and the wake lock only inside a user gesture, so the Start button’s click handler starts the first three calls below synchronously, before any `await`, then awaits them together; an `await` placed before them loses the tap.

1. `DeviceMotionEvent.requestPermission()` where it exists (iOS). If denied, detection runs on GPS alone and the app says so.
2. Create or resume the AudioContext, play a 50 ms silent buffer to unlock it, and set `navigator.audioSession.type = 'playback'` where the property exists, so alerts sound with the silent switch on.
3. `navigator.wakeLock.request('screen')`. If it fails, play a muted, looping, inline one-second video as the fallback and show a tip to set Auto-Lock to Never.
4. `navigator.geolocation.watchPosition(...)`; the first call shows the location prompt.
5. Connect messaging (12.4), load tiles, then say “KOHRA chalu hai”.

After a reload the engine cannot restart on its own, because steps 1 to 3 need a new tap: if `driveSession` in IndexedDB is less than 5 minutes old, the Start screen shows one large Resume button. Only one tab drives at a time (Web Locks API, `navigator.locks.request('kohra-drive')`); a second tab says KOHRA is open elsewhere, because two connections with one client ID keep disconnecting each other.

**12.4 Messaging adapter (`@kohra/iot-client`)**

- Credentials: AWS SDK v3 Cognito Identity client: GetId once (the identity ID is kept in IndexedDB so a phone keeps one identity), then GetCredentialsForIdentity for temporary credentials, refreshed 5 minutes before expiry. Neither call needs signing for unauthenticated identities.
- URL: SigV4-presign `wss://<ATS endpoint>/mqtt` with service `iotdevicegateway`, region ap-south-1 and the signed header `host`, using the access key and secret only; then append `X-Amz-Security-Token` (URL-encoded) after the signature. AWS IoT requires the token to be left out of the signature, unlike most AWS services, and getting this wrong is the most common cause of a 403. Signer: `@smithy/signature-v4` with `@aws-crypto/sha256-js` (pure JavaScript, so it runs in the browser and in Node).
- Client: mqtt.js v5, `protocolVersion: 4`, client ID = identity ID, keep-alive 30 s, clean session false, QoS 1. Its `transformWsUrl` hook re-signs the URL on every reconnect, because a presigned URL expires.
- API: `connect(stage)`, `subscribe(filters)`, `unsubscribe(filters)`, `publish(topic, payload)` resolving on PUBACK, `onMessage`, `onStatus`. The console and the simulator use the same package (Node uses the `ws` transport).
- Subscriptions: on a tile change, unsubscribe tiles no longer needed and subscribe new ones (`hz` and `state` per tile, at most 8 filters per SUBSCRIBE).
- Outbox: every event is stored in IndexedDB before publishing and removed on its QoS 1 acknowledgement; flushed in order on reconnect (PRD FR-RES-04).
- Reconnect: backoff 1, 2, 4, 8, then 15 s with jitter; on reconnect, re-subscribe (retained state arrives again) and flush the outbox.

**12.5 Audio engine**

- Clips are MP3 files from Polly: the 45 P0 clips of the chosen language come from the service worker cache and are decoded into AudioBuffers at Start; tones and the proximity beep are short clips too.
- One AudioContext and one gain node; a single priority queue serialises playback: a higher level interrupts a lower one, and voice lines never overlap.
- With the session set to playback, iOS may pause other audio (music) while KOHRA speaks and not resume it; the Start screen says so.
- Where the Audio Session API is missing (iOS before 16.4), clips play through HTMLAudioElements, which iOS plays even with the silent switch on.
- If a clip fails to decode, `speechSynthesis` speaks its text with a hi-IN or en-IN voice as a last resort.

**12.6 Hosting and offline**

- Same origin everywhere: one CloudFront distribution serves the driver app at `/`, the console at `/console/`, tiles at `/tiles/v1/*` and the APIs at `/api/v1/*` (section 15.1). Geolocation, motion, the wake lock and service workers need HTTPS, which CloudFront provides.
- Development on a real phone: Vite’s dev server proxies `/tiles` and `/api` to the dev stage’s CloudFront domain; `pnpm tunnel` runs a Cloudflare quick tunnel (`cloudflared tunnel --url http://localhost:5173`) that gives the laptop an HTTPS address to open in iPhone Safari. Vite must allow the tunnel’s host (`server.allowedHosts: ['.trycloudflare.com']`). A LAN address over plain http does not work.
- Offline: vite-plugin-pwa (Workbox) precaches the app shell and the audio clips and caches tiles at run time (stale while revalidate, at most 200 tiles, 7 days). `/api/*` and MQTT are never cached.
- Configuration: `stages/<stage>.json` (region, identity pool ID, IoT ATS endpoint, user pool and client IDs, web origin, whether test areas and simulation are on, the Visibility and Incident API domains once those stacks are deployed, and the Amazon Location map key once it exists) is read at build time; it holds public values only. The map key is public by design: it is restricted to map tile actions and to the app’s origins.
- Home Screen: optional; the wake lock works there only from iOS 18.4, so a Safari tab is the default for testing.
- Native shell (P2): Capacitor would wrap the same `apps/drive` build with background location, background audio, haptics and the mesh plugin (14.2); nothing in P0 depends on it.

**12.7 Performance budget and debug**

- Engine work per GPS fix ≤ 10 ms; per motion sample ≤ 1 ms (iPhone 12 or newer, Safari).
- The debug overlay shows the matched way, `s`, lateral offset, look-ahead length, every held hazard with its relevance result and the reason it was rejected, and the TEST AREA state. It is the main tool for field tests.
- Route replay sits behind the same location interface as the trace player: it walks a chosen way from the loaded tiles at a set speed and emits 1 Hz fixes with matching synthetic motion samples, so everything downstream of the sensors runs unchanged, with `flags.sim` set on what it publishes.
- Debugging without a Mac: Safari’s Web Inspector for an iPhone needs a Mac, so `?debug=1` loads eruda (an in-page console with logs and network requests); desktop Chrome’s Sensors panel emulates location for desk work.

**12.8 Map view (PRD 6.17)**

| Part | Design |
| --- | --- |
| State | `mapOpen` in the engine snapshot; `openMap()` and `closeMap()` work at any speed (FR-MAP-01). The Drive screen renders the alert whenever `activeAlert` or the Clear flash is set, so an alert replaces the map without touching `mapOpen` (FR-MAP-06) |
| Scene | `engine.mapScene()` builds plain data on demand: the driver’s fix and heading, one marker per place from `mergeRelayPlaces` (level, kind, position), one queue line per cluster with `qlen` > 0 and one braking zone per place. Nothing is published and no new state is held (FR-MAP-07) |
| Road tracing | `traceBack(ways, point, lengthM)` walks against the direction of travel from a road point (`way, dir, s`): down its own way, then into a way that leads into its entry (from `pv` for `dir` 1, `nx` for `dir` −1, allowed by its one-way flag): the one with the smallest turn, as in 9.2. It stops at the length, at an unloaded way, or where every way turns more than `path.maxTurnDeg` (FR-MAP-04, Q9). A queue line is `traceBack` from the head for `qlen`; a braking zone is `traceBack` from the tail for `max(stoppingDistanceM(speed, profile), map.brakeZoneMinM)` (FR-MAP-05). A fast-path hazard without a road is a marker only |
| Base map | The roads of the loaded tiles as GeoJSON lines styled by class, drawn on the app’s night background. Where `stages/<stage>.json` has `mapKey`, the Amazon Location Service Maps v2 `Standard` style (dark colour scheme, `https://maps.geo.ap-south-1.amazonaws.com/v2/styles/Standard/descriptor?color-scheme=Dark&key=…`) is loaded first and KOHRA’s layers are added above it; if it fails to load, the tile roads alone are drawn (FR-MAP-02) |
| Adapter | `MapView` wraps MapLibre GL JS, imported lazily on the first open so Drive’s start-up budget is unchanged; it takes a scene and a road collection and owns the camera (follow, pan, Recenter) |

## 13. Responder Console and simulator architecture

The console is a static React app that paints from two REST calls and then lives on MQTT; the simulator has a live mode that drives the real AWS pipeline for the video and a batch mode that runs seeded scenarios locally for the numbers.

**13.1 Responder Console**

| Part | Design |
| --- | --- |
| Pages | Sign-in, Live map (default), Incidents (list and detail drawer), Metrics, Simulator (dev and demo stages only) |
| Map | MapLibre GL JS with an Amazon Location Service map style (dark); API key restricted to the CloudFront domain and to map tile actions |
| Layers | Clusters (circles coloured by level), queues (line from head to tail with a length label), emergency-team markers, incidents (marker by status), simulated vehicles (small dots with a SIMULATED badge), OpenStreetMap attribution |
| Data | First paint: `GET /api/v1/clusters?bbox` and `GET /api/v1/incidents`. Live: MQTT `kohra/v1/ops/clusters`, `kohra/v1/ops/incidents`, and `kohra/v1/sim/+` on the dev and demo stages |
| Emergency-team marker | The responder clicks a road; the console snaps the point to a way using the same road tiles and `@kohra/core/match`, shows the two directions as arrows, and on a pick publishes a ResponderEvent TEAM\_ON (`until` = now + 2 h) to `$aws/rules/kohra_revt`; Remove publishes TEAM\_OFF |
| Auth | Amplify Auth with the Cognito user pool; the authenticated identity calls `POST /api/v1/iot/attach` once, then connects with `@kohra/iot-client` |
| Hosting | S3 and the shared CloudFront distribution under `/console/`, deployed by CI from main; one per stage |
| Layout | Works on a laptop and on a tablet in a patrol car |

**13.2 Simulator**

| Part | Design |
| --- | --- |
| Road | A chain of ways taken from the road tiles (the core look-ahead from a start point), for example the Delhi-Mumbai Expressway near Nuh. Vehicles move in one lane along it; positions are converted to latitude and longitude for publishing |
| Car-following | Intelligent Driver Model per vehicle. Cars: desired speed 25 m/s, time headway 1.2 s, acceleration 1.5 m/s², comfortable braking 3 m/s², minimum gap 2 m, maximum braking 6 m/s². Heavy vehicles: 20 m/s and 4.5 m/s² maximum braking |
| Fog perception | A driver sees the vehicle ahead only when the gap is within visibility (15 m in Replay Nuh); before that, the model treats the road as free. Reaction time 1.5 s (heavy 2.0 s) before any response |
| KOHRA response | An equipped driver who hears an alert, after the reaction time, brakes at 3 m/s² toward the lower of the safe speed and the speed that stops short of the announced tail |
| Trigger | At t = 10 s the lead heavy vehicle brakes at 7 m/s² to a stop and stays there |
| Traffic | 30 vehicles, 30% heavy, initial speeds 70 to 90 km/h, headways 1.0 to 1.5 s, all drawn from a seeded random generator |
| Collisions | Gap reaches zero: impact speed = speed difference; the follower stops at contact and becomes an obstacle, which is what makes the chain |
| Equipped vehicles | Each runs `@kohra/core` detection, relevance and the alert scheduler on simulated GPS (1 Hz, 3 m noise) and motion, publishes events and acks, and subscribes to its tiles like a phone |
| Live mode | Real AWS IoT Core, one MQTT connection per equipped vehicle, real time (1x) so measured latency is real; publishes a SimFrame twice a second; the without-KOHRA twin run is computed in the same process and published as its own SimFrame stream; started from the console through `kohra/v1/simctl` |
| Batch mode | An in-process message bus that runs the same `@kohra/core/cluster` logic as the Hazard Service, with a latency drawn from a log-normal fitted to the live mode’s measured p50 and p95; 20 seeds per adoption level (0, 10, 30, 60, 100%); runs in seconds on a laptop; no AWS cost |
| Outputs | Collisions, impact speeds, vehicles stopped safely, warning lead times, alert latencies; JSON and CSV; a summary table in the README and on the console’s Simulator page, labelled “simulation estimate” |
| Scenarios | YAML files: `replay-nuh`, `city-red-lights`, `two-way-road` (P0); `prankster`, `emergency-team` (P1) |

## 14. Resilience design

Every loss is handled on the phone first: GPS gaps by holding the last match for up to 10 s (dead reckoning is P1), network gaps by the hazard cache and the outbox, and every reduction in protection is spoken. Phone-to-phone Bluetooth relay is a P2 design (14.2).

**14.1 Degradation handling**

| Condition | Detected by | Engine behaviour |
| --- | --- | --- |
| GPS degraded | No usable fix for 3 s, or accuracy worse than 50 m. Usable means the phone received the fix and its timestamp is no older than `gps.timeoutMs` (10 s). The gap clock uses receipt time, so a late or cached GPS timestamp cannot fake an outage and then a recovery | Alerts continue from the last match; distances are left out of speech. Until the first usable fix the strip shows Finding GPS. A stale cached fix does not move the match |
| GPS lost | Degraded for more than 10 s | Hazard alerts pause; the status strip shows GPS lost. `gps_lost` plays only after 30 s of continuous degradation; `gps_back` plays on the next good fix only if `gps_lost` played |
| No road map | No tile for the current position | `nomap` plays once; hazard alerts stay off; safe speed still shows |
| Network lost | MQTT offline event plus the browser’s online and offline events | Keep alerting from the cache; the outbox keeps events; after 10 s moving, `net_lost`, repeated every 5 minutes |
| Held hazard ageing | Hazard age from server-corrected time | Only while disconnected: age counts from the later of the hazard’s last update and the moment the connection dropped. Older than 5 minutes: announced as Amber with `amber_old`; older than 10 minutes: dropped. While connected, a hazard lasts until tile state lists it in `cleared` or its `expires` passes (so a 2-hour emergency-team marker stays live) |
| Network back | MQTT connect | Re-subscribe (retained state refreshes the cache), flush the outbox in order, `net_back` if the outage exceeded 10 s |
| Credentials expiring | Expiry time from the session | Refresh 5 minutes before expiry; reconnect with a new signature |
| Tab closed or reloaded | `driveSession` timestamp in IndexedDB | Reopening within 5 minutes shows one-tap Resume (a tap is needed to unlock motion, audio and the wake lock again) |
| Page hidden (app switch, screen lock, call, navigation app) | `visibilitychange` | Detection and alerts pause, because a hidden web page does not run; on return: wake lock again, reconnect, re-subscribe, `paused` if hidden for more than 10 s |

**14.2 Bluetooth mesh relay (P2 design, not built)**

*Why the UUID trick.* An iOS app can advertise only a local name and service UUIDs, with at most 28 bytes in the foreground; in the background the name is dropped and UUIDs move to an “overflow” area that only iOS devices scanning for that exact UUID can see. So KOHRA encodes the hazard into a 128-bit service UUID in the foreground, and falls back to a fixed UUID plus a readable GATT characteristic in the background.

**Foreground advert:** 128-bit service UUID = 4-byte magic `6B6F6872` (“kohr”) + 12-byte payload:

| Bits | Field | Encoding |
| --- | --- | --- |
| 2 | Version | 1 |
| 3 | Type | STOPPED, CRASH, PEOPLE, RESPONDER, HARD\_BRAKE |
| 3 | Hop count | 0 to 7 (relay stops at 3) |
| 22 | Latitude | (lat - 6.0) x 100,000, about 1.1 m steps (covers India) |
| 22 | Longitude | (lon - 68.0) x 100,000 |
| 6 | Heading | 5.6° steps |
| 10 | Age | Seconds since the hazard began, 0 to 1,023 |
| 16 | Hazard short ID | First 16 bits of a hash of the hazard ULID |
| 2 | Severity | Amber, Red, Red+ |
| 10 | Spare | Zero |

**Behaviour**

1. Every phone in Drive Mode scans continuously (duplicates allowed) and advertises.
2. It advertises its own beacon hazard if it has one, plus up to 3 relayed hazards, rotating every 500 ms (one 128-bit UUID fits per advert).
3. It relays a hazard heard over Bluetooth if the hop count is below 3 (re-advertised with hop + 1), and a cloud hazard if it is younger than 5 minutes and within 2 km.
4. Received mesh hazards are decoded, de-duplicated by short ID, and passed through the same relevance tests (9.3).
5. Any phone that is online and hears a mesh hazard not yet seen from the cloud publishes it with `flags.mesh = true` and its original age; store-and-forward rules decide whether it is still relayed.
6. Range between vehicles is roughly 30 to 100 m (estimate), so 3 hops carry a warning about 100 to 300 m back along a queue, and approaching vehicles hear it from the last queued phone.

**Background fallback:** advertise a fixed KOHRA service UUID; scanning phones discover it in the overflow area, connect, read a `hazards` characteristic (up to 10 entries of 16 bytes), and disconnect. Slower (about 1 to 3 s) but works with the screen locked.

**Implementation:** a Capacitor plugin `apps/ios-shell/plugins/kohra-mesh` in Swift wrapping CBPeripheralManager and CBCentralManager (`startAdvertising(payloads)`, `stopAdvertising()`, `startScan()`, event `onHazard(bytes, rssi)`), roughly 300 lines; native shell only, built on a Mac. Safari has no Web Bluetooth, so the web app never has the mesh. Android later uses service data directly.

**Limits stated honestly:** mesh adverts are unauthenticated; plausibility checks (within 2 km of the receiver, age under 5 minutes) reduce abuse but do not remove it.

## 15. Infrastructure as code, stages, CI/CD

One AWS CDK app, one stack per service, deployable per stage, so the shared dev stage follows main, each engineer can try risky changes in his own sandbox, and the demo stage stays untouched until judging.

**15.1 Stacks**

| Stack | Resources | Owner |
| --- | --- | --- |
| Identity | Cognito user pool (groups responders and admins, email sign-in), identity pool (unauthenticated drivers, authenticated responders), IAM roles, the console IoT policy, the simulator role (dev and demo) | Shreyas |
| Messaging | Kinesis stream `kohra-events` (2 provisioned shards; on-demand at scale), the 5 IoT rules with their roles | Shreyas |
| Hazard | Tables `kohra-hazards` and `kohra-devices`; the Hazard Lambda with its Kinesis event source and SQS dead-letter queue; the Sweeper Lambda and its schedule; the EventBridge bus `kohra-bus` | Shreyas |
| Incident | Table `kohra-incidents`, EventBridge rules, incident Lambdas, the HTTP API with a Cognito JWT authorizer, the iot-attach Lambda | Muhir |
| Visibility | Table `kohra-visibility`, the visibility and time Lambdas, a public HTTP API, the refresh schedule | Shreyas |
| Edge | Private S3 buckets for tiles and the web apps (origin access control) and one CloudFront distribution: `/` driver app, `/console/*` console, `/tiles/*` tiles, `/api/v1/visibility*` and `/api/v1/time` to the Visibility API, `/api/v1/*` to the Incident API. App routes fall back to `index.html` through a CloudFront function on the app behaviours only, so a missing tile still returns 404. `index.html` and the service worker are served with no-cache; hashed assets are cached for a year. Each API behaviour is added only once its API domain is set in stages/\<stage>.json (visibilityApiDomain, incidentApiDomain), so the Edge stack deploys before those APIs exist and needs no lookups | Shreyas (Muhir supplies the tiles and the console build) |
| Observability | Dashboard, alarms, alarm email topic, AWS Budgets | Shreyas |
| Console | Amazon Location API key (map tiles only, restricted to the CloudFront domain), shared by the console and the driver’s map view (12.8) | Muhir |
| CI | GitHub OIDC provider and the deploy role used by GitHub Actions | Shreyas |

**15.2 Stages**

| Stage | Purpose | Who deploys |
| --- | --- | --- |
| `dev` | Shared integration stage that both apps and every test use; test areas and simulation on; every resource name carries the stage suffix | GitHub Actions, on every merge to main |
| `demo` | Gates, filming and judging; test areas and simulation on | Manual workflow, from main only |
| `sbx-shreyas`, `sbx-muhir` (optional) | Personal sandboxes for trying a stack before it reaches main | Each owner, from his laptop |

All stages run in ap-south-1 in one AWS account (Shreyas’s, using his credits); `cdk deploy <Stack> -c stage=<stage>` selects the stage. Web apps read their stage’s public values from `stages/<stage>.json` at build time. A production configuration would turn test areas and simulation off.

**15.3 CI/CD (GitHub Actions)**

- Every push and pull request: `pnpm install`, lint, type-check, unit and property tests, a simulator batch smoke run (3 seeds), `cdk synth`, both web apps built.
- Merge to main: deploy `dev` (`cdk deploy --all -c stage=dev`, then sync the driver app, the console and the tiles to S3 and invalidate CloudFront), then the end-to-end smoke test (publish a synthetic STOPPED, expect it on the `hz` and `state` topics within 3 s). GitHub OIDC, no stored keys.
- Deploy demo: a manual workflow on main, the same steps with `stage=demo`.

**15.4 One-off and build-time jobs**

- `cdk bootstrap aws://<account>/ap-south-1` once.
- `pnpm --filter tiles-builder build --areas manipal,nuh,yamuna,muhir-home` (with `data/stop-overrides.json`), then the Edge stack uploads the tiles.
- `pnpm --filter audio generate` calls Polly (Kajal, neural, hi-IN and en-IN) and writes the clips into `apps/drive/public/audio`; clips are committed.
- `tools/create-responder <email> <group>` creates a console account.
- Quota check on Day 1: IoT Core connections, inbound and outbound publishes per second, retained messages in ap-south-1 (Service Quotas console).

## 16. Security and IAM

Drivers are anonymous but not unbounded: each phone can connect only as itself, publish only to its event topics, and read only hazard and state topics; nobody can publish to other phones’ topics directly.

**16.1 Threats and controls**

| Threat | Control |
| --- | --- |
| Fake hazards from scripts or modified apps | Validation and rate limits on the state path (PRD FR-TRU-01, 02); quarantine on both paths in P1 (FR-TRU-06); app attestation in P2 |
| Spoofed device ID in a payload | Rules take the ID from `clientid()`; IAM forces the client ID to equal the caller’s own Cognito identity |
| Publishing straight to other phones’ topics | IAM grants drivers no publish on `hz`, `state` or `ops`; only rules and services publish there |
| Reading other devices’ messages | Phones cannot subscribe to `evt`; republished hazards carry no device ID |
| Mass creation of anonymous identities | Per-identity rate limits; a CloudWatch alarm on the identity creation rate |
| Responder account misuse | Separate user pool groups; accounts created only by admins; console actions record the user and time |
| Stolen API keys | No keys in the app; the Location API key is limited to map tiles and the console domain |
| Data exposure at rest or in transit | DynamoDB and S3 encrypted; S3 public access blocked behind CloudFront origin access control; TLS 1.2 or later on the IoT ATS endpoint. CloudFront on its default `*.cloudfront.net` domain cannot enforce a minimum TLS version (iPhones negotiate TLS 1.2 or 1.3 anyway); a custom domain with the TLSv1.2\_2021 policy is a launch item |
| Leaky logs | No personal data exists; device IDs appear only as salted hashes; logs never contain positions or event payloads; log retention 14 days |
| Vulnerable dependencies | `pnpm audit` in CI and Dependabot |

**16.2 Driver role (Cognito unauthenticated identity)**

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "iot:Connect",
      "Resource": "arn:aws:iot:ap-south-1:<acct>:client/${cognito-identity.amazonaws.com:sub}" },
    { "Effect": "Allow", "Action": "iot:Publish",
      "Resource": [
        "arn:aws:iot:ap-south-1:<acct>:topic/kohra/v1/evt/*",
        "arn:aws:iot:ap-south-1:<acct>:topic/$aws/rules/kohra_evt_state",
        "arn:aws:iot:ap-south-1:<acct>:topic/$aws/rules/kohra_ack" ] },
    { "Effect": "Allow", "Action": "iot:Subscribe",
      "Resource": [
        "arn:aws:iot:ap-south-1:<acct>:topicfilter/kohra/v1/hz/*",
        "arn:aws:iot:ap-south-1:<acct>:topicfilter/kohra/v1/state/*" ] },
    { "Effect": "Allow", "Action": "iot:Receive",
      "Resource": [
        "arn:aws:iot:ap-south-1:<acct>:topic/kohra/v1/hz/*",
        "arn:aws:iot:ap-south-1:<acct>:topic/kohra/v1/state/*" ] }
  ]
}
```

**16.3 Other principals**

| Principal | Allowed |
| --- | --- |
| Responder (authenticated identity: IAM role plus the attached console IoT policy) | Connect as itself; publish `$aws/rules/kohra_revt`; subscribe and receive `hz`, `state`, `ops/*` and, on dev and demo, `sim/*` |
| Admin | Responder rights plus publish `kohra/v1/simctl` |
| Simulator (IAM role, dev and demo only) | Connect as `sim-*`; publish `evt/*`, `kohra_evt_state`, `kohra_ack` and `sim/*`; subscribe and receive `hz`, `state` and `simctl`. Every simulated event carries `flags.sim = true` |
| Hazard Service and Sweeper | Read and write `kohra-hazards` and `kohra-devices`; publish `state/*` (retained) and `ops/clusters`; put events on `kohra-bus`; write metrics |
| Incident Service | Read and write `kohra-incidents`; read `kohra-hazards`; publish `ops/incidents`; `iot:AttachPolicy` (iot-attach only); CloudWatch GetMetricData |
| Visibility Service | Read and write its table; outbound HTTPS to Open-Meteo |
| IoT rule roles | Put records on `kohra-events`; republish to `hz/*` |
| Muhir (developer, IAM Identity Center) | Permission set KohraDeveloper: ReadOnlyAccess plus `sts:AssumeRole` on the CDK bootstrap roles (`cdk-hnb659fds-*`), so he deploys his own stacks through CloudFormation; the IoT test client and log query rights from the setup runbook |

The console API checks the `cognito:groups` claim in each Lambda, not only in the authorizer.

## 17. Observability

The one number that matters, alert latency, is measured end to end by the followers themselves (every alert sends an acknowledgement), and the Hazard Service turns acknowledgements into CloudWatch metrics; everything else is standard Lambda telemetry tied together by the hazard ID.

**17.1 Metrics** (namespace `KOHRA/{stage}`)

| Metric | Source | Dimensions | Used for |
| --- | --- | --- | --- |
| AlertLatencyMs (`play - et`, from fast-path acks whose audio started within 1 s of receipt, that is, alerts decided on arrival; an alert that waited for the follower to enter its warning distance is not a latency sample) | Hazard Lambda, embedded metric format | `lvl` | p50 and p95 on the dashboard and console; alarm |
| LeadTimeS (distance / speed at alert) | Hazard Lambda | `lvl`, `src` | Proof that warnings come early enough |
| EventsIn | Hazard Lambda | `type` | Throughput |
| InvalidEvent, LateEventDropped, RateLimited | Hazard Lambda | none | Data quality, abuse |
| ClustersActive, PileupsForming | Sweeper (each minute) | `lvl` | Situation overview |
| StatePublishLagMs (event server time to retained publish) | Hazard Lambda | none | State path health |
| VisibilityCacheHit, UpstreamWeatherError | Visibility Lambda | none | Weather dependency |
| AWS metrics: Kinesis iterator age; Lambda errors, throttles, duration; IoT connections, publishes, `RuleMessageThrottled`; API Gateway 4xx and 5xx | AWS | as provided | Platform health |

**17.2 Logs**

- Lambdas use Powertools for AWS Lambda (TypeScript): structured JSON logs and embedded-format metrics.
- Every log line about a hazard carries `hz`, `clusterId` and `home`; device IDs appear only as a salted hash; positions and event payloads are never logged, so logs hold no event data (NFR-08). Retention 14 days.
- The IoT path is not traced; the hazard ID correlates a phone’s event, the stream record, the Lambda log and the followers’ acknowledgements.

**17.3 Dashboard and alarms**

Dashboard `KOHRA-{stage}`: latency p50 and p95, lead time, events per minute by type, active clusters, incidents by state, iterator age, Lambda errors, IoT connections.

| Alarm | Condition | Action |
| --- | --- | --- |
| Latency | AlertLatencyMs p95 > 2,000 ms in 3 of 5 minutes | Email |
| Hazard Service errors | Error rate > 1% for 5 minutes | Email |
| Stream lag | Iterator age > 5,000 ms | Email |
| Dead letters | Any message in the Hazard dead-letter queue | Email |
| API errors | 5xx > 1% for 5 minutes | Email |
| Rule throttling | `RuleMessageThrottled` > 0 | Email |
| Spend | AWS Budgets at US$10 and US$25 for the month | Email |

**17.4 On the phone**

The debug overlay, the trace recorder and route replay (section 12.7, PRD FR-SIM-09) are the field and desk instruments.

## 18. Scalability and performance

Inbound load is tiny because phones send only events; the cost and the quota that grow with scale are outbound deliveries (one hazard reaches every phone subscribed to its tile), so the scale-out path is about subscribing more precisely, not about more compute.

**18.1 Load model at the 100,000-driver target** (estimates, to be replaced by measurements)

| Quantity | Assumption | Result |
| --- | --- | --- |
| Concurrent Drive Mode sessions | Fog-season morning peak across north India | 100,000 |
| Phones per busy tile | Densest metro: about 20,000 drivers over about 80 tiles | 250 average, 1,000 worst |
| Alertable events in | 1 per 200 driver-minutes in fog | about 8 per second |
| Routine events in (queue, heartbeat, acks) | About 10 per alertable event | about 80 per second |
| Fast-path deliveries out | Each event to subscribers of its tile: 9 tiles x 250 phones | about 18,700 per second (9-tile subscription) |
| State deliveries out | 100 active tiles x 0.1 snapshots per second x 2,250 subscribers | about 22,500 per second |
| After scale-out steps 2 and 3 below | 3 path tiles, road-class split halves subscribers: about 375 per tile | about 7,000 per second in total |

**18.2 AWS IoT Core quotas against KOHRA** (per region; “select regions” have lower defaults; ap-south-1’s actual values are checked on Day 1)

| Quota | Default (select regions) | KOHRA need | Action |
| --- | --- | --- | --- |
| Subscriptions per connection | 50 (50), adjustable | 18 (9-tile) or about 8 (path tiles) | None |
| Subscriptions per SUBSCRIBE request | 8, fixed | Batches of 8 | Client batches |
| Publishes per second per connection | 100, fixed | Under 2 | None |
| Inbound and outbound publishes per second per account | 20,000 (2,000), adjustable | About 7,000 out at target | Request increase before launch |
| Connects per second per account | 3,000 (100), adjustable | Mass reconnect after an outage | Jittered reconnect (up to 60 s spread) plus increase |
| Concurrent connections per account | 500,000 (100,000), adjustable | 100,000 | Increase if in a select region |
| Retained publishes per second per account | 500 (50), adjustable | About 10 typical, bursts higher | Increase; coalescing |
| Retained publishes per second per topic | 1, fixed | One state topic per tile | Coalesced to ≤ 1 per second (S2) |
| WebSocket connection duration | 24 hours, fixed | Drives are shorter | Reconnect handles it |
| Message size | 128 KB, fixed | Under 5 KB | None |

**18.3 Other components**

- **Kinesis:** each shard takes 1 MB or 1,000 records per second in; 80 records per second needs 1 shard; 2 shards (hackathon) or on-demand mode (launch) give headroom and ordering per home tile.
- **Hazard Lambda:** one concurrent invocation per shard; a 100-record batch is processed in about 50 ms (target), so each shard sustains well over 1,000 events per second.
- **DynamoDB:** on-demand; the hottest key is one tile’s cluster items, written at most once per batch, far below the 1,000 writes per second per partition limit.
- **CloudFront:** tiles and visibility responses are cached at the edge; origin load is near zero after warm-up.
- **Phone:** engine work ≤ 10 ms per fix, 9 tiles of index in memory (about 10 MB worst case).

**18.4 Scale-out path, in order**

1. Raise IoT Core quotas (outbound publishes, connects, retained publishes) before public launch.
2. Subscribe only to tiles on the look-ahead path (usually 2 to 4) instead of 9 neighbours.
3. Split topics by road class: `hz/{gh5}/{hw|local}`, so city-street phones do not receive highway hazards and vice versa (still within the 7-slash topic limit).
4. Send state as small deltas and coalesce queue-position-only changes to one every 2 s.
5. Kinesis on-demand mode; more shards spread tiles by hash automatically.
6. A second region (ap-south-2, Hyderabad) as disaster recovery for the cloud path; phones keep their on-device protections during failover.

## 19. Cost model

The hackathon costs under US$10 and sits inside the free tier and the US$200 new-account credits; at scale KOHRA costs about US$0.0004 per driver-hour, with MQTT deliveries to phones as the dominant line, which is why the scale-out path in section 18 matters.

**19.1 Unit prices used**

| Item | Price | Status |
| --- | --- | --- |
| IoT Core connectivity | US$0.08 per million connection-minutes | From the [IoT Core pricing page](https://aws.amazon.com/iot-core/pricing/) (US East) |
| IoT Core messaging | US$1.00 per million messages (5 KB units), first billion | Pricing page (worked example region) |
| IoT rules | US$0.15 per million rules triggered plus US$0.15 per million actions | Pricing page (worked example region) |
| IoT free tier | 2.25 M connection-minutes, 500,000 messages, 250,000 rules, 250,000 actions per month for 12 months | Pricing page |
| Kinesis | About US$0.015 per shard-hour (provisioned), about US$0.04 per stream-hour (on-demand) | Approximate, verify for ap-south-1 |
| Lambda (ARM) | About US$0.20 per million requests plus US$0.0000133 per GB-second | Approximate |
| DynamoDB on-demand | About US$0.63 per million writes, US$0.13 per million reads | Approximate |
| API Gateway HTTP API | About US$1.00 per million requests | Approximate |
| CloudFront | 1 TB and 10 M requests free each month; India data transfer about US$0.11 per GB beyond | Approximate |
| Amazon Location map tiles | 500,000 tiles a month free for the first 3 months | [Location pricing page](https://aws.amazon.com/location/pricing/) |
| Polly neural | About US$16 per million characters; KOHRA needs about 6,000 characters once | Approximate |

Mumbai prices differ slightly from US East; all non-verified figures are re-checked on the AWS pricing pages before launch.

**19.2 Hackathon (17 to 20 December)**

| Item | Usage | Cost |
| --- | --- | --- |
| IoT Core | About 10 phones for 10 hours plus 30 simulated vehicles for 5 hours | US$0 (free tier) |
| Kinesis | 2 shards for 96 hours | about US$2.90 |
| Lambda, DynamoDB, API Gateway, CloudFront, EventBridge | Thousands of calls | about US$0 to 1 (free tier) |
| CloudWatch | 1 dashboard, about 15 custom metrics, logs | about US$3 to 5 |
| S3 and CloudFront web hosting, Polly, Amazon Location | Console builds, clip generation, map tiles | about US$0 to 1 |
| **Total** |  | **under US$10** |

**19.3 At scale: 1 million driver-hours per month** (a fog season month; launch configuration with path subscriptions and road-class split)

| Item | Usage | Cost per month |
| --- | --- | --- |
| IoT connectivity | 60 M connection-minutes | US$4.80 |
| Alertable events in | 0.3 per driver-hour | US$0.30 |
| IoT rules and actions | About 4 M rules, 6 M actions | US$1.50 |
| **Deliveries out to phones** | About 252 per driver-hour (section 18.1) | **US$252** |
| Kinesis (on-demand) | 1 stream, low volume | about US$30 |
| Lambda | Hazard batches, sweeper, APIs | about US$6 |
| DynamoDB | About 20 M writes, 40 M reads | about US$20 |
| API Gateway and CloudFront | Visibility (mostly cached), tiles (cached on phones) | about US$5 |
| CloudWatch | Metrics, logs, dashboard | about US$25 |
| EventBridge, Scheduler, SNS, Amazon Location (console) | Low volume | about US$7 |
| **Total** |  | **about US$350 to 400, or US$0.0004 per driver-hour** |

With the hackathon’s 9-tile subscriptions, deliveries would be about 1,500 per driver-hour (about US$0.0015 per driver-hour), above the US$0.001 target; this is why scale-out steps 2 and 3 are required before launch. A commercial weather licence is an extra cost outside AWS.

## 20. Failure modes and mitigations

No single cloud failure silences a warning that the fast path or the phone’s own cache can still deliver, and every failure that does reduce protection is spoken to the driver.

| Part | Failure | Driver experiences | Detected by | Mitigation |
| --- | --- | --- | --- | --- |
| Phone GPS | No fix, poor accuracy | Distances dropped, warnings pause after 10 s, GPS Fault line after 30 s | Engine (PRD FR-RES-01) | Last match held for 10 s; dead reckoning in P1 |
| Phone network | Offline | Held alerts continue; network line | MQTT state, browser network state | Hazard cache, outbox |
| Phone page | Hidden (app switch, lock, call, navigation app) | Nothing until KOHRA is in front again, then the paused line | `visibilitychange` | Stay-open rule on the Start screen; wake lock; native shell in P2 |
| Phone app | Tab closed or crashed | Nothing until reopened | `driveSession` in storage | One-tap Resume within 5 minutes |
| Road tiles | Not cached and CDN unreachable, or outside the built areas | Road-map Fault line; hazard alerts off | TileStore error | Tiles cached for 7 days; prefetch along the path |
| IoT Core (region) | Unavailable | No live alerts; network line | Connection failures | Cache, safe speed; a second region later |
| Fast rule | Misconfigured or throttled | Alerts arrive by the state path, about 1 s later | `RuleMessageThrottled`, latency alarm | Smoke test on every deploy; state path as backup |
| Kinesis or Hazard Lambda | Errors or lag | Fast alerts still work; no queue tails, merges, clears or incidents | Iterator age, error alarm, dead-letter queue | Bisect on error, retries, idempotent replays |
| Sweeper | Stops | Stale clusters could linger on the console | Missing ClustersActive data points | Phones expire places themselves from `expires`, so stale hazards never alert |
| DynamoDB | Throttling | State path slower | Throttle metrics | On-demand capacity, SDK retries with backoff |
| Incident Service | Errors | Console incidents stale; drivers unaffected | API 5xx alarm | Retry policy and dead-letter queue on EventBridge targets |
| Visibility Service or Open-Meteo | Unavailable | Last value with its age, or 1,000 m | UpstreamWeatherError | Driver’s own visibility setting; cached cells |
| Clock | Phone clock wrong | None (corrected) | Offset over 5 s logged | Server offset (8.8) |
| Deployment | Bad release | Depends | Smoke test in the deploy workflow | Separate stages; Lambda aliases to roll back; the previous CDK deploy |
| Abuse | Fake hazard storm | Possible false alerts on the fast path until P1 quarantine | RateLimited, InvalidEvent spikes | Validation and rate limits now; quarantine in P1; attestation in P2 |
| Audio | Clip missing or corrupt | The browser’s speech reads the line | Load-time check of all clips | `speechSynthesis` fallback |

## 21. Testing strategy

Most of KOHRA’s risk lives in pure functions (estimation, matching, detection, relevance, severity, clustering), so most tests run in milliseconds on a laptop; recorded drives, route replay and the simulator then test the same code against reality, and every PRD acceptance criterion maps to at least one named test.

| Level | What | Tools | When |
| --- | --- | --- | --- |
| Unit | Physics, geometry, speed filter, stillness test, matcher, detectors, relevance, alert scheduler, severity, clustering, queue tail, lifecycle | Vitest | Every push |
| Property | The invariants below, on thousands of random roads, positions and event orders | fast-check | Every push |
| Contract | Every message validated against the shared zod schemas by producer and consumer; one set of severity test vectors run on the phone code and the Hazard Service code | Vitest | Every push |
| Replay | Recorded drives (trace recorder) replayed through the estimator, detector and matcher; `tools/replay-report` lists every event they would have sent | Vitest plus fixtures in `tools/traces` | Every push once traces exist |
| Local integration | Engine plus Hazard Service logic against an in-process MQTT broker (aedes) and an in-memory store | Vitest | Every push |
| Simulator | `replay-nuh`, `city-red-lights` and `two-way-road` in batch mode with fixed seeds; assertions on collisions, one cluster per pileup and zero red-light alerts | Simulator CLI | Every push (3 seeds); before filming (20 seeds) |
| Cloud smoke | Deployed stage: publish a synthetic STOPPED, expect it on `hz` and `state` within 3 s; console API health | Node script | Every deploy |
| Latency | 100 synthetic hazards from one phone to 3 followers on 4G; p50 and p95 from acknowledgements | Phones plus dashboard | Field test F10 |
| Field | Scripted drives (Build and Demo Plan, section 8) | Phones, debug overlay | Field tests 1 and 2 |
| Sound | Blind test: 5 people identify each alert level by sound alone | Phone | Before Gate 4 |

**Property invariants (must never fail)**

1. A hazard on the opposite direction of a divided road is never relevant.
2. A hazard behind the follower (along-path distance ≤ 0) is never relevant.
3. A hazard on a different layer (a flyover over a road) is never relevant.
4. Warning distance never decreases as speed increases, and never exceeds 3 km.
5. Safe speed rises with visibility, and stopping distance at safe speed never exceeds visibility.
6. Applying the same event twice leaves the cluster unchanged; replaying a whole batch changes nothing.
7. A beacon event whose `seq` is not higher than the stored one changes nothing.
8. A cluster’s tail is never ahead of its head.
9. A place past its `expires` is never alerted by a phone, whatever the cloud says.
10. A follower that receives an alert and brakes never creates a new cluster.
11. The speed filter never reports motion while the stillness test holds and GPS speed is below 2 m/s.
12. For any set of events, the phone and the Hazard Service compute the same level.
13. A cluster whose only beacon is one gradual STOPPED, with no other device, is never above Amber.

**Traceability.** Each test name starts with the requirement it proves (for example `FR-RLY-06 opposite carriageway is silent`); a script lists PRD acceptance criteria that have no test, and that list must be empty for P0 at Gate 4.

## 22. Configuration parameters

Every threshold lives in `@kohra/core/contracts/config.ts` with these defaults; the phone, the services and the simulator import the same file. Remote configuration without a release is P2. Rows marked P1 are used only by P1 features.

| Group | Key | Default | Unit | Used by |
| --- | --- | --- | --- | --- |
| Sensors | `gps.intervalMs` / `motion.hz` | 1000 / 50 | ms, Hz | 8.1 |
| Sensors | `gps.degradedAccuracyM` / `gps.degradedGapS` / `gps.lostAfterS` | 50 / 3 / 10 | m, s, s | FR-RES-01 |
| Estimation | `still.windowS` / `still.accStdMs2` / `still.gyroDegS` / `still.maxGpsSpeedMs` | 1 / 0.25 / 3 / 2 | s, m/s², °/s, m/s | FR-DET-01 |
| Estimation | `kf.accelSigma` / `kf.accelSigmaNoMount` / `kf.gpsSpeedSigma` / `kf.derivedSpeedSigma` / `kf.gateNis` / `kf.zuptSigma` | 0.5 / 2.0 / 0.5 / 1.5 / 9 / 0.05 | m/s², m/s², m/s, m/s, none, m/s | FR-DET-01 |
| Estimation | `mount.checkS` / `cal.minR2` / `cal.minSamples` / `cal.minAbsAccel` / `cal.resetDeg` | 5 / 0.6 / 10 / 0.5 / 20 | s, none, count, m/s², ° | FR-ONB-05 |
| Detection | `brake.decel` / `brake.holdS` / `brake.minSpeedKmh` / `brake.speedDropKmh` / `brake.windowS` / `brake.cooldownS` | 3.5 / 0.5 / 30 / 12 / 3 / 20 | m/s², s, km/h, km/h, s, s | FR-DET-03 |
| Detection | `brake.noMountMinKmh` / `brake.noMountDropKmh` | 40 / 20 | km/h | FR-DET-03 |
| Detection | `stop.enterKmh` / `stop.stillKmh` / `stop.stillHoldS` / `stop.exitKmh` / `stop.exitHoldS` | 8 / 3 / 1 / 10 / 3 | km/h, s | FR-DET-02 |
| Detection | `stop.priorSpeedKmh` / `stop.priorWindowS` / `stop.peakWindowS` | 25 / 60 / 10 | km/h, s, s | FR-DET-02 |
| Detection | `stop.dwellEmergencyS` / `stop.dwellMotorwayS` / `stop.dwellPrimaryS` / `stop.dwellTertiaryS` / `stop.emergencyDecel` / `stop.gradualDecel` | 0 / 3 / 6 / 10 / 4.5 / 2 | s, m/s² | FR-DET-02 |
| Detection | `queue.speedKmh` / `queue.aheadM` / `queue.alertWindowS` / `queue.alertDistFactor` | 15 / 300 / 60 / 1.5 | km/h, m, s, times | FR-DET-04 |
| Detection | `queue.posMoveM` / `queue.posMaxS` / `queue.exitKmh` / `queue.exitHoldS` | 25 / 30 / 30 / 15 | m, s, km/h, s | FR-DET-04 |
| Detection | `beacon.heartbeatS` / `resume.speedKmh` / `resume.holdS` | 20 / 20 / 15 | s, km/h, s | FR-DET-05, 06 |
| Stop context | `ctx.signalAheadM` / `ctx.signalBehindM` / `ctx.junctionM` / `ctx.roundaboutM` | 80 / 15 / 40 / 40 | m | FR-CTX-04 |
| Stop context | `ctx.tollAheadM` / `ctx.crossingAheadM` / `ctx.busStopM` / `ctx.fuelParkingM` / `ctx.offRoadM` | 400 / 200 / 30 / 50 / 30 | m | FR-CTX-04 |
| Matching | `match.radiusM` / `match.maxCandidates` / `match.headingSigmaDeg` | 25 (or 2 × accuracy) / 8 / 30 | m, count, ° | 9.1 |
| Matching | `match.costHop` / `match.costUnlinked` / `match.switchMargin` / `match.switchFixes` | 2.0 / 8.0 / 1.0 / 2 | cost, cost, cost, fixes | 9.1 |
| Matching (P1) | `hmm.betaM` / `hmm.switchRatio` / `hmm.switchFixes` / `hmm.lagFixes` | 5 / 3 / 2 / 5 | m, ratio, fixes, fixes | 9.1 |
| Path | `path.lengthM` / `path.recomputeBelowM` / `path.maxTurnDeg` | 3000 / 1500 / 60 | m, m, ° | FR-CTX-03 |
| Relevance | `rel.lateralM` / `rel.minFollowerKmh` / `rel.headingTwoWayDeg` / `rel.placeMergeM` / `rel.maxDistM` | 30 / 15 / 90 / 150 / 3000 | m, km/h, °, m, m | FR-RLY-05 to 09 |
| Relevance | `rel.leadS` Amber / Red / Red+ (Car; Heavy) | 12 / 25 / 35; 15 / 30 / 40 | s | FR-RLY-07 |
| Relevance | `rel.minDistM` Amber / Red / Red+ | 120 / 200 / 400 | m | FR-RLY-07 |
| Alerts | `alert.bucketsM` | 1000, 500, 300, 200, 100 | m | FR-ALR-03 |
| Alerts | `alert.minVoiceGapS` / `alert.tailJumpM` / `alert.dismissBehindM` | 5 / 100 / 20 | s, m, m | FR-ALR-03, FR-QUE-03 |
| Alerts | `alert.beepMsAt500` / `alert.beepMsAt100` / `alert.amberBeepFromM` | 1000 / 250 / 200 | ms, ms, m | FR-ALR-04 |
| Physics | `phys.reactionS` (Car, Heavy, Two-wheeler) | 1.5, 2.0, 1.5 | s | FR-SPD-02 |
| Physics | `phys.brakeMs2` (Car, Heavy, Two-wheeler) | 5.0, 3.5, 4.0 | m/s² | FR-SPD-02 |
| Fog Mode | `fog.onM` / `fog.offM` / `fog.offHoldMin` | 1000 / 1500 / 15 | m, m, min | FR-SPD-04 |
| Fog Mode | `advice.overKmh` / `advice.holdS` / `advice.repeatS` / `coach.getOutAfterS` | 10 / 10 / 180 / 30 | km/h, s, s, s | FR-SPD-05, FR-SLF-02 |
| Visibility | `vis.refreshMin` / `vis.refreshKm` / `vis.defaultM` / `vis.cellDeg` | 15 / 10 / 1000 / 0.1 | min, km, m, ° | FR-SPD-01 |
| Lifecycle | `ttl.amberS` / `ttl.redS` / `ttl.crashS` / `ttl.teamDefaultMin` / `ttl.queueMemberS` / `clear.listedS` | 90 / 600 / 1800 / 120 / 60 / 60 | s, s, s, min, s, s | FR-TRU-03 |
| Validation | `val.maxClockSkewS` / `late.brakeMaxS` / `late.stopMaxS` | 60 / 60 / 600 | s | FR-TRU-01, FR-RES-04 |
| Validation | `rate.maxHazards` / `rate.windowS` | 6 / 600 | count, s | FR-TRU-02 |
| Incidents | `inc.pileupDevices` / `inc.pileupQueueM` / `sos.countdownS` | 3 / 300 / 15 | count, m, s | FR-SOS-02, 06 |
| Resilience | `cache.oldS` / `cache.dropS` / `outbox.max` | 300 / 600 / 200 | s, s, count | FR-RES-02 to 04 |
| Resilience | `net.faultAfterS` / `net.repeatS` / `reconnect.backoffS` / `resume.windowMin` / `paused.afterS` | 10 / 300 / 1, 2, 4, 8, 15 / 5 / 10 | s, s, s, min, s | FR-RES-05, 06, FR-WEB-03, 05 |
| Test areas | `test.roadClass` / `test.brakeMinSpeedKmh` / `test.stopPriorSpeedKmh` (boxes in `data/test-areas.json`, dev and demo only) | secondary / 20 / 15 | class, km/h, km/h | FR-SIM-10 |
| Tiles | `tiles.cacheMax` / `tiles.freshDays` | 200 / 7 | count, days | Section 7 |
| Map view | `map.brakeZoneMinM` | 50 | m | FR-MAP-05 |
| Crash (P1) | `crash.g` / `crash.windowS` / `crash.priorSpeedKmh` / `crash.freeFallG` / `crash.freeFallS` | 4 / 5 / 25 / 0.3 / 0.2 | g, s, km/h, g, s | FR-DET-10 |
| Trust (P1) | `pass.minSpeedKmh` / `clear.passes` / `clear.passWindowS` / `quarantine.refutes` / `quarantine.windowH` / `quarantine.durationH` | 30 / 2 / 60 / 3 / 24 / 24 | km/h, count, s, count, h, h | FR-DET-11, FR-TRU-06 |
| Resilience (P1) | `dr.maxS` | 30 | s | FR-RES-07 |

## Sources

- [AWS IoT Core endpoints and quotas](https://docs.aws.amazon.com/general/latest/gr/iot-core.html)
- [AWS IoT Core pricing](https://aws.amazon.com/iot-core/pricing/)
- [AWS IoT Core: authorization with Amazon Cognito identities](https://docs.aws.amazon.com/iot/latest/developerguide/cog-iot-policies.html)
- [Amazon Location Service endpoints, including ap-south-1](https://docs.aws.amazon.com/general/latest/gr/location.html)
- [Amazon Location SnapToRoads API](https://docs.aws.amazon.com/location/latest/APIReference/API_SnapToRoads.html) and [routes pricing buckets](https://docs.aws.amazon.com/location/latest/developerguide/routes-pricing.html)
- [Amazon Location Service pricing and free tier](https://aws.amazon.com/location/pricing/)
- [AWS IoT: with temporary credentials, append X-Amz-Security-Token after signing](https://docs.aws.amazon.com/iot/latest/developerguide/iam-users-groups-roles.html)
- [WebKit: audio session type playback lets web audio ignore the silent switch](https://bugs.webkit.org/show_bug.cgi?id=237322)
- [Apple: setting up an iOS device as a Bluetooth peripheral](https://developer.apple.com/library/content/documentation/NetworkingInternetWeb/Conceptual/CoreBluetooth_concepts/BestPracticesForSettingUpYourIOSDeviceAsAPeripheral/BestPracticesForSettingUpYourIOSDeviceAsAPeripheral.html)
- [Apple Developer Forums: advertising data limits and the background overflow area](https://developer.apple.com/forums/thread/814450)
- [Open-Meteo forecast API (visibility variable, multiple locations, licence)](https://open-meteo.com/en/docs)
- [Amplify PubSub with AWS IoT](https://docs.amplify.aws/lib/pubsub/getting-started/q/platform/js)