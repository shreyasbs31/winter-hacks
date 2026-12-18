# KOHRA: architecture reference

Sources: (TD x.y) = `docs/TECHNICAL_DESIGN.md`, (PRD x.y) = `docs/PRD.md`, (BP x) = `docs/BUILD_PLAN.md`. Owners: **S** = Shreyas, **M** = Muhir (TD 3 ownership paragraph, BP 2). Region ap-south-1 for everything (ADR-11).

## 1. The two paths

### Fast path (beacon event to follower audio, p95 at most 2.0 s; budget 1,100 ms) (PRD 8, ADR-03, TD 2, TD 5, TD 9.3, TD 9.4)

1. The beacon phone's detector emits HARD_BRAKE, STOPPED, CRASH or RESUMED through `engine.emit(event)` (M, TD 8.3 to 8.6, BP 2 interfaces).
2. The messaging module stores the event in the IndexedDB outbox, then `@kohra/iot-client` publishes it with QoS 1 to `kohra/v1/evt/{gh5}`, where `gh5` is the phone's current tile; it is removed from the outbox on PUBACK (S, TD 12.4, FR-RES-04). Budget 200 ms (PRD 8).
3. Mobile uplink to AWS IoT Core in Mumbai (300 ms budget) (PRD 8).
4. IoT rule `kohra_evt_fast` (SQL on `kohra/v1/evt/+`) adds `sts` and republishes to `kohra/v1/hz/${topic(4)}` with QoS 1; it adds no device ID (S, TD 5). Budget 100 ms.
5. IoT Core delivers to every phone subscribed to that tile's `hz` topic (downlink 300 ms budget). Each phone subscribes to `hz` and `state` for its tile and 8 neighbours: 18 filters in 3 SUBSCRIBE requests (FR-RLY-02, TD 5).
6. The follower parses the message with the zod schema, inserts it into the hazard cache keyed by `hz`, or merges it into a known cluster (listed in `hzs`, or same way, direction and layer within 150 m) (S, TD 9.3, TD 12.2).
7. Relevance on the follower's look-ahead path, the level from `levelOf`, and the warning distance (S, TD 9.3; path from M's `core/match`, TD 9.2). Budget 50 ms.
8. The alert scheduler picks the highest level then the nearest place and plays tone, voice and beeps through the audio engine (S, TD 9.4, TD 12.5). Budget 150 ms (FR-ALR-09). The screen shows colour, number and word (M, FR-ALR-06).
9. After audio starts the follower publishes an Ack to `$aws/rules/kohra_ack` (QoS 0) (S, FR-ALR-10, TD 5).

### State path (merged places, queue tails, levels, clears; p95 at most 2.0 s) (NFR-01, ADR-06, TD 4 S2, TD 10)

1. The same `evt` publish also matches IoT rule `kohra_evt_stream`, which adds `did = clientid()` and `sts` and puts the record on Kinesis `kohra-events` with partition key `${home}` (S, TD 5).
2. Routine events reach the stream by Basic Ingest: QUEUE_JOIN, QUEUE_POS, HEARTBEAT, SOS_OK, SOS_HELP via `$aws/rules/kohra_evt_state`; acks via `$aws/rules/kohra_ack`; responder TEAM_ON and TEAM_OFF via `$aws/rules/kohra_revt` (adds only `sts`; also republishes to `hz`) (S, TD 5, ADR-05).
3. The Hazard Service Lambda consumes the stream (batch 100, window 0, parallelisation 1, bisect on error, 2 retries, SQS dead-letter queue) (S, TD 4 S2).
4. Per home tile in the batch: decode and validate (schema, time skew, STOPPED speed, matched road, stage flags); drop exact repeats of `(did, hz, seq, type, t)`; query that tile's active clusters; batch-get devices that start new hazards; rate-limit; apply events in `sts` order with `core/cluster`; recompute head, tail, `qlen`, `lvl`, `kind`, `expires` (S, TD 10.1 to 10.5).
5. Write changed clusters with `ConditionExpression ver = :old` and changed devices (S, TD 7, TD 10.1).
6. Publish the TileState retained to `kohra/v1/state/{home}`, waiting so at least 1 s separates publishes for the tile; publish ClusterChange to `kohra/v1/ops/clusters`; put domain events on `kohra-bus`; emit EventsIn, AlertLatencyMs and LeadTimeS (S, TD 10.1, TD 17.1).
7. Phones subscribed to that `state` topic (and phones subscribing later, through the retained message) replace that tile's clusters if `seq` is newer, merge fast-path hazards listed in `hzs`, and re-measure distance to the tail (S, TD 12.2, FR-QUE-03).
8. The Sweeper (in place, S-08: every minute, 4 loops 15 s apart) queries `byExpiry`, marks expired clusters, republishes their tiles and emits ClusterEnded (S, TD 10.7).
9. The Incident Service consumes domain events from `kohra-bus`, writes `kohra-incidents` and publishes IncidentChange to `kohra/v1/ops/incidents` for the console (M, TD 4 S4).

## 2. Components and owners

| Component | Job | Built with | Owner | Source |
| --- | --- | --- | --- | --- |
| `packages/core/contracts` | Topics, zod schemas, config defaults | TypeScript, zod | S drafts, both approve changes | TD 3, BP 1, BP 2 |
| `packages/core/estimate` | Stillness test, mount calibration, speed filter | TypeScript | M | TD 3, TD 8.2 |
| `packages/core/detect` | Stop state machine, hard brake, queue, heartbeat, resume, crash report | TypeScript | M | TD 3, TD 8.3 to 8.6 |
| `packages/core/match` | Greedy matcher, look-ahead path, stop context | TypeScript, rbush | M | TD 3, TD 8.5, 9.1, 9.2 |
| `packages/core/relevance` | Path test, distance window, alert scheduler rules | TypeScript | S | TD 3, TD 9.3, 9.4 |
| `packages/core/severity` | `levelOf` for a beacon and for a place. In place (S-06, pure); the phone's use lands in S-14, the cloud's in S-07 | TypeScript | S | TD 3, TD 10.3 |
| `packages/core/cluster` | Merging, head and tail, lifecycle, expiry: `applyEvent`, `settle`, `applyBatch`. In place (S-06, pure fold, choices in Q49). The Hazard Service (S-07) and the Sweeper (S-08) read and write `kohra-hazards`, TileState and domain events | TypeScript | S | TD 3, TD 10.2 to 10.4 |
| `packages/core/physics` | Stopping distance, safe speed. In place (S-06, pure, unclipped); the advice line and Fog Mode stay in S-14 | TypeScript | S | TD 3, TD 9.5, PRD 13 |
| `packages/iot-client` | Cognito credentials, SigV4 URL, MQTT (browser and Node). As built: AWS mode (S-05) when the stage file has no `brokerUrl` (unsigned GetId and GetCredentialsForIdentity, presign with the token appended after the signature, client id = identity id, re-signed before every open); local mode (aedes, S-02) when `brokerUrl` is set. Dev page and Node check in `packages/iot-client/dev`. Choices: Q48 | AWS SDK v3, `@smithy/signature-v4`, `@aws-crypto/sha256-js`, mqtt.js v5, `ws` (Node) | S | TD 3, TD 12.4 |
| `packages/tiles-builder` | OpenStreetMap to road tiles (CLI) | Node | M | TD 3, TD 4 S6 |
| `apps/drive` shell, screens, SOS, debug overlay, route replay, trace recorder | Driver web app UI and sensing adapters | React, Vite, vite-plugin-pwa, zustand | M | TD 3, TD 12 |
| `apps/drive` messaging, hazard cache, alert scheduler, audio modules | Receive, decide, speak | TypeScript, Web Audio | S | TD 3, TD 12 |
| `apps/console` | Responder Console | React, Vite, MapLibre, Amazon Location, TanStack Query, Amplify Auth | M | TD 3, TD 13.1 |
| `apps/simulator` | IDM traffic, virtual devices, live and batch modes | Node CLI | S | TD 3, TD 13.2 |
| `services/hazard` | Kinesis consumer (S2). In place (S-07 v1): decode, `applyBatch`, DynamoDB upserts, retained TileState, domain events. Choices in Q50 | Lambda | S | TD 4 S2 |
| `services/sweeper` | Scheduled expiry (S3). In place (S-08): one-minute schedule, four passes 15 s apart, `settle`, one retained TileState, `ClusterEnded`. Choices in Q51 | Lambda, EventBridge Scheduler | S | TD 4 S3 |
| `services/incident` | Incidents and console API (S4) | Lambda, EventBridge, API Gateway HTTP API | M | TD 4 S4 |
| `services/visibility` | Visibility and time API (S5) | Lambda, API Gateway HTTP API, Scheduler | S | TD 4 S5 |
| `services/iot-attach` | Attach console IoT policy to responders | Lambda | M | TD 3, TD 4 S1 |
| `infra` | CDK app, one stack per service | AWS CDK v2 | S (Incident and Console stacks: M) | TD 3, TD 15.1 |
| `stages` | `dev.json`, `demo.json` public values | JSON | S | TD 3, TD 12.6, BP 2 |
| `audio` | Polly generation script; clips to `apps/drive/public/audio` | Node, Polly (build time) | S | TD 3, TD 15.4 |
| `data` | `areas.json`, `test-areas.json`, `stop-overrides.json`, built tiles | JSON | M | TD 3, BP 2 |
| `tools/fake-hazards`, `tools/sample-domain-events`, `tools/smoke`, `tools/create-responder` | Mocks, smoke test, admin script | Node | S | TD 3, BP 2 |
| `tools/replay-report` | Run traces through the detector | Node | M | TD 3, BP 2 |

### Services (TD 4)

| ID | Service | Consumes | Produces | AWS resources | Owner |
| --- | --- | --- | --- | --- | --- |
| S1 | Identity and messaging | Phone, console, simulator connections | Republished hazards on `hz`; records on the stream | Cognito identity pool and user pool, IoT Core, 5 IoT rules, IAM roles | S |
| S2 | Hazard Service | Kinesis, partitioned by home tile | Retained state, ops topic, domain events, metrics | Lambda, Kinesis, DynamoDB (`kohra-hazards`, `kohra-devices`) | S |
| S3 | Sweeper (in place, S-08) | 1-minute schedule, checks every 15 s for 45 s | Same as S2 for expired clusters | Lambda `kohra-sweeper-<stage>`, EventBridge Scheduler rate 1 minute | S |
| S4 | Incident Service | EventBridge domain events; HTTP calls from the console | `kohra-incidents`, `ops/incidents` | Lambda, HTTP API with Cognito JWT authorizer, DynamoDB | M |
| S5 | Visibility Service | HTTP calls from phones; a schedule | Cached forecasts | Lambda, HTTP API, DynamoDB (`kohra-visibility`), Scheduler | S |
| S6 | Road tiles | Overpass; stop overrides | `tiles/v1/{gh5}.json` | S3, CloudFront; builder runs on a laptop | M |
| S7 | Metrics | Metrics from Lambdas | Dashboard and alarms | CloudWatch | S |

## 3. MQTT topics (TD 5)

| Topic | From → to | QoS | Retained | Payload | Owner of the producer |
| --- | --- | --- | --- | --- | --- |
| `kohra/v1/evt/{gh5}` | Phone, simulator → rules | 1 | No | Event: HARD_BRAKE, STOPPED, CRASH, RESUMED | M (detectors) via S (messaging) |
| `$aws/rules/kohra_evt_state` | Phone, simulator → rule | 1 | No | Event: QUEUE_JOIN, QUEUE_POS, HEARTBEAT, SOS_OK, SOS_HELP (PASS_THROUGH in P1) | M via S |
| `$aws/rules/kohra_ack` | Phone, simulator → rule | 0 | No | Ack | S |
| `$aws/rules/kohra_revt` | Console (responders) → rule | 1 | No | ResponderEvent | M (console) |
| `kohra/v1/hz/{gh5}` | Fast rule and responder rule → phones | 1 | No | Event or ResponderEvent plus `sts`, never a device ID | S (rules) |
| `kohra/v1/state/{gh5}` | Hazard Service, Sweeper → phones, console | 1 | Yes | TileState of clusters whose home tile is `gh5` | S |
| `kohra/v1/ops/clusters` | Hazard Service, Sweeper → console | 0 | No | ClusterChange | S |
| `kohra/v1/ops/incidents` | Incident Service → console | 1 | No | IncidentChange | M |
| `kohra/v1/sim/{runId}` | Simulator → console | 0 | No | SimFrame | S |
| `kohra/v1/simctl` | Console (admins) → simulator | 1 | No | SimCommand | M (console) |

Subscriptions: 18 per phone (TD 5); IoT allows 8 per SUBSCRIBE and 50 per connection (TD 18.2). Scale-out later: path tiles only, then road-class topics `hz/{gh5}/{hw|local}` (TD 18.4).

## 4. IoT rules (TD 5, TD 4 S1)

| Rule | Input | Adds | Actions | Owner |
| --- | --- | --- | --- | --- |
| `kohra_evt_fast` | `kohra/v1/evt/+` | `sts` | Republish to `kohra/v1/hz/${topic(4)}`; no device ID | S |
| `kohra_evt_stream` | `kohra/v1/evt/+` | `did = clientid()`, `sts` | Kinesis `kohra-events`, partition key `${home}` | S |
| `kohra_evt_state` | Basic Ingest | `did`, `sts` | Kinesis, partition key `${home}` | S |
| `kohra_ack` | Basic Ingest | `did`, `sts` | Kinesis, partition key `${home}` | S |
| `kohra_revt` | Basic Ingest, responders only | `sts` only (decided Q4, TD 5) | Republish to `kohra/v1/hz/${gh5}`; Kinesis, partition key `${home}` | S |

**As built (S-04).** The live names include the stage; the TD 5 table above does not. `<suffix>` is `stageRuleSuffix(stage)` (`sbx-muhir` → `sbx_muhir`). Names and topics come from `ruleName`, `topics` and `IOT_EVT_GH5_TOPIC_INDEX` in contracts.

| Rule (live name) | SQL (SELECT ... FROM) | Actions | Role |
| --- | --- | --- | --- |
| `kohra_evt_fast_<suffix>` | `SELECT *, timestamp() as sts FROM 'kohra/v1/<stage>/evt/+'` | Republish `kohra/v1/<stage>/hz/${topic(5)}`, QoS 1 | `kohra-rule-fast-<stage>`: publish `hz/*` |
| `kohra_evt_stream_<suffix>` | `SELECT *, clientid() as did, timestamp() as sts FROM 'kohra/v1/<stage>/evt/+'` | Kinesis `kohra-events-<stage>`, key `${home}` | `kohra-rule-stream-<stage>`: write the stream |
| `kohra_evt_state_<suffix>` | same SELECT, `FROM '$aws/rules/kohra_evt_state_<suffix>'` | Kinesis, key `${home}` | `kohra-rule-state-<stage>`: write the stream |
| `kohra_ack_<suffix>` | same SELECT, `FROM '$aws/rules/kohra_ack_<suffix>'` | Kinesis, key `${home}` | `kohra-rule-ack-<stage>`: write the stream |
| `kohra_revt_<suffix>` | `SELECT *, timestamp() as sts FROM '$aws/rules/kohra_revt_<suffix>'` | Republish `kohra/v1/<stage>/hz/${gh5}` (payload field), QoS 1; Kinesis, key `${home}` | `kohra-rule-revt-<stage>`: publish `hz/*`, write the stream |

No rule has an error action or a CloudWatch Logs action (Q17); no rule republishes to `state`, `ops`, `sim` or `simctl`, and no rule role holds `iot:RetainPublish`. The Hazard Service and the Sweeper are the retained publishers (S-07, S-08). Provisional choices: Q47.

Rule SQL version 2016-03-23; Basic Ingest needs `$aws/rules/<rule>` topic ARNs; the device ID only ever from `clientid()` (BP 4 S-04). P1 adds a quarantine `WHERE` clause on the fast rule (TD 5). Team markers are keyed by their `id`, so `kohra_revt` needs no device ID. Stage separation (decided Q44, TD 5 not yet updated): every topic carries the stage after `v1` (`kohra/v1/{stage}/evt/{gh5}`, `kohra/v1/{stage}/hz/{gh5}`, `kohra/v1/{stage}/state/{gh5}`, `kohra/v1/{stage}/ops/...`, `kohra/v1/{stage}/sim/...`, `kohra/v1/{stage}/simctl`) and every rule name ends in `_{stage}` with `-` written as `_` (`$aws/rules/kohra_evt_state_dev`); the tile is `topic(5)` in rule SQL. The tables above show the TD 5 names without the stage.

## 5. Payloads (TD 5)

- **Event**: `v, hz, seq, ref, home, type, t, gh5, pos{lat,lon,acc}, spd, spdBefore, hdg, road{way,dir,cls,layer,s,name}, prof, decel, flags{noMotion,noMount,gradual,fog,sim,test}, app`. Every event has every field; the zod schema is a discriminated union on `type` that enforces which may be null (TD 5 "Required fields by event type"):
  - HARD_BRAKE (evt): `hz`, `seq` required; `ref` cluster ID or null; `road` required; `decel` required.
  - STOPPED (evt): `hz`, `seq` required; `ref` cluster ID or null; `road` required; `spdBefore` ≥ 25 km/h (15 with `flags.test`), checked in Hazard validation.
  - CRASH (evt): `hz`, `seq` required; `ref` cluster ID or null; `road` = current match, else last match within 30 s, else null; `flags.manual` true from the Report crash button (automatic P1 sends false).
  - RESUMED (evt): `hz`, `seq`; `ref`; `road` may be null.
  - HEARTBEAT (state rule): `hz`, `seq`; `ref`; `road` = the stop's road; `pos` = the stop point.
  - SOS_OK, SOS_HELP (state rule): `hz` = the crash hazard, next `seq`; `ref`; `road` may be null.
  - QUEUE_JOIN, QUEUE_POS (state rule): `hz`, `seq` null; `ref` required (cluster ID or a fast-path `hz`); `road` required.
  - `ref` for a beacon: a known cluster whose head or tail lies within 150 m along the phone's look-ahead path (same way, direction, layer when off path), else null. `home` = the tile of the cluster `ref` names; for an `hz` ref, the tile that hazard was published on; else the phone's tile.
  - Cloud adds `sts` (all rules) and `did` (stream, state and ack rules only, never `kohra_revt`).
  - Doc lags (OPEN_QUESTIONS Q40, Q41): TD 8.4 still says "same way and direction" and TD 8.6 still writes `manual: true` at top level; TD 5 wins.
- **Ack**: `v, ref, home, et, rx, play, src (fast|state|cache), dist, spd, vis, lvl, gh5`. Latency = `play - et` for `src = fast` only.
- **TileState**: `v, gh5, seq, ts, clusters[{id, lvl, kind, state, road{way,dir,layer,cls}, head{lat,lon,way,dir,layer,s}, tail{lat,lon,way,dir,layer,s}, qlen, members, warned, hzs[], since, updated, expires}], cleared[]`.
- **ResponderEvent**: `v, id, type (TEAM_ON|TEAM_OFF), t, gh5, home (= gh5), pos, road, note, until`.
- **IncidentChange**: `v, id, kind (CRASH|PILEUP), status (UNCONFIRMED|CONFIRMED|CANCELLED|RESOLVED), pos, roadName, dir, clusterId, members, qlen, sos (NONE|PROMPTED|HELP|OK), updated`.
- **ClusterChange**: a TileState cluster plus `gh5`.
- **SimFrame**: `run, kohra, t, vehicles[{i, lat, lon, spd, equipped, status (DRIVING|ALERTED|STOPPED|CRASHED)}]`.
- **SimCommand**: `cmd (start|stop|reset), scenario, adoption, seed`. SimFrame and SimCommand get `v: 1` (provisional, Q5).
- **Head and tail** (TD 10.3, decided Q9): head = the live beacon with the largest `s` on the cluster's way (the way of the opening beacon); beacons on other ways (joined via `ref`) become head only when no live beacon is on the cluster's way, choosing the one nearest the previous head; no live beacon → the queue member nearest the previous head. Tail = the member farthest behind the head among those below 15 km/h heard within 60 s: same way by `s` (a member with larger `s` than the head is never tail), other ways by straight-line distance from the head; none → tail = head. `qlen` along the road when head and tail share a way, else straight-line. The cloud merges only on the same way or via `ref`; the phone's 150 m merge and `ref` use the look-ahead path (TD 9.3).
- Every payload is versioned JSON validated by the same zod schema on both ends (TD 5); breaking changes ship as v2 topics alongside v1 (TD 5 Versioning).
- **As built in `packages/core/contracts` (S-02):** one file per payload (`event.ts`, `ack.ts`, `tile-state.ts`, `cluster-change.ts`, `responder.ts`, `hz-payload.ts`, `incident-change.ts`, `sim.ts`, `domain-events.ts`, `rest.ts`, `road-tile.ts`), shared pieces in `primitives.ts`, topic builders in `topics.ts` (with the stage, Q44), thresholds in `config.ts`, the TD 5 examples in `fixtures/td5.ts`. Every object schema is strict (unknown keys rejected). `HzPayload` is what a follower parses on `hz/{gh5}` and rejects `did`; `EventWithDid` / `AckWithDid` are the stream records. Choices the TD leaves open are in OPEN_QUESTIONS Q45 (positions without accuracy are `{lat, lon}`; IncidentChange has no `home` and `dir` in degrees; `cls` names indexed by tile class; P0 profiles CAR and HEAVY; SimCommand `adoption` in percent; bus `kohra-bus-{stage}`).

## 6. Domain events on EventBridge bus `kohra-bus` (TD 10.6, ADR-12)

| Event | Emitted when (by the Hazard Service) | Consumer (Incident Service, M) |
| --- | --- | --- |
| ClusterOpened, ClusterEnded | A cluster is created; it clears or expires | Resolves linked incidents |
| CrashReported | A CRASH beacon joins a cluster | Opens an UNCONFIRMED crash incident |
| CrashConfirmed | SOS_HELP, or a second device joins a cluster holding a crash | Confirms |
| CrashCancelled | SOS_OK | Cancels |
| PileupForming | A fog cluster reaches 3 or more devices or a 300 m queue (once per cluster) | Opens a CONFIRMED pileup incident |

Envelope (TD 10.6, decided Q2): source `kohra.hazard`, detail-type = the event name, detail `{ v: 1, clusterId, home, at }` plus:

| Event | Extra detail fields |
| --- | --- |
| ClusterOpened | `kind, lvl, pos` (head), `road (way, dir, layer, cls, name), fog` |
| ClusterEnded | `reason (CLEARED|EXPIRED)` |
| CrashReported | `hz, pos, roadName, hdg` |
| CrashConfirmed | `hz, reason (SOS_HELP|SECOND_DEVICE)` |
| CrashCancelled | `hz` |
| PileupForming | `pos` (head), `roadName, hdg, members, qlen` |

No device ID anywhere. Detail schemas live in contracts; `tools/sample-domain-events` emits exactly these. Incident keys `I-{hz}` (crash) and `P-{clusterId}` (pileup).

As built (S-02): the bus of a stage is `kohra-bus-{stage}` (`domainEventBusName`, TD 15.2 stage suffix; provisional Q45). The Hazard Service builds entries with `toPutEventsEntry`; the Incident Service Lambda parses its input with `HazardDomainEvent` (a union on `detail-type`, so `detail` is typed per event). `pnpm --filter @kohra/sample-domain-events emit --format lambda` prints Lambda-shaped samples; `--format put-events --stage <stage>` prints entries for `aws events put-events` once the bus exists (S-07).

## 7. DynamoDB tables (TD 7), all on-demand with TTL

| Table | Keys | Indexes | TTL | Writer | Owner |
| --- | --- | --- | --- | --- | --- |
| `kohra-hazards` | PK `TILE#{home}`; SK `CL#{clusterId}` or `META` | GSI `byExpiry`: PK `EXP#{yyyyMMddHHmm}`, SK `{home}#{clusterId}` | `expires` + 24 h | Hazard Service, Sweeper | S |
| `kohra-devices` | PK `DEV#{did}` (`recentHz`) | None | 24 h after last write | Hazard Service | S |
| `kohra-incidents` | PK `INC#{id}` with `I-{hz}` or `P-{clusterId}` | GSI `byStatus`: PK `STATUS#{status}`, SK `updated` | 90 days | Incident Service | M |
| `kohra-visibility` | PK `CELL#{lat1}_{lon1}` | None | 30 minutes after fetch | Visibility Service | S |
| `kohra-quarantine` (P1) | PK `did` | None | 24 h | Hazard Service | S (P1, not built) |

Cluster items embed members (role BEACON, QUEUE or TEAM, keyed by device or marker id) and carry `ver` for optimistic concurrency; there is no event-ID table (TD 7, ADR-17).

## 8. S3, tiles and phone storage (TD 7)

- `kohra-tiles-{stage}`: `tiles/v1/{gh5}.json`, `tiles/v1/index.json` (M produces, S hosts).
- `kohra-web-{stage}`: `/` driver app, `/console/` console (S hosts).
- Phone Cache Storage: app shell, `audio/*`, tiles (LRU 200, 7 days). IndexedDB keys: `consent`, `language`, `profile`, `visibilitySetting`, `contacts`, `outbox`, `hazardCache`, `serverOffset`, `identityId`, `driveSession`, `traces`.

## 9. HTTP paths, all through one CloudFront distribution (TD 6, TD 15.1)

| Method and path | Caller | Auth | Backend | Owner |
| --- | --- | --- | --- | --- |
| `GET /tiles/v1/{gh5}.json` | Phone, simulator, console | None (static) | S3 `kohra-tiles-<stage>` on `/tiles/*`. No CloudFront function. Object `Cache-Control: max-age=604800`. A missing object is 404 | S (hosting), M (content) |
| `GET /api/v1/visibility?lat=&lon=` | Phone | None, throttled 100 rps (burst 200) | Added when the stage file has `visibilityApiDomain`. Not on the distribution while that value is null | S |
| `GET /api/v1/time` | Phone | None | Added when the stage file has `visibilityApiDomain`. Not on the distribution while that value is null | S |
| `POST /api/v1/iot/attach` | Console | Cognito JWT | Added when the stage file has `incidentApiDomain`. Not on the distribution while that value is null | M |
| `GET /api/v1/clusters?bbox=` | Console | JWT (responders) | Added when the stage file has `incidentApiDomain`. Not on the distribution while that value is null | M |
| `GET /api/v1/incidents?status=&bbox=` | Console | JWT | Added when the stage file has `incidentApiDomain`. Not on the distribution while that value is null | M |
| `GET /api/v1/incidents/{id}` | Console | JWT | Added when the stage file has `incidentApiDomain`. Not on the distribution while that value is null | M |
| `GET /api/v1/metrics?window=15m` | Console | JWT | Added when the stage file has `incidentApiDomain`. Not on the distribution while that value is null | M |
| `POST /api/v1/incidents/{id}/ack`, `/notes`, `/resolve` | Console | JWT | P1. Added when the stage file has `incidentApiDomain` | M (P1) |
| `POST /api/v1/privacy/delete` | Phone | IAM | P1. Added when the stage file has `incidentApiDomain` | M (P1) |
| `/` and `/console/*` | Browsers | None | S3 `kohra-web-<stage>`. Viewer-request function on these two behaviours only: an extension-less path falls back to `index.html`. `index.html`, `sw.js` and `workbox-*.js` are no-cache; other web objects are cached one year (Q52) | S |

Dev and demo leave both API domains null, so the distribution has no `/api/v1` behaviour. `/api/v1/time` then falls through to the web bucket and returns 404. When a later brief sets a hostname, the visibility paths are listed before `/api/v1/*`. Errors: RFC 7807 problem documents; 400, 401, 403, 404, 409, 429, 5xx (TD 6).

## 10. CDK stacks (TD 15.1)

| Stack | Resources | Owner |
| --- | --- | --- |
| Identity | Stack `Kohra-<stage>-Identity` (construct id `Identity`). User pool `kohra-users-<stage>` (groups `responders`, `admins`; email is the username; self-sign-up off), app client `kohra-console-<stage>` (no secret), identity pool `kohra-identities-<stage>` (unauth drivers, auth responders), roles `kohra-driver-<stage>`, `kohra-responder-<stage>`, `kohra-admin-<stage>`, IoT policies `kohra-console-<stage>` and `kohra-admin-<stage>`, simulator role `kohra-simulator-<stage>` on dev and demo when simulation is on. Names and the removal policy are in section 12 | S |
| Messaging | Stack `Kohra-<stage>-Messaging` (construct id `Messaging`). Kinesis `kohra-events-<stage>` (TD 15.1 says `kohra-events`; the stage suffix is TD 15.2): 2 provisioned shards, 24-hour retention, AWS-managed encryption (`alias/aws/kinesis`), deleted with the stack on every stage; the 5 IoT rules with stage-suffixed names and one role each (section 4). The consumer is the Hazard stack, not this one. Outputs `StreamName`, `StreamArn`, not stage-file keys. Provisional choices: Q47 | S |
| Hazard | Stack `Kohra-<stage>-Hazard` (construct id `Hazard`). Tables `kohra-hazards-<stage>` (PK/SK, GSI `byExpiry`, TTL `ttl`) and `kohra-devices-<stage>`; Lambda `kohra-hazard-<stage>` on `kohra-events-<stage>` (batch 100, window 0, parallelisation 1, bisect, 2 retries, starting position LATEST); SQS `kohra-hazard-dlq-<stage>` (1 day, batch pointers); bus `kohra-bus-<stage>`; Lambda `kohra-sweeper-<stage>` (timeout `sweeperLoops` × `sweeperLoopGapS`, memory 256 MB, no reserved concurrency) and EventBridge schedule `kohra-sweeper-<stage>` at rate 1 minute (in place, S-08). The schedule has no dead-letter queue and does not retry. Outputs are not stage-file keys. Provisional choices: Q50, Q51 | S |
| Incident | `kohra-incidents`, EventBridge rules, incident Lambdas, HTTP API with JWT authorizer, iot-attach Lambda | M |
| Visibility | `kohra-visibility`, visibility and time Lambdas, public HTTP API, refresh schedule | S |
| Edge | In place (S-10). Stack `Kohra-<stage>-Edge` (construct id `Edge`). Private buckets `kohra-tiles-<stage>` and `kohra-web-<stage>` (block public access, no website endpoint, one origin access control, this distribution only). One CloudFront distribution, PriceClass_200, default `*.cloudfront.net` certificate (no viewer TLS policy; Q18). Behaviours in section 9. No lookups and no cross-stack references (Q6). Demo retains the buckets and the distribution; dev and sandboxes destroy them (Q52). The apps and the tiles are not uploaded yet | S (M supplies tiles and console build) |
| Observability | Dashboard, alarms, alarm email topic, AWS Budgets | S |
| Console | Amazon Location API key (map tiles only, restricted to the CloudFront domain) | M |
| CI | GitHub OIDC provider and the deploy role | S |

`cdk deploy <Stack> -c stage=<stage>` selects the stage (TD 15.2).

## 11. Stages (TD 15.2)

| Stage | Purpose | Deployed by |
| --- | --- | --- |
| `dev` | Shared integration; test areas and simulation on; stage suffix on every resource name | GitHub Actions on every merge to main |
| `demo` | Gates, filming, judging; test areas and simulation on | Manual workflow from main |
| `sbx-shreyas`, `sbx-muhir` | Optional personal sandboxes | Each owner from his laptop |

`stages/<stage>.json` holds public values only: region, identity pool ID, IoT ATS endpoint, user pool and client IDs, web origin, test-area and simulation switches, and the Visibility and Incident API domains once deployed (TD 12.6, TD 15.1, BP 3 step 8). Key names (provisional, Q38): `stage, region, identityPoolId, iotEndpoint, userPoolId, userPoolClientId, webOrigin, testAreas, simulation, visibilityApiDomain, incidentApiDomain`; `local.json` adds `brokerUrl` for aedes.

Logs and DLQ (decided Q17, TD 4 S2, TD 16.1, TD 17.2): logs never contain positions or event payloads; log retention 14 days; the Hazard DLQ holds only batch pointers, retention 1 day.

## 12. IAM principals (TD 16.2, 16.3)

As built (S-03). Topics include the stage (Q44). `<suffix>` is `stageRuleSuffix(stage)` (`sbx-muhir` → `sbx_muhir`).

| Principal | Name | Allowed |
| --- | --- | --- |
| Driver (Cognito unauthenticated role) | `kohra-driver-<stage>` | Connect as `client/${cognito-identity.amazonaws.com:sub}`; publish `kohra/v1/<stage>/evt/*`, `$aws/rules/kohra_evt_state_<suffix>`, `$aws/rules/kohra_ack_<suffix>`; subscribe and receive `hz/*` and `state/*`. IAM role only |
| Responder (authenticated role plus IoT policy `kohra-console-<stage>`) | `kohra-responder-<stage>` | Connect as itself; publish `$aws/rules/kohra_revt_<suffix>`; subscribe and receive `hz/*`, `state/*`, `ops/*`, and `sim/*` when simulation is on and the stage is dev or demo |
| Admin (role plus IoT policy `kohra-admin-<stage>`) | `kohra-admin-<stage>` | Responder rights plus publish `kohra/v1/<stage>/simctl`. The identity pool maps group `admins` to this role; every other authenticated identity gets the responder role |
| Simulator (IAM role, dev and demo, and only when `simulation` is true) | `kohra-simulator-<stage>` | Connect as `sim-*`; publish `evt/*`, the state rule, the ack rule, and `sim/*`; subscribe and receive `hz/*`, `state/*`, and `simctl`. No ops. Trusts the account root (provisional Q46) |
| Hazard Service | `kohra-hazard-<stage>` (S-07) | Read/write `kohra-hazards-<stage>` and `kohra-devices-<stage>`; `iot:Publish` on `state/*` and `ops/clusters`; `iot:RetainPublish` on `state/*` only; put events on `kohra-bus-<stage>`. Metrics are embedded metric format on stdout. The hash salt is the stack id (Q19) |
| Sweeper | `kohra-sweeper-<stage>` (S-08) | Same table and bus grants as the Hazard Service, including `byExpiry`. `iot:Publish` on `state/*` and `ops/clusters`; `iot:RetainPublish` on `state/*` only. No `hz`. No hash salt. The devices grant is the same as the consumer; this function does not read devices. The schedule's role may invoke only this function. Metrics are embedded metric format on stdout (`ClustersActive`, `PileupsForming`) |
| Incident Service | (M-09) | Read/write `kohra-incidents`; read `kohra-hazards`; publish `ops/incidents`; `iot:AttachPolicy` (iot-attach only); CloudWatch GetMetricData |
| Visibility Service | (S-09) | Read/write its table; outbound HTTPS to Open-Meteo |
| IoT rule roles | `kohra-rule-{fast,stream,state,ack,revt}-<stage>` (S-04, provisional Q47) | Trust `iot.amazonaws.com`. Fast: `iot:Publish` on `kohra/v1/<stage>/hz/*`. Stream, state, ack: `grantWrite` on `kohra-events-<stage>` (`kinesis:ListShards`, `PutRecord`, `PutRecords`). Revt: both. Nothing else |
| Muhir (IAM Identity Center, `KohraDeveloper`) | not in CDK (Q21) | PowerUserAccess + boundary (`docs/aws/kohra-developer-permission-boundary.json`), `sts:AssumeRole` on `cdk-hnb659fds-*` (any stage), IoT test client, Logs Insights; not admin, not `kohra-github-deploy` |

The console API checks `cognito:groups` in each Lambda (TD 16.3).

User pool `kohra-users-<stage>`, app client `kohra-console-<stage>` (no client secret), identity pool `kohra-identities-<stage>`. On demo the two pools are retained; on dev and sandboxes they are destroyed with the stack (provisional Q46). `tools/create-responder` calls Cognito AdminCreateUser and adds the group. It reads `userPoolId` from the stage file and refuses to run while that value is null.

## 13. CI/CD (TD 15.3)

- Every push and PR: `pnpm install`, lint, type-check, unit and property tests, `cdk synth`, web apps built once they exist; the 3-seed simulator smoke joins when S-15 exists (BP 4 S-01, decided Q7). No AWS role on PR CI.
- Merge to main: `cdk deploy --all -c stage=dev`, sync driver app, console and tiles to S3, invalidate CloudFront. `tools/smoke` exists (S-07). On GitHub Actions it prints a skip and exits 0, because the deploy role cannot publish or subscribe (Q47, Q50). The live check is on a laptop: a simulated STOPPED on tile `tdbmz` appears on `state` within 3 s, then RESUMED. The Sweeper check is separate (S-08): a simulated HARD_BRAKE, then that id in `cleared`. It is not part of `deploy-dev`. TD 15.3 and TD 21 still list the simulator smoke and the `state` topic unconditionally (doc lag, Q42).
- Deploy demo: manual workflow on main with `stage=demo`.
