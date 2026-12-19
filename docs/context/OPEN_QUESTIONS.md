# KOHRA: open questions

Contradictions, ambiguities, gaps and impossibilities found while reading the PRD, TD and BP in full (18 Dec 2026, Phase 0). Shreyas decides; the decision goes back into the docs and is logged here as **Decided** with a pointer. Where Shreyas said "don't block" (18 Dec, message 2), the agent made the smallest choice consistent with the docs and marked it **Provisional**; every brief report lists the provisional choices it relied on so Shreyas can confirm or change them.

Status at a glance (updated 18 Dec, after the doc update of 03:48):

| Status | Questions |
| --- | --- |
| Decided (docs updated) | Q1, Q2, Q3, Q4, Q6, Q7, Q8, Q9, Q13, Q17, Q18, Q26, Q27, Q33, Q54 |
| Decided (docs not yet updated) | Q44 (Shreyas, 18 Dec message 3: stage segment in topics and rule names), Q15 (Shreyas, 19 Dec: hide safe speed above 80 km/h on screen, show the mapped road limit; FR-SPD-03 text to follow), Q53 (Shreyas, 19 Dec: voice Kiara generative, natural pace, 4-second line limit relaxed) |
| Provisional (agent's choice, awaiting confirmation) | Q5, Q10, Q11, Q12, Q14, Q16, Q19 to Q25, Q28 to Q32, Q34 to Q39, Q43, Q45, Q46, Q47, Q48, Q49, Q50, Q51, Q52 |
| Open, needs Shreyas | none |
| Doc lags to fix in the docs (agent follows the newer section) | Q40, Q41, Q42 |

## Decided

| Q | Decision | Where it now lives |
| --- | --- | --- |
| Q1 | Event is a zod discriminated union on `type`; required and nullable fields per type as in the table; CRASH carries `flags.manual` (true from the button, false from automatic P1) | TD 5 "Required fields by event type"; PRD FR-DET-08 |
| Q2 | Envelope source `kohra.hazard`, detail-type = event name, detail `{ v: 1, clusterId, home, at }` plus per-event fields; no device ID; detail schemas in contracts; `tools/sample-domain-events` emits exactly these | TD 10.6 |
| Q3 | Every prose threshold goes into `config.ts` with a clear key, the prose value and a comment citing its section; listed in CONFIG_REFERENCE.md under "Added from prose" and sent to Shreyas for TD 22 | Shreyas, message 2 (S-02) |
| Q4 | `kohra_revt` adds only `sts` | TD 5 rules table |
| Q6 | Gate 0 Edge has only S3 behaviours; each API behaviour is added once `visibilityApiDomain` / `incidentApiDomain` is set in `stages/<stage>.json`; no lookups, no cross-stack references to Muhir's stacks; the `/api/v1/time` check moved to S-09 | TD 15.1 Edge, TD 12.6; BP 4 S-09, S-10 |
| Q7 | S-01 CI runs lint, types, tests and synth now; the 3-seed simulator smoke joins with S-15; `tools/smoke` joins with S-04. S-04 is done when a STOPPED reaches `hz` and the stream; the `state` check moves to S-07 | BP 4 S-01, S-04 |
| Q8 | Repo `shreyasbs31/winter-hacks` (private until submission); product, package and stack names stay KOHRA. Folder made a working copy (`git init`, remote added, fetched; the remote was empty, so `main` starts here). OIDC deploy role trusts only `repo:shreyasbs31/winter-hacks:ref:refs/heads/main`; PR CI needs no AWS role | BP 3 step 5 |
| Q9 | Head and tail carry `way, dir, layer, s`; same-way members compare by `s`, others by straight-line distance; the phone tests the target on its own way along its path; the phone's 150 m merge and `ref` use the look-ahead path; the cloud merges only on the same way or via `ref`. Add property tests for a queue crossing a way split | TD 10.3, TD 9.3, TD 5 TileState and `ref` bullets |
| Q13 | Held-hazard ageing only while disconnected, from the later of the hazard's last update and the moment the connection dropped; while connected a hazard lasts until cleared or expired | TD 14.1; PRD FR-RES-02, FR-RES-03 |
| Q17 | Logs never contain positions or event payloads; log retention 14 days; the DLQ holds only batch pointers, retention 1 day | TD 4 S2, TD 16.1, TD 17.2 |
| Q18 | Default `*.cloudfront.net` domain for the hackathon; TLSv1.2_2021 with a custom domain is a launch item | TD 16.1 |
| Q26 | `tools/traceability` in S-01; reports untested acceptance criteria; fails CI only for untested P0 criteria from Gate 4 | BP 4 S-01 |
| Q27 | S-02 ships `@kohra/iot-client` with its final API and a local mode (aedes); S-05 adds the AWS mode behind the same API; Muhir never changes imports | BP 4 S-02, S-05; BP 2 |
| Q33 | `home` for an `hz` ref is the tile that hazard was published on | TD 5 `home` bullet |
| Q44 | Every topic and IoT rule name carries the stage: topics `kohra/v1/{stage}/<kind>/...` (for example `kohra/v1/dev/hz/{gh5}`), rules `<rule>_{stage}` (for example `kohra_evt_state_dev`, Basic Ingest `$aws/rules/kohra_evt_state_dev`). Topic builders take the stage from the stage file; the tile is `topic(5)` in rule SQL. Provisional detail: a hyphen in a stage name becomes `_` in rule names (`sbx-muhir` → `kohra_evt_fast_sbx_muhir`), because rule names allow only letters, digits and `_` | Shreyas, message 3 (option "stage segment in every topic and rule name"). Docs to update: TD 5 topics and rules tables, TD 16.2 policies |

## Provisional choices (smallest choice consistent with the docs; confirm or change)

| Q | Provisional choice | Brief |
| --- | --- | --- |
| Q5 | Add `v: 1` to SimFrame and SimCommand (TD 5: "Every payload has `v`") | S-02 |
| Q10 | 45° applies only when the follower's road is unknown (TD 9.3), as new key `rel.headingUnknownRoadDeg`; `rel.headingTwoWayDeg` (90°) is the same-direction test against a beacon's last heading on an undivided road (FR-RLY-09) | S-02 (key), S-14 |
| Q11 | A tail-jump re-announcement waits at least `max(alert.tailJumpMinGapS 2 s, alert.minVoiceGapS 5 s)` after the previous line and plays only if its bucket differs from the last spoken one (FR-ALR-03 wins); "between updates" = between successive tail positions the phone receives (TileState or fast path) | S-14 |
| Q12 | Below 100 m the line has no distance: `red_stop_nodist` / `red_crash_nodist` (PRD 7.3); above 500 m the proximity beep runs at 1 per second | S-14 |
| Q14 | Follow the docs literally: the 1,000 m default turns Fog Mode on | S-14 |
| Q15 | Safe speed is rounded down to a 5 km/h step; outside 10 to 80 km/h the advice is not spoken. Shreyas (19 Dec): the screen also hides the safe speed above 80 km/h, and shows the mapped road limit when the matched road has one | S-14 |
| Q16 | Each backoff step (1, 2, 4, 8, 15 s) gets ±20 % jitter (new key `reconnect.jitter` 0.2), keeping reconnect under 20 s; the 60 s spread in TD 18.2 is a launch setting, not used in P0 | S-05 |
| Q19 | Salt for hashed device IDs = the CloudFormation stack ID, passed as a Lambda environment variable (unique per stack, not in the repo, not a secret store) | S-07 |
| Q20 | Budgets live in the Observability stack (TD 15.1); the S-11 runbook tells Shreyas to delete the manual budget once the stack's budgets exist | S-11 |
| Q21 | Muhir's `KohraDeveloper`: PowerUser + `kohra-developer-permission-boundary.json`, manual Identity Center (BP 3); any-stage CDK deploy; PR on `main`; `KohraCi` termination protection in CDK | S-03 |
| Q22 | SOS_OK, SOS_HELP, TEAM_ON and TEAM_OFF use the 600 s late window; ACK uses 60 s | S-07 |
| Q23 | Follow TD 10.3 (member expiries); while queue members keep updating, the cluster stays alive as SLOW (Amber), which meets FR-TRU-03 in practice | S-06 |
| Q24 | The cluster item gets an internal `sent` set of once-only domain events (`PILEUP`, `CRASH_REPORTED`, `CRASH_CONFIRMED`); not in TileState | S-07 |
| Q25 | `tools/smoke` publishes on one fixed tile that no test route or area touches, with `flags.sim` true, and sends RESUMED afterwards; runs on dev and demo only | S-04 |
| Q28 | Tone and beep clips are synthesized by a script in `audio/` (no Polly) and committed with the voice clips | S-12 |
| Q29 | Schemas enforce no byte limit; a contract test checks the TD 5 example Event and Ack serialise under 1 KB; TileState is bounded by TD 18.2 (under 5 KB expected) | S-02 |
| Q30 | Muhir's stack: HTTP API route throttling at 20 rps (per-user is not available on HTTP APIs); recorded for him | M-09 |
| Q31 | Visibility `level` enum `CLEAR` (over 1,000 m), `SHALLOW`, `MODERATE`, `DENSE`, `VERY_DENSE` with the IMD bands in FR-SPD-07; `worst3h` is in the schema and built in S-09 because the P0 response shape includes it | S-02, S-09 |
| Q32 | Clear sits between Amber and safe-speed advice; Fault lines are status lines | S-14 |
| Q34 | Accept the two-bucket Sweeper query; the Hazard Service catches anything missed on the tile's next event. S-08 implements the two buckets and does not scan the table | S-08 |
| Q35 | `warnedBy` hashes are 12 bytes (24 hex characters) | S-07 |
| Q36 | A team marker's cluster ID is `C-{id}`; ResponderEvent `road` uses the Event `road` shape; `note` is free text up to 140 characters | S-02, S-07 |
| Q37 | The road-tile zod schema lives in contracts (shared, both approve at Gate 0), written from TD 7; Muhir's builder validates against it | S-02 |
| Q38 | Stage keys `stage, region, identityPoolId, iotEndpoint, userPoolId, userPoolClientId, webOrigin, testAreas, simulation, visibilityApiDomain, incidentApiDomain`; `local.json` adds `brokerUrl`; optional `mapKey` once the Amazon Location key exists (Q54) | S-01 |
| Q39 | Accept as designed: two phones in one gently stopped vehicle give Red (`levelOf` literally) | S-06 |
| Q43 | Fields the TD 5 table does not mention: `decel` nullable except on HARD_BRAKE; `spdBefore` nullable except on STOPPED; `road.name` nullable; `flags.manual` exists only on CRASH (other types reject it); `hdg`, `spd`, `pos.acc` always required numbers | S-02 |
| Q45 | Contract details the TD leaves open (S-02 review, 18 Dec); list below. Items marked **M** need Muhir's yes in the `contracts:` PR | S-02 |
| Q46 | Identity stack names, Cognito settings, role mapping, simulator trust, and what is pasted into the stage file (S-03); list below | S-03 |
| Q47 | Messaging stack choices (S-04): stream name `kohra-events-<stage>`, DESTROY on every stage, AWS-managed encryption, rule role names, no rule error action, no smoke package yet; list below | S-04 |
| Q48 | iot-client AWS mode choices (S-05): IndexedDB database `kohra`, Node identity id in memory, presign expiry = remaining credential life, presign before every open, `clientId` rejected in AWS mode, dev page on 5174 and `pnpm tunnel`; list below | S-05 |
| Q49 | Severity, cluster fold and physics choices (S-06): a held hazard stays in its cluster, an ended hazard is never re-added, `hzs` keeps every id that joined, one queue cluster per device, batch retry for order, CLEARED vs EXPIRED tie-break, member fields; list below | S-06, S-07 |
| Q50 | Hazard Service wiring (S-07): stage-suffixed table names, load every cluster row for the tile, LATEST iterator, smoke tile `tdbmz`, GitHub smoke skip; the Sweeper arrived in S-08 (Q51); list below | S-07 |
| Q51 | Sweeper on the Hazard stack (S-08): timeout is `sweeperLoops` × `sweeperLoopGapS`, no reserved concurrency, no scheduler dead-letter queue, retry attempts 0, gauges once per run, two buckets, a cleared id can linger after `clear.listedS`; list below | S-08 |
| Q52 | Observability (S-11): dev-only budget because budgets are account-wide (Q20), demo retains the dashboard and alarms, API 5xx and the incidents widget wait, three per-level latency alarms, no Powertools, both inboxes committed in the stack; list below | S-11 |
| Q53 | Voice is Kiara, generative, generated in ap-southeast-1 (Shreyas, 19 Dec, after the 9-voice audition); PRD 7.3, FR-ALR-02 and TD 12.5 / build section still say Kajal neural | S-12 |
| Q54 | Map view in the driver app (Shreyas with Muhir, 19 Dec): P0, opens at any speed, shows hazards, queues, braking zones and own position only; written into PRD 6.17 and TD 12.8; list below | Map view |

## New since the doc update

### Q40. TD 8.4 `ref` wording lags TD 5 (doc lag)

- TD 8.4: "A STOPPED or HARD_BRAKE sets `ref` to a known cluster within `rel.placeMergeM` (150 m) on the same way and direction, ahead or behind". TD 5 (updated) and the Q9 decision: within 150 m along the look-ahead path. Also PRD FR-RLY-05: "lies within 150 m on the same way and direction".
- Agent follows TD 5 and TD 9.3. Please update TD 8.4 and FR-RLY-05 (Muhir's `core/detect` reads TD 8.4).

### Q41. TD 8.6 CRASH shape lags TD 5 (doc lag)

- TD 8.6: "emit CRASH `{ hz, seq, manual: true }`". TD 5: `flags.manual`. Agent follows TD 5. Please update TD 8.6.

### Q42. CI and smoke text lag BP 4 (doc lag)

- TD 15.3 and TD 21 ("Cloud smoke ... expect it on `hz` and `state`") and BP 3 step 6 ("`ci.yml` (lint, type-check, test, simulator smoke, synth, build)") and the BP 7 tools row still include the simulator smoke and the `state` topic unconditionally. Agent follows BP 4 S-01 and S-04 (decided Q7).

### Q43. Nullability of fields the TD 5 table does not mention

- See the provisional row above. TD 5: "Every event has every field in the example; the table says which may be null." The table does not cover `decel` outside HARD_BRAKE, `spdBefore` outside STOPPED, or `road.name`.

### Q44. Two stages in one account share IoT topics and rule names (decided: option (a), see the Decided table)

- TD 15.2: dev and demo run "in ap-south-1 in one AWS account"; "every resource name carries the stage suffix".
- TD 5 topics (`kohra/v1/evt/{gh5}`, `kohra/v1/hz/{gh5}`, `kohra/v1/state/{gh5}`, `$aws/rules/kohra_evt_state`, ...) and rule names (`kohra_evt_fast`, ...) carry no stage.
- IoT Core has one message broker per account and region, so a phone on demo would receive dev hazards (and every dev simulator run) and vice versa; and IoT rule names must be unique per account, so the Messaging stack cannot deploy to both stages with the same rule names. The Basic Ingest topic contains the rule name, so phones must know it.
- **Why:** S-02 topic builders and S-04 rules. Harmless while only dev exists; must be settled before demo (or a sandbox) gets a Messaging stack.
- **Options:** (a) a stage segment in every topic and rule name, for example `kohra/v1/{stage}/hz/{gh5}` and `kohra_evt_state_{stage}` (topic builders take the stage from the stage file; rule SQL index changes from `topic(4)` to `topic(5)`); (b) demo in a second AWS account (no topic change; more setup); (c) dev and demo never run at the same time (Messaging deployed to one stage at a time; risky during filming).

### Q45. Contract details the TD leaves open (provisional, S-02 review)

Each is the smallest choice consistent with the docs; all are in `packages/core/contracts`. **M** = Muhir produces or consumes it, so he confirms in the `contracts:` PR.

1. **Ids** are 26 uppercase letters or digits, not strict Crockford base32, because the TD 5 TileState example's `cleared` id (`C-01JFX6NQ4V8W2E5R7T9Y1U3I0O`) contains I and O. Alternative: fix the TD example and tighten the pattern. (Doc erratum for Shreyas.)
2. **TD 5 example tile**: the example `pos` (28.07121, 77.03452, near Nuh) lies in geohash tile `tsyz8`, not `ttnfv` (`ttnfv` is Delhi). Harmless (schemas do not cross-check), but the example should say `tsyz8`. `tools/fake-hazards` computes the tile from the position. (Doc erratum for Shreyas.)
3. **M** Positions with no GPS fix are `{ lat, lon }` without `acc`: ResponderEvent `pos` (a marker placed on the console map), IncidentChange `pos`, and domain-event `pos` (the cluster head). Events keep `{ lat, lon, acc }`.
4. **M** IncidentChange follows the TD 5 field list exactly: no `home` (it is in the table, not the message); `dir` is the heading in degrees (TD 10.6: "`hdg` ... shown as `dir` in IncidentChange"); `roadName` may be null (a crash with no matched road, Q43). Domain-event `roadName` and ClusterOpened `road.name` may be null for the same reason.
5. **M** Road class names in events and clusters (`cls`) are the OSM highway values indexed by the tile class `c`: `ROAD_CLASSES = motorway, trunk, primary, secondary, tertiary, unclassified, residential, service, living_street, track` (TD 7 order; TD 5 example `motorway`; `test.roadClass` `secondary`).
6. **M** `VehicleProfile` is `CAR | HEAVY` in P0; `TWO_WHEELER` joins with P1 FR-PRF-04 (its config values stay, as TD 22 lists them).
7. **M** SimCommand `adoption` is a percentage 0 to 100 (TD 13.2 levels 0, 10, 30, 60, 100).
8. **M** Road tile `ms` (speed limit) and `n` (name) are null when not mapped (TD 7 "when mapped").
9. **M** The domain-event bus of a stage is `kohra-bus-{stage}` (TD 15.2: every resource name carries the stage suffix). Muhir's Incident stack attaches its rules to that name; no cross-stack reference.
10. **M** `@kohra/iot-client` details: `connect(stage)` takes the parsed stage object (the browser imports `stages/<stage>.json` at build time; Node tools use `loadStageConfig` from `@kohra/iot-client/node`); `publish(topic, payload)` takes a JSON string; `onMessage` gives `Uint8Array` (use `decodeJson`); `onMessage` and `onStatus` return an unsubscribe function; `status()` and `disconnect()` added; a failed first connect rejects (no retry), later drops reconnect with the TD 12.4 backoff and re-subscribe; local mode uses clean session false with a random client id (`clientId` option to pin one).
11. Visibility response `cell` and `source` are free strings until S-09 fixes them (Shreyas owns both ends).

### Q46. Identity stack choices the TD leaves open (provisional, S-03)

Each is the smallest choice consistent with the docs. Resource names that were specified are not in this list (`kohra-console-<stage>`, `kohra-admin-<stage>`, groups `responders` and `admins`, stack `Kohra-<stage>-Identity`).

1. **Pool removal.** On `demo`, the user pool and the identity pool use RemovalPolicy RETAIN (and UpdateReplacePolicy RETAIN) so a stack delete does not drop responder accounts. Dev and sandboxes use DESTROY. IAM roles and IoT policies are deleted with the stack on every stage, including demo.
2. **Simulator role and** `sim/`* **reads** exist only when `stages/<stage>.json` has `simulation: true` AND the stage is `dev` or `demo` (TD 16.3 "dev and demo only"). `stages/sbx-shreyas.json` and `stages/sbx-muhir.json` currently have `simulation: true`; a sandbox deploy still has no simulator role and no `sim/`* grant. Admin publish of `simctl` stays on every stage.
3. **User pool settings the TD does not spell out.** Feature plan LITE. Email is the username (`UsernameAttributes: email`), sign-in is case-insensitive (Cognito requires that when email is the username). MFA off. No SMS role. Account recovery is email only. Password policy is the CDK default (length 8, upper, lower, digit, symbol; temporary password valid 7 days). Email is Cognito's default sender, not SES. The console app client allows SRP and refresh-token auth only.
4. `tools/create-responder`**.** Username is the email. Attributes are `email` and `email_verified=true`. `DesiredDeliveryMediums` is EMAIL. `TemporaryPassword` and `MessageAction` are omitted, so Cognito generates the password and emails it. The tool reads the pool id with `loadStageConfig` from `@kohra/iot-client/node`.
5. **Role mapping.** One rule: `cognito:groups` Contains `admins` selects `kohra-admin-<stage>`. `AmbiguousRoleResolution` is `AuthenticatedRole`, so every other authenticated identity, including a user in no group, gets `kohra-responder-<stage>`.
6. **Identity pool.** Server-side token check is on. Classic flow is off. TD 12.4 uses GetId and GetCredentialsForIdentity, which is the enhanced flow.
7. **Simulator role trust** is the account root. There is no cross-stack reference to `KohraCi`. A caller still needs `sts:AssumeRole` on this role in their own policy. Shreyas's admin SSO can assume it. The GitHub deploy role cannot, until a later brief adds that.
8. **IoT policy names are not stage-file keys.** Q38's schema is strict and has no field for them. The names are deterministic (`kohra-console-<stage>`, `kohra-admin-<stage>`) and are stack outputs for Muhir's iot-attach. Pasting them into `stages/*.json` would fail `StageConfig`. Storing them would be a `contracts:` change, which S-03 does not make.
9. `ops/*` is the shared prefix of `topics.opsClusters` and `topics.opsIncidents`. `simctl` is that one topic, not a wildcard. Client-id binding uses `Fn::Join` so CloudFormation does not eat `${cognito-identity.amazonaws.com:sub}`.

### Q47. Messaging stack choices the TD leaves open (provisional, S-04)

Each is the smallest choice consistent with the docs. Fixed by the docs and not in this list: stack `Kohra-<stage>-Messaging`, 2 provisioned shards (TD 15.1), 24-hour retention (TD 4 S2), the five rules, their SQL, SQL version 2016-03-23, partition key `${home}`, `kohra_revt` adding only `sts` (Q4), rule names and `topic(5)` (Q44).

1. **Stream name** `kohra-events-<stage>` (`kohra-events-dev`). TD 15.1 says `kohra-events`; TD 15.2 says every resource name carries the stage, and a stream name is unique per account and region, so the unsuffixed name could not exist for both dev and demo. Not a stage-file key: S-07 uses the same deterministic name. The stack outputs `StreamName` and `StreamArn`.
2. **Removal.** The stream is deleted with the stack on every stage, demo included (RemovalPolicy DESTROY). It holds at most 24 hours of events (NFR-08), unlike the demo user pool (Q46 item 1).
3. **Encryption.** AWS-managed Kinesis encryption (`alias/aws/kinesis`), no customer-managed KMS key. Rule roles get access through the stream's `grantWrite` (`kinesis:ListShards`, `PutRecord`, `PutRecords` on this stream only). With the AWS-managed key, `grantWrite` adds no KMS statement and none is needed: the `aws/kinesis` key policy lets Kinesis use it for any caller in the account. If a customer key is ever used, `grantWrite` adds `kms:GenerateDataKey` by itself.
4. **Rule roles.** One per rule: `kohra-rule-fast-<stage>`, `kohra-rule-stream-<stage>`, `kohra-rule-state-<stage>`, `kohra-rule-ack-<stage>`, `kohra-rule-revt-<stage>`. Each trusts `iot.amazonaws.com` with no `aws:SourceArn` condition. Fast: `iot:Publish` on `topic/kohra/v1/<stage>/hz/`*. Stream, state, ack: `grantWrite` on this stream. Revt: both. Each rule depends on its role and policy in CloudFormation so the first message after a deploy has its rights.
5. **No rule error action and no CloudWatch Logs action** (Q17, TD 16.1: logs never contain positions or event payloads). A failed action is visible only in the AWS IoT metrics: `Failure` per rule action, and `RuleMessageThrottled`, which TD 17.3 alarms on (S-11).
6. **Basic Ingest SQL keeps a FROM clause** naming the rule's own `$aws/rules/<rule>` topic. AWS makes FROM optional for rules reached only by Basic Ingest; naming the topic keeps the SQL self-describing.
7. **No** `tools/smoke` **package yet.** `deploy-dev` and `deploy.yml` run `pnpm --filter @kohra/smoke run smoke` whenever `tools/smoke/package.json` exists. The deploy role cannot publish or subscribe, and `@kohra/iot-client` has no AWS mode until S-05, so a smoke package now would fail the deploy after a successful `cdk deploy`. The S-04 live check is manual (RUNBOOK S-04 step 3) on the TD 5 example tile `ttnfv`; the fixed smoke tile of Q25 is still to be chosen.
8. **Test IDs.** Besides FR-RLY-03 (fast rule, no service in the path) and FR-DET-08 (device id only from the connection), the Messaging assertions use the NFR IDs the Identity tests already use: NFR-07 for least-privilege rule roles, NFR-08 for 24-hour retention, encryption and no logging, NFR-13 for shard count and cost tags.

### Q48. iot-client AWS mode choices the TD leaves open (provisional, S-05)

Each is the smallest choice consistent with TD 12.4. Fixed by the docs and not in this list: unauthenticated GetId and GetCredentialsForIdentity, refresh `reconnect.credRefreshBeforeExpiryMin` before expiry, service `iotdevicegateway`, only `host` signed, the token appended after the signature, `@smithy/signature-v4` with `@aws-crypto/sha256-js`, mqtt.js protocol 4, client id = identity id, keep-alive 30 s, clean session false, QoS 1, the Q16 backoff, and the `ws` transport in Node.

1. **IndexedDB.** One database, `kohra` (version 1), with one object store, `kv`, holding the ARCHITECTURE section 8 key `identityId`. The TD names neither the database nor the object store. Later briefs add `outbox`, `hazardCache` and the other keys, and bump the version when they need their own stores. If IndexedDB fails, the client still connects; the identity is then not kept across reloads.
2. **Node keeps the identity id in memory** for the life of the client. For the package's shared client that is the process. It is per client, not per process, because two clients with one identity would share one client id and disconnect each other (TD 12.3). Every Node run gets a new anonymous identity.
3. **Presign expiry = the remaining credential lifetime**, and the URL is signed again before every socket open, so there is no separate presign lifetime and no config key.
4. **Re-signing on reconnect.** mqtt.js 5 calls `transformWsUrl` synchronously, and the smithy presign is async. So the client refreshes credentials (inside the refresh window) and presigns right before the first connect and before every `reconnect()` it schedules. The hook then returns that URL. Every open gets a new signature and none is reused. TD 12.4 says the hook re-signs, and the effect is the same. If the refresh fails (offline past expiry), the attempt counts as a failed reconnect and the next backoff step runs. There is no second reconnect loop.
5. `clientId` **in AWS mode throws** instead of being ignored. The driver role allows only the caller's own identity id (S-03 "connecting as another client ID fails").
6. **Cognito client settings.** Credentials are a provider that always rejects, so an AWS profile or key on the machine can never sign. Region comes from the stage. Every setting the Node SDK would otherwise look up in the environment or `~/.aws` is set explicitly: defaults mode `standard`, FIPS and dual-stack off, configured endpoint URLs ignored, no auth-scheme preference, no app id. `maxAttempts` is 1, so the client's reconnect backoff is the only retry.
7. **Optional dependencies of** `createIotClient`**.** It takes `{ identityStore, cognito, now, connectMqtt }`; apps call it with nothing. No `identityId()` method was added to the client API. The dev page and the Node check read the id from the store they pass in.
8. **Dev page and tunnel.** The dev page lives in `packages/iot-client/dev`, because there is no `apps/drive` yet. Vite is a devDependency of `@kohra/iot-client` and serves it on port 5174, with `allowedHosts: ['.trycloudflare.com']`. Root `pnpm tunnel` is `cloudflared tunnel --url http://localhost:5174`. TD 12.6 says 5173, the drive app's port. Point the script at 5173 when `apps/drive` exists. The Node check is `pnpm --filter @kohra/iot-client node-check` (tsx devDependency). It never publishes and no workflow runs it.
9. **A failed first connect** rejects with the last socket error as its `cause` (in Node, for example, `Unexpected server response: 403`), for the BP 9 checklist. The message never contains the presigned URL.

### Q49. Severity, cluster and physics choices the TD leaves open (provisional, S-06)

Each is the smallest choice consistent with TD 9.5, TD 10.2 to 10.4 and TD 21. Fixed by the docs and not in this list: the PRD 6.4 table, the TD 10.3 `levelOf` pseudocode, Q9 head and tail, Q23 (a stopped cluster stays Amber slow while its queue updates), Q39 (two phones in one gently stopped vehicle give Red), and every threshold, which is read from `config`. All code is in `packages/core/severity`, `cluster` and `physics`; nothing does I/O.

1. **Liveness** is `now <= expires` (TD 9.3 drops a place when `now > expires`). `levelOf` counts a queue member only until its own expiry (`ttl.queueMemberS` after its last event), so the level and the lifecycle agree. The distinct-device count is keyed by device id in the cloud and by hazard id on the phone, which never sees device ids (HzPayload); a device has one live hazard per place, so both count the same, and the invariant 12 test models the phone that way.
2. **Finding the cluster.** Before TD 10.2's `ref`, 150 m and `C-{hz}` steps, an event goes to the cluster that already holds its hazard or marker, so a resend never splits a hazard. A hazard has ended when its cluster has ended, or when a cluster lists it in `hzs` but no longer holds it (resumed, removed, or replaced by the same device's newer hazard). Its later events, late or replayed, are dropped. An ended cluster is never reopened.
3. **The stored** `hzs` **keeps every hazard and marker id that has joined**, sorted, not only the ones still held. A follower's `ref` to a resumed hazard still finds its cluster (TD 10.2 queue resolution), point 2 needs the record, and S-07 can tell a new hazard (for the rate limit) from a known one by it. The TileState `hzs` is FR-QUE-02's "member hazard IDs": `memberHzs(cluster)`, the ids held now.
4. **A device's member slot is replaced by a different hazard of the same device only by a newer** `t`**.** With the same hazard, TD 10.2's higher-`seq` rule applies. SOS state is kept when the hazard is the same.
5. **Queue members.** A device queues in at most one active cluster: a newer queue event in another cluster moves it, and a QUEUE_POS at `queue.speedKmh` or more removes it wherever it is held. A queue event never overwrites a BEACON or TEAM member. A queue event is a resend (ignored) when any cluster, active or ended, holds the device with a `last` at or after its `t`. When neither `ref` nor the 1.5 km search finds a cluster, the update goes to the cluster already holding the device (an upsert keyed by device) instead of being dropped.
6. **Batch order (TD 10.1 and TD 21 invariant 6 "replaying a whole batch changes nothing", on random event orders).** `applyBatch` applies the batch, settles the changed clusters, then applies again the inputs that changed nothing, settling after each round, until a round applies none. Examples: a queue event naming a hazard whose own event comes later in the batch, a queue event behind a head that moves only at settle, a HEARTBEAT ahead of its STOPPED. Each round shrinks the list, so it ends. A queue device's events before its own leaving QUEUE_POS in the same batch are dropped (the end state is the same: not a member). S-07 runs its handler around `applyBatch`.
7. **CLEARED or EXPIRED.** With no level left, a cluster is EXPIRED when a beacon or marker is still held (it timed out without resuming, even if a fast queue member keeps `expires` a few seconds ahead), and CLEARED otherwise (every beacon resumed or marker removed, and the queue drained). This satisfies FR-QUE-05 and FR-TRU-03 together. On either transition `updated` becomes `now`. The last `lvl`, `head` and `tail` are kept for the `cleared` list. `listedAsCleared` is `now - updated <= clear.listedS`.
8. **TEAM_ON with** `until` **null** expires `ttl.teamDefaultMin` (120 min) after its `t` (FR-CON-04).
9. **Member** `last` **is the event** `t`**.** HEARTBEAT refreshes `seq`, `last` and `expires` without moving the member. SOS_OK and SOS_HELP change only `seq` and `sos`, and only on a CRASH beacon. ACK adds to `warnedBy` (sorted, capped at `hazard.warnedByCap`) and does not change `updated`.
10. **"On the cluster's way" (TD 10.3 head) means the same way and direction**, because `s` runs in the direction of travel. With no previous head, the most recently heard candidate is the head. The queue-member head candidates are live members below `queue.speedKmh`.
11. **Cluster** `expires` is the latest member expiry; with no members, it is `updated`.
12. **Member fields beyond the TD 7 list.** `road` (`way`, `dir`, `layer`, `s`) replaces the bare `s`, because Q9 head and tail carry their own way, direction and layer. `sos` is stored on the member (TD 10.2 "mark the crash beacon's SOS state"). `ver`, `home`, and the TileState `members` and `warned` counts are left to S-07.
13. **A CRASH with no road** (TD 5 allows `road` null) is a member with no road; it joins by `ref` or `C-{hz}` only, never by the 150 m test, which needs a way. A cluster opened by one has no road until a member brings one: the first event with a road (a STOPPED naming it by `ref`, a queue member behind it, or a resend of the crash itself once it has matched a road) gives the cluster that road, and it is never changed after. `publishable(cluster)` is true when the cluster has a road, head, tail, level and kind, exactly what a TileState entry and ClusterOpened need; once true it stays true. S-07 puts only publishable clusters in TileState and ClusterChange, and emits ClusterOpened when a cluster first becomes publishable (once). Everything else applies to every cluster: CrashReported (it needs only `pos`), the crash incident and SOS, expiry, ClusterEnded (no position) and the `cleared` ids. Until then followers get the crash by the fast path with the TD 9.3 heading test, which TD 5 already provides for a crash with no road. A property test checks every publishable cluster against the `TileCluster` and ClusterOpened schemas.
14. **Safe speed** shown is the largest multiple of `advice.stepKmh` whose stopping distance fits within the visibility (checked with the forward formula, so floating-point error never drops a whole step at an exact boundary), capped by the road limit when there is one. It is not clipped to `advice.clipMinKmh` and `advice.clipMaxKmh`: the advice line in S-14 does that. Speeds are m/s inside; `kmhToMs` and `msToKmh` use 3.6. The Earth radius in `haversineM` (6,371,008.8 m, the IUGG mean radius) is geometry, not a KOHRA threshold, so it is not in `config`.
15. **Test IDs.** TD 21 invariants 6 and 7 use FR-RLY-05 (Shreyas). Tests also use FR-SLF-03 (acks), FR-DET-05 (a heartbeat never moves its beacon), FR-CON-04 (team markers), FR-SOS-06 (SOS state, and the fog flag pileup incidents need), EC-05, EC-07, EC-16 and EC-23, each for the behaviour its PRD text describes. fast-check property runs use the fixed seed 20261218.

### Q50. Hazard Service choices the TD leaves open (provisional, S-07)

Each is the smallest choice that lets the S-06 fold run as the Kinesis consumer. Items 2, 5 and 10 were settled with Shreyas on 19 Dec. The rest stay provisional.

1. **Table names carry the stage:** `kohra-hazards-<stage>` and `kohra-devices-<stage>`. TD 7 writes `kohra-hazards`; TD 15.2 says every resource name carries the stage, which is what S-04 did for the stream.
2. **Load every cluster row for the home tile, not only `ACTIVE`.** Settled. TD 10.1 says query `state ACTIVE`. Q49 drops a later event for an ended hazard only when that ended cluster is in the fold. The ended row is the flag: its `hzs` list is what stops that hazard from opening again. A second flag would have to be kept for the same time, and the fold would ignore it unless the row was still shaped like a cluster. Drivers leave the cleared list after `clear.listedS` (60 s). The row stays so a replay still finds it.
3. **Kinesis starting position is `LATEST`.** A new consumer does not replay the stream's 24 hours. TD 4 S2 does not say. There is no enhanced fan-out consumer; the Lambda event source is the consumer, with the TD 4 S2 batch settings.
4. **The Sweeper was not in the S-07 stack.** S-08 adds `kohra-sweeper-<stage>` and a one-minute schedule on this same stack, and queries the `byExpiry` index this stack creates. The function and the schedule are Q51.
5. **Item TTL is one day**, settled. TD 7 sets a cluster row to `expires` plus one day, and a device row to one day after the write. NFR-08 deletes event data within 24 hours, and the stream keeps a record for 24 hours, so a shorter row would forget a hazard while Kinesis can still deliver it again. There is no config key; adding one needs a contracts change both owners approve. The tile META row has no TTL: it holds `seq`, and a reset would make phones ignore later tile messages. It stores no positions and no device id.
6. **Demo retains the tables, the bus and the dead-letter queue** if the stack is deleted. Dev and sandboxes destroy them. Same split as the Cognito pools (Q46).
7. **Once-only domain tokens are per hazard where the incident key is per hazard:** `CRASH_REPORTED:{hz}`, `CRASH_CONFIRMED:{hz}`, `CRASH_CANCELLED:{hz}`, plus `OPENED`, `ENDED` and `PILEUP` per cluster. Q24 names the three cluster-level flags. A second crash merged into the same place must still open `I-{hz}`. The bus put happens before the cluster write, so a failed put is retried. A put that lands and a write that does not can emit the same event twice.
8. **`PileupForming` takes `hdg` from an event in the same batch.** Members do not store heading (TD 7). If the batch has no heading, the pileup waits for a later event and the token is not set.
9. **`META.published` is the hash of the last retained body** (clusters and cleared, not `seq`). TD 7 META is `seq` and `lastPublishedAt`. The hash lets a retry publish when the write landed and the publish did not.
10. **Smoke tile is `tdbmz`**, geohash-5 of 16.5 N, 68.2 E in the Arabian Sea. The payload reuses the TD 5 road so validation sees a matched road; phones on the Nuh, Manipal and Yamuna tiles are not subscribed here. `flags.sim` is true, then RESUMED. `tools/smoke` exists. Settled: inside GitHub Actions it prints why and exits 0, because the deploy role cannot publish or subscribe (Q47). Changing the workflow to assume the simulator role was left to this choice, and it stays unchanged. Shreyas runs the live check on a laptop after `Hazard` is deployed.
11. **Warned-id hash** is SHA-256 of `salt`, a NUL byte, and the device id, truncated to `hazard.warnedByHashHexLen` hex characters. The salt is the CloudFormation stack id (Q19).
12. **Domain `at`** is the event's `t` for a crash, and the service `now` for open, end, confirm, cancel and pileup.
13. **Metrics are embedded metric format on stdout**, namespace `KOHRA/{stage}`. TD 17.2 names Powertools. That package is deferred so S-07 does not add it; S-11 can adopt it with the dashboard.
14. **Lambda memory is 256 MB and the timeout is 30 s.** Not product thresholds. The timeout covers one batch plus one retained-publish wait.
15. **The IoT data endpoint** is `https://` plus the stage file's `iotEndpoint` (the ATS host already stored for S-05). Sandboxes with a null endpoint still synth; a publish without it fails the batch.
16. **`flags.sim` and `flags.test` follow the stage file** (`simulation`, `testAreas`), including a sandbox whose file turns them on. TD 10.5 names dev and demo, which is where those files have them on.

### Q51. Sweeper choices the TD leaves open (provisional, S-08)

Each is the smallest choice that lets TD 10.7 run on the Hazard stack. Q34 stays: two minute buckets, and the Hazard Service still settles a missed bucket when that tile next receives an event. The Sweeper does not scan the table.

1. **Timeout is `sweeperLoops` × `sweeperLoopGapS` (60 s with the current config). Memory is 256 MB, the same figure as the consumer.** The sleeps inside one run are `(sweeperLoops - 1) × sweeperLoopGapS` (45 s). The extra gap is the time for the queries, the writes, and one throttled publish. There is no reserved concurrency. On 19 Dec the dev deploy rejected a reservation of 1: the account's Lambda concurrency quota is 10, and AWS keeps 10 executions unreserved, so any reservation drops the account below that floor. The consumer stays at 30 s and at the account default concurrency. A run that uses the whole timeout can still overlap the next minute by a few seconds. The conditional write on `ver` makes the second settle a no-op once the first write has landed. A race before either write lands can emit `ClusterEnded` twice, which Q24 already accepts.
2. **No Sweeper dead-letter queue.** The scheduler target does not require one. Failed runs are not sent to `kohra-hazard-dlq-<stage>`, which holds Kinesis batch pointers. Schedule retries are 0. The CDK default is 185, which would start many copies of a failed minute. The next minute queries the previous bucket again (Q34), so that minute is the retry. The flexible time window is off, so the minute is not spread. The schedule is destroyed with the stack on every stage, including demo. The Sweeper log group is destroyed with the stack; retention is `config.ops.logRetentionDays` (14). Table, bus and hazard-queue removal policies are unchanged. The schedule target also carries CDK's default maximum event age of 86400 seconds. With zero retries that age does not start another run.
3. **Gauges once per invocation**, after the four passes, for AMBER, RED and RED_PLUS. Counts come from the latest post-settle state of the homes this invocation loaded. When nothing was loaded, both gauges are zero for each level. Tiles that were not loaded are not counted. `PileupsForming` is a gauge only: an active publishable cluster in fog whose live non-team devices reach `config.inc.pileupDevices`, or whose queue length reaches `config.inc.pileupQueueM`. The Sweeper does not put `PileupForming`. A second invocation that finds nothing due can still print zeros. It writes nothing and emits no `ClusterEnded`.
4. **Domain events go out before the cluster write**, the same order as Q50 item 7 and Q24. A conflict retry can emit `ClusterEnded` twice. That double send is the one Q24 already accepts. A later minute does not emit again, because `ENDED` is already in `sent`.
5. **A throttled retained publish is tried once more** after `retainedGapMs()` (from `config.hazard.retainedPerTilePerS`). Throttle means `ThrottlingException`, `LimitExceededException`, or HTTP 429. Any other publish error is surfaced on the first try. If the retained publish still fails, the cluster row is already written and `META.published` is unchanged, so the next run publishes (Q50 item 9).
6. **The Sweeper environment names both tables and has no `KOHRA_HASH_SALT`.** The devices table is granted, the same grant as the consumer (TD 16.3). This function does not read devices. The handler ignores the scheduler payload, so it does not parse that event with zod. An index row that fails the schema throws `expiry item failed schema` and does not log the item.
7. **A cleared id can stay on the retained message after `clear.listedS`.** A cluster that expires at 00:01:50 can be settled at 00:02:00, and `listedAsCleared` keeps the id until 00:03:00. The 00:03 run queries the 00:03 and 00:02 buckets, so the 00:01 key is gone and nothing republishes that tile. Phones already ignore a place past `expires` (TD 21). The console can keep the id in `cleared` until the next publish on that tile. This follows from Q34. There is no second index.
8. **Powertools stays deferred to S-11** (Q50 item 13). GitHub Actions still skips the IoT smoke. A green deploy is not a passed smoke. The live check for this brief is a simulated HARD_BRAKE. The 10-minute stop with no heartbeat is the unit test.

### Q52. Observability choices the TD leaves open (provisional, S-11)

Points at Q20. Q20's text is unchanged. The manual Day-1 budget stays until `describe-budgets` shows `kohra-monthly-dev`. The S-11 runbook then tells Shreyas to delete the hand-made one and keep the stack's. If the names are ambiguous, he pastes the budget names and stops. He does not paste the account id.

1. **The budget is created only when the stage is `dev`.** AWS Budgets are account-wide. Dev, demo and both sandboxes share this account. A demo or sandbox deploy must not create a second budget on the same bill. The limit is the upper `config.alarm.budgetUsd` value. The two actual notifications are the two configured amounts. Credits are excluded (`IncludeCredit: false`, BP 3 step 1).
2. **Demo retains the topic, the subscription, the alarms and the dashboard** if the stack is deleted. Dev and sandboxes destroy them. Same split as the Cognito pools (Q46). The dev-only budget is destroyed with the dev stack. There is no Lambda, so there is no auto-delete custom resource.
3. **No API 5xx alarm.** TD 17.3 lists one. This account has no KOHRA API. A dimension-less `AWS/ApiGateway` 5xx alarm would later match any API in the account. The alarm is added when a KOHRA API exists, aimed at that API only.
4. **No incidents widget.** TD 17.3 lists "incidents by state". There is no incidents metric. The Incident Service is not in the tree. The widget is added with M-09, when a real incidents metric exists. No fake number.
5. **Three latency alarms, one per level.** Every `AlertLatencyMs` point has dimension `lvl` (`AMBER`, `RED`, `RED_PLUS`). An alarm that drops the dimension does not see the points. A SEARCH expression is not a single-series alarm. Same threshold on each: `config.alarm.latencyP95Ms`, `config.alarm.latencyBreachesIn5` of 5 minutes. No undimensioned copy is added in the Hazard Service.
6. **No Powertools.** TD 17.2 names it. The Hazard Service and the Sweeper already emit embedded metric format by hand (Q50 item 13, Q51 item 8). Adding `@aws-lambda-powertools` would be a new dependency and a behaviour change to S-07 and S-08. Those services stay as they are.
7. **Both approved inboxes are committed in the stack** (`ALARM_EMAILS` in `infra/lib/observability-stack.ts`). They appear in the template and are subscribed when deploy-dev runs. Tests pass a fixture and do not contain the addresses. There is no `KOHRA_ALARM_EMAIL` variable, so CI synth does not need one.
8. **`Connect.Success` is plotted with dimension `Protocol`** (`MQTT` and `HTTP`). The IoT metrics page says that metric is published with `Protocol`, and those are the valid values. Dropping the dimension would hide the points. The widget is titled IoT connections. It is not a concurrent-connection metric.
9. **Rule throttling uses `AWS/IoT` `RuleMessageThrottled` with no `RuleName` dimension.** TD 17.3 names that metric. The CloudWatch resource-tag list still has `RuleMessageThrottled`, with an optional `RuleName`. The current IoT metrics page also describes `RuleExecutionThrottled` with a `RuleName` dimension. This alarm does not switch to that name and does not set `RuleName`, so one alarm covers all five rules. A quiet minute does not page (`notBreaching` when the series is missing).

### Q53. Voice: Kiara, generative (decided by Shreyas, S-12)

- PRD 7.3: "generated once with Amazon Polly (neural voice Kajal, hi-IN and en-IN)"; FR-ALR-02: "neural voice"; TD build section: "`pnpm --filter audio generate` calls Polly (Kajal, neural, hi-IN and en-IN)".
- Shreyas heard nine voices (`pnpm --filter @kohra/audio audition`) and picked Kiara (female, bilingual hi-IN and en-IN). Kiara exists only on the generative engine, which Polly does not offer in ap-south-1, so clips are generated once in ap-southeast-1. This is a build-time call; nothing runs there and phones play the committed MP3 files.
- `audio/src/voices.ts` `DEFAULT_VOICE` is Kiara; `generate` with no flags uses it.
- Clip length: at Kiara's natural pace 22 of 92 clips exceed PRD 7.3 "Lines stay under 4 seconds" (longest: beacon 5.4 s en, 5.7 s hi; Hindi Red lines 4.2 to 5.1 s). Shreyas (19 Dec): keep the natural pace and relax the 4-second rule.
- Docs to follow: PRD 7.3 and FR-ALR-02 (voice, engine and the 4-second line), the TD build line, and the runbook's "everything in ap-south-1" line (one exception: clip generation).

### Q54. Map view in the driver app (decided by Shreyas with Muhir, 19 Dec)

- Before: PRD 3 non-goals, PRD 7.4 ("No maps ... on the driving screens") and the PRD 10 cut list ("Maps or navigation in Drive Mode") ruled out any map on the phone; the only map was the console's (FR-CON-02).
- Decisions (Shreyas, 19 Dec, after talking to Muhir, who agreed; Shreyas builds it): a Map button on the Drive screen opens a full-screen street map; it is **P0**; it opens **at any speed** (the agent recommended stopped-only, as with Settings, and Shreyas chose any speed); it shows **hazards, queue lines, braking zones and the driver's own position only**, never other KOHRA users, so the section 12 promise that no continuous location track is collected still holds.
- The agent's safety rule, already implied by FR-ALR: every alert replaces the map at once (FR-MAP-06).
- Base map: roads from our own tiles, so it works offline and with no AWS resource; the Amazon Location `Standard` dark style goes underneath once `mapKey` is set in `stages/<stage>.json`. CloudFront is not available yet, so the key's referrer list must name the app's actual origins (the tunnel and, later, the CloudFront domain). Creating the key is an AWS step for Shreyas.
- Braking zone length (agent's choice, provisional): the stopping distance at the driver's current speed (PRD 13), at least `map.brakeZoneMinM` = 50 m (about the stopping distance at 30 km/h) so it shows when parked. The zone is where a vehicle arriving at your speed must already be braking.
- Where it lives now: PRD 6.17 (FR-MAP-01 to 07), PRD 3, 7.1, 7.4, 10 and 11 (dependencies), FR-ONB-07's exception; TD 3, 12.1, 12.6, 12.8, 15.1 and 22; REQUIREMENTS_INDEX; CONFIG_REFERENCE. Still to follow: the Build Plan has no brief or time slot for it.

---

# Original question text (Phase 0, kept for the record)

Priority: **Blocking** = blocks a brief scheduled before Gate 0 or Gate 1; **High** = affects P0 behaviour or a gate; **Low** = minor or later.

---

## Blocking (S-01, S-02, S-04, S-10, before Gate 0)

### Q1. Which Event fields are required for which event type?

- FR-DET-08: "Every event carries: hazard ID and sequence number, the cluster it refers to (when known), its home tile, type, time (server-corrected), position and accuracy, speed now and before, heading, matched road (...), vehicle profile, flags (...) and app version."
- TD 5: "Queue events and acks carry no `hz` of their own."
- TD 10.5: "STOPPED: `spdBefore` at least 25 km/h (...), and a matched `road` present." (implies `road` may be absent on other events, for example while unmatched)
- TD 8.6: "emit CRASH `{ hz, seq, manual: true }`" (`manual` is not in the TD 5 example Event)
- TD 5 does not say whether SOS_OK and SOS_HELP carry the crash's `hz` and a `seq`; TD 10.2 "Mark the crash beacon's SOS state", and incidents are keyed `I-{hz}` (TD 7).
- `decel` is in the TD 5 example but not in the FR-DET-08 list.
- **Why:** S-02 must encode required vs optional vs nullable per type; FR-DET-08's AC is "Schema validation on both ends rejects an event missing a required field."
- **Options:** (a) one schema, `hz` and `seq` nullable, required only for HARD_BRAKE, STOPPED, CRASH, RESUMED, HEARTBEAT (and SOS_*?); `road` nullable except STOPPED; `decel` optional; `manual` optional on CRASH. (b) a discriminated union per type with explicit field sets.

### Q2. Domain event payloads on `kohra-bus` are not defined

- TD 10.6 lists ClusterOpened, ClusterEnded, CrashReported, CrashConfirmed, CrashCancelled, PileupForming and when they fire, but no payload fields, `source` or `detail-type`.
- TD 7: incidents are keyed `I-{hz}` (crash) and `P-{clusterId}` (pileup) and hold `pos`, `roadName`, `dir`, `clusterId`, `home`, `members`, `qlen`, `sos`. TileState `road` has no `name` (TD 5), so `roadName` must travel in the domain event.
- **Why:** S-02 contracts, `tools/sample-domain-events` and Muhir's Incident Service (M-09) all need the same shape. This is a cross-owner contract.
- **Options:** define `detail` per event in `contracts` (for example `{ v, clusterId, home, hz?, pos, roadName, dir, lvl, kind, members, qlen, fog, t }`) and agree it with Muhir before Gate 0.

### Q3. Thresholds in the doc text that have no TD 22 key

- Kickoff hard rule 7: "Every topic name, schema and threshold comes from `packages/core/contracts`. Nothing is hard-coded."
- TD 22: "Every threshold lives in `@kohra/core/contracts/config.ts` with these defaults".
- Yet these numbers appear only in prose: 10 km/h input lock (FR-ONB-07, FR-DET-07), 2 s hold (FR-ONB-06), 45° heading tolerance (TD 9.3), 2 s tail-jump re-announce (TD 9.4), 90 s `hz` reuse (TD 5), 1.5 km queue-event search (TD 10.2), 10,000 `warnedBy` cap (TD 10.2), 1 s latency-sample window (TD 17.1), clock-offset 5 calls / 10 min / 500 ms (TD 8.8), credentials refresh 5 min (TD 12.4), keep-alive 30 s (TD 12.4), "while moving" for the network line (FR-RES-06, no speed given), and others. Full list in CONFIG_REFERENCE.md.
- **Why:** S-02 writes `config.ts` now; after Gate 0 adding keys needs a `contracts:` PR.
- **Options:** (a) add them to `config.ts` under the same groups with the doc values, flagged "not in TD 22", and add them to TD 22. (b) keep protocol constants (IoT limits, keep-alive) as named constants in contracts but not "thresholds".

### Q4. `kohra_revt` adds `did`, but its republish to `hz` must never carry a device ID

- TD 5 rules table: "`kohra_revt` | Basic Ingest, responders only | `did`, `sts` | Republish to `kohra/v1/hz/${gh5}`; Kinesis, partition key `${home}`".
- TD 5 topics table: "`kohra/v1/hz/{gh5}` | ... | Event or ResponderEvent plus `sts` (never a device ID)".
- AGENTS.md: "Nothing a follower receives carries a device ID; only the stream rule adds it, from clientid()."
- One rule has one SELECT, so both actions get the same payload; a Basic Ingest topic feeds exactly one rule.
- **Options:** (a) `kohra_revt` adds only `sts` (team members are keyed by marker `id`, TD 10.2, so the Hazard Service does not need `did`); (b) keep `did` in the Kinesis record by using a normal topic with two rules, like `evt` (changes TD 5 and the responder IoT policy).

### Q5. SimFrame and SimCommand have no `v`

- TD 5: "**Versioning.** Every payload has `v`".
- TD 5: "SimFrame: `{ run, kohra, t, vehicles: [...] }`" and "SimCommand: `{ cmd: start | stop | reset, scenario, adoption, seed }`" (no `v`).
- **Options:** add `v: 1` to both, or exempt them.

### Q6. Edge stack depends on APIs that do not exist at Gate 0

- TD 15.1 Edge: "`/api/v1/visibility*` and `/api/v1/time` to the Visibility API, `/api/v1/*` to the Incident API".
- BP 4 S-10 done when: "The driver app, the console, a tile and `/api/v1/time` all load from one CloudFront domain."
- BP 6: Edge is due Thursday night (Gate 0); S-09 Visibility (which serves `/api/v1/time`) is Saturday; the Incident stack is Muhir's and only an empty stack in `sbx-muhir` exists at Gate 0 (BP 7 Gate 0).
- Kickoff hard rule 4 forbids `fromLookup` and context lookups, so Edge cannot discover the APIs at synth time.
- **Options:** (a) build a minimal Visibility stack with only the time Lambda before Gate 0, and wire `/api/v1/`* to the Incident API later; (b) Edge reads both API domains from `stages/<stage>.json` (filled after those stacks deploy) and adds the behaviours only when present; (c) CDK cross-stack references (couples Muhir's stack to Edge deploys).

### Q7. Some "done when" checks depend on later briefs

- BP 4 S-01 done when: "A pull request runs lint, types, tests, the 3-seed simulator smoke and synth; a merge deploys `dev` and runs `tools/smoke`." The simulator is S-15 (Friday skeleton, Saturday traffic model).
- BP 4 S-04 done when: "a synthetic STOPPED appears on the hz and state topics within 3 s". The `state` topic is written by the Hazard Service, S-07 (Friday).
- **Options:** CI steps for the simulator smoke and the `state` half of `tools/smoke` exist from S-01 but are skipped until the package exists; S-01 and S-04 are "done for Gate 0" with those items carried to S-15 and S-07.

### Q8. Repository name and git state

- BP 3 step 5: "Create a private GitHub repo `kohra`". The kickoff says the repo is `https://github.com/shreyasbs31/winter-hacks`. The workspace folder is not yet a git repository.
- The CI stack's OIDC trust must name the exact `repo:<owner>/<name>:ref:refs/heads/main`.
- **Question:** clone the GitHub repo into this folder, or `git init` here and add the remote? Confirm owner/name for the OIDC trust.

---

## High (P0 behaviour or gates)

### Q9. Queues that span more than one OSM way

- TD 7: "Ways are split at every junction during the build".
- TD 5: "`road.s` is metres along the matched way in the direction of travel".
- TD 10.3: "Head = the beacon with the largest `s` ... Tail = the member with the smallest `s` ... `qlen` = distance from head to tail along the road (straight-line distance when members span different ways)."
- TD 10.2: merge with the cluster "on the same way, direction and layer whose head or tail lies within 150 m of the event's `s`".
- TD 9.3: relevance requires "`(p.road.way, p.road.dir)` is on the path at q" where `q` is the projected tail.
- **Why:** `s` values on different ways are not comparable, so head and tail ordering, the 150 m merge and the relevance check are undefined once a queue crosses a junction or a split. A 300 m queue (FR-SOS-06) on a road split at every junction will often span ways.
- **Options:** (a) order members by along-path distance using the tile graph (`nx`/`pv`); (b) compare by straight-line distance projected on the head's heading; (c) accept the limitation for the hackathon and test only on single-way stretches.

### Q10. Two-way heading tolerance: 45° or 90°?

- TD 9.3: "`or (p.road unknown and |p.hdg - path heading at q| < 45 deg)`".
- TD 22: "`rel.headingTwoWayDeg` ... 90 ... FR-RLY-05 to 09".
- **Why:** S-14 relevance and FR-RLY-09 (two-way roads). Which value applies where?

### Q11. Tail-jump re-announcement timing vs the 5 s rule

- TD 9.4: "Tail jump: if `d` shrinks by 100 m or more between updates, re-announce after at least 2 s."
- FR-ALR-03 AC: "No distance line repeats or plays less than 5 s after the previous one."
- FR-QUE-03: "If the tail moves toward a follower by 100 m or more, the follower is re-alerted with the new distance."
- **Why:** a re-announcement 2 s after a line, or one that repeats the same bucket, fails FR-ALR-03's AC. Also "between updates" could mean between fixes or between state snapshots.

### Q12. Distance buckets below 100 m and beeps above 500 m

- TD 9.4: "Distance bucket = the largest of 1,000, 500, 300, 200 and 100 m that is at most `d`." Undefined when `d` < 100 m (for example a first alert very close, or a tail jump).
- FR-ALR-04: "1 per second at 500 m rising to 4 per second at 100 m and below." Red alerts start up to 3 km away; the beep rate above 500 m is not stated (none, or 1 per second?).

### Q13. Held-hazard ageing while online

- FR-RES-03: "Offline alerts: without network, held hazards keep alerting. A hazard whose last update is older than 5 minutes is announced as Amber 'earlier report'; older than 10 minutes it is dropped."
- TD 14.1 and TD 9.4 apply the same ageing to every held hazard ("a held hazard older than 5 minutes uses `amber_old`"), without saying offline only.
- Retained TileState is published only on change (TD 10.1), so an online phone may hold a live cluster whose `updated` is old: a TEAM marker lives 2 hours (FR-CON-04) and has no heartbeat; a CRASH lives 30 minutes (FR-TRU-03).
- **Why:** if ageing applies online, an emergency-team marker would degrade to Amber after 5 minutes and vanish after 10, breaking FR-CON-04 and F11. Does "last update" mean the cluster's `updated`, or the time the phone last received the tile state?

### Q14. The default visibility turns Fog Mode on

- FR-SPD-01: "(3) 1,000 m when neither is available."
- FR-SPD-04: "Fog Mode is on when visibility is 1,000 m or less".
- **Why:** with no forecast and no setting, Fog Mode is on, which enables advice, the get-out line and pileup incidents (`flags.fog`). Intended?

### Q15. Safe-speed clips cover only 10 to 80 km/h

- PRD 7.3: "{v} lines once per safe speed from 10 to 80 km/h in steps of 5".
- PRD 13: Car safe speed at 100 m is 90 km/h; at 500 m it is far higher (capped only by a mapped limit, FR-SPD-02). Heavy at 15 m is 15 km/h, but visibility under about 10 m gives 5 or 0.
- **Why:** FR-SPD-05 advice has no clip outside 10 to 80. Skip the advice, clamp, or add clips?

### Q16. Reconnect jitter spread vs the 20 s reconnect criterion

- TD 18.2: "Jittered reconnect (up to 60 s spread) plus increase".
- FR-RES-05: "Reconnect with backoff (1, 2, 4, 8 s, then every 15 s, with jitter)"; AC "Reconnects ≤ 20 s after the network returns."
- **Why:** S-05. How much jitter, and is the 60 s spread a launch setting only?

### Q17. Event data retention vs log and DLQ retention

- NFR-08: "event data deleted within 24 hours". PRD 12 inventory: hazard and queue events kept "24 hours after the cluster ends".
- TD 16.1 and TD 17.2: "log retention 14 days".
- TD 4 S2: failures go "to an SQS dead-letter queue" (SQS default retention is 4 days).
- **Why:** if Lambda logs or DLQ messages hold event positions or `did`, they outlive 24 hours. Options: never log positions or raw events; set DLQ retention to 1 day; or accept and document.

### Q18. CloudFront TLS policy on the default domain

- TD 16.1: "TLS 1.2 or later (IoT ATS endpoint, CloudFront TLSv1.2_2021 policy)"; NFR-07: "TLS 1.2 or later everywhere".
- AWS: a distribution using the default `*.cloudfront.net` domain cannot set a minimum protocol policy (it stays at TLSv1); a custom policy needs a custom domain and an ACM certificate in us-east-1. No custom domain appears in the docs.
- **Options:** accept the default domain and note the limit; or add a custom domain (needs a domain Shreyas owns).

### Q19. Salt for hashed device IDs

- TD 16.1: "device IDs appear only as salted hashes"; TD 7 `warnedBy` "(set of hashed device IDs)".
- No location for the salt is given, and the kickoff forbids secrets in the repo and Secrets Manager.
- **Options:** derive a per-stack salt from the CloudFormation stack ID (unique, not in the repo) passed as a Lambda environment variable; or a stage-file value (then it is public).

### Q20. Duplicate budgets

- BP 3 step 1: "Create a monthly cost budget with alerts at US$10 and US$25" (manually, tonight).
- TD 15.1 Observability stack: "Dashboard, alarms, alarm email topic, AWS Budgets"; S-11 "Dashboard, alarms, budgets".
- **Question:** keep the manual budget and leave Budgets out of the Observability stack, or move it into CDK and delete the manual one?

### Q21. Muhir's `KohraDeveloper` permission set: console or CDK?

- **Decided (18 Dec):** manual in IAM Identity Center per BP 3 step 2; **PowerUserAccess** + permissions boundary in `docs/aws/kohra-developer-permission-boundary.json`; full CDK deploy on any stage; GitHub PR + one approval on `main`. Worst-case guardrails: no account/IAM/IC admin, no `kohra-github-deploy`, `KohraCi` termination protection in code. Documented in `docs/aws/MUHIR_ONBOARDING.md` and RUNBOOK. S-03 may mirror boundary JSON in CDK later; Identity Center ARN stays account-specific.

### Q22. Late-event windows for SOS answers, acks and responder events

- TD 10.5 lists late limits for HARD_BRAKE, QUEUE_JOIN, QUEUE_POS (60 s) and STOPPED, CRASH, HEARTBEAT, RESUMED (600 s) only.
- SOS_OK and SOS_HELP (outboxed after a crash in a dead zone), ACK and TEAM_ON/TEAM_OFF are not covered. Kept, dropped, or which window?

### Q23. Stopped-cluster expiry when only queue updates arrive

- FR-TRU-03: "a stopped cluster 10 minutes after its last heartbeat or queue update".
- TD 10.3: "a STOPPED beacon 600 s after its last heartbeat ... a queue member 60 s after its last update. Cluster `expires` = the latest member expiry."
- **Why:** under the PRD a queue update extends the cluster by 10 minutes; under the TD only by 60 s. They differ when the beacon's phone dies but a queue persists.

### Q24. Once-per-cluster domain events need state not in TD 7

- TD 10.6: PileupForming "(once per cluster)"; CrashReported when "A CRASH beacon joins a cluster"; CrashConfirmed when "a second device joins a cluster holding a crash".
- TD 7's cluster attributes have no flag recording that these were emitted.
- **Question:** may S-07 add internal attributes (for example `pileupSent`, `crashConfirmedSent`) to the cluster item? The incident keys (`I-{hz}`, `P-{clusterId}` with conditional create, BP 4 M-09) make repeats harmless downstream, so an alternative is to re-emit and rely on that.

### Q25. `tools/smoke` creates real hazards on `dev`

- TD 15.3: "publish a synthetic STOPPED, expect it on the `hz` and `state` topics within 3 s", on every deploy.
- Real phones subscribed to that tile would alert, and it opens a real cluster.
- **Question:** which tile and position should the smoke use (a tile no test route touches?), should it set `flags.sim`, and should it send RESUMED afterwards?

### Q26. Traceability script ownership and CI behaviour

- TD 21: "a script lists PRD acceptance criteria that have no test, and that list must be empty for P0 at Gate 4." Kickoff: "The traceability check in TD 21 must stay green."
- No brief owns the script (TD 3 gives Shreyas "the other tools").
- **Proposal to confirm:** add `tools/traceability` in S-01; in CI it reports the untested list and fails only on malformed test names until Gate 4, then fails on any untested P0 criterion.

### Q27. Who builds the iot-client mock wrapper?

- BP 2 interfaces: "`@kohra/iot-client` | ... | Mock until ready: A thin wrapper over mqtt.js pointed at local aedes, with the same function names".
- Not assigned to S-02 or S-05.
- **Proposal to confirm:** S-02 ships `@kohra/iot-client` with its final API and a `local` mode (plain WebSocket to aedes, no Cognito); S-05 adds Cognito and SigV4 behind the same API. Muhir never changes imports.

### Q28. Tones and the proximity beep

- PRD 7.4 defines the tones (Amber two falling notes 300 ms, Red rising two tones twice 600 ms, Red+ three pulses 900 ms, Clear soft rising third, Fault low double beep, 1 kHz 80 ms click, single soft tick for Advice). TD 12.5: "tones and the proximity beep are short clips too".
- Polly makes only voice. How the tone clips are produced is not stated (generated by a script, for example).

---

## Low

### Q29. Payload size: "under 1 KB" vs TileState

- TD 5: "every payload is versioned JSON under 1 KB".
- TD 5: TileState is "about 400 bytes per cluster"; TD 18.2 "Message size ... Under 5 KB".
- Should the schema enforce a size limit, and which?

### Q30. HTTP API per-user throttling (Muhir's stack)

- TD 6: "console routes 20 per second per user".
- API Gateway HTTP APIs support stage and route throttling, not per-user (usage plans are REST-API only). Kickoff rule 5 requires HTTP APIs.

### Q31. Visibility API `level` values and `worst3h`

- TD 6 response: `{ cell, now: { vis, level, at }, outlook: [{ t, vis, level }], worst3h: { level, from, to }, source }`. FR-SPD-07 (P1) names IMD levels shallow, moderate, dense, very dense; no value is given for visibility above 1,000 m. `worst3h` feeds the P1 banner (TD 6). Build `worst3h` in P0 because the API shape includes it, or leave it for P1?

### Q32. Priority of Fault and Clear lines

- FR-ALR-07: "Red+ > Red > Amber > safe-speed advice > status lines." Fault and Clear are alert levels (FR-ALR-01) but are not placed; are Fault lines "status lines"?

### Q33. `home` when `ref` is a fast-path `hz`

- TD 5: "`home` is the home tile: the tile of the cluster that `ref` names, or the phone's current tile when `ref` is null." When `ref` is an `hz` (cluster not yet known), presumably `home` is that event's `home`; please confirm.

### Q34. Sweeper only checks two minute buckets

- TD 10.7: "queries `byExpiry` for the current and previous minute buckets". A cluster whose bucket is missed (Sweeper outage over 2 minutes) is never swept by the Sweeper; the Hazard Service catches it only when that tile gets another event. Acceptable?

### Q35. `warnedBy` size

- TD 10.2: `warnedBy` "capped at 10,000"; TD 7 note: "a cluster of 200 members stays far below the 400 KB item limit". 10,000 hashed IDs at 32 hex characters is about 320 KB plus members. The hash must be short (for example 8 to 12 bytes) to stay under 400 KB; any objection?

### Q36. Team markers in clusters

- TD 10.2: "Find the cluster ... else open a new cluster with ID `C-{hz}`"; "TEAM_ON | As a beacon, with kind TEAM, keyed by the marker `id`". A ResponderEvent has `id`, not `hz` (TD 5). Presumably `C-{id}`; confirm. Also the `road` shape and `note` in ResponderEvent are not specified (assumed the Event `road` shape and a free-text string).

### Q37. Where does the road-tile zod schema live?

- TD 7 defines the tile format; BP 4 M-01: "Tiles ... validate against the schema". Producer is Muhir (BP 2); consumers include Shreyas's simulator and relevance tests. In `contracts` (both approve) or in `tiles-builder`?

### Q38. Stage file keys

- TD 12.6 and BP 3 step 8 list the contents ("region, identity pool ID, IoT ATS endpoint, user pool and client IDs, web origin, whether test areas and simulation are on") but not the JSON key names. S-01/S-02 will propose names; confirm or edit.

### Q39. Two phones in one vehicle upgrade a gradual stop

- EC-07: "Two phones in one vehicle | Both hazards fall in one place: one alert." TD 10.3: "if lvl == AMBER and some live STOPPED is gradual and devices >= 2: lvl = RED". Two phones in one gently stopped vehicle therefore give Red, not Amber (EC-05). Accept as designed?

---

## What I checked and found consistent

- Lead-time arithmetic: 80 km/h Car Red = 22.2 m/s × 25 s = 556 m; 60 km/h = 417 m (FR-RLY-07, BP 7 Gate 1, BP 8 F10).
- Safe-speed table in PRD 13 for all three profiles at 15, 25, 50, 100 m, and FR-SPD-02's 24.7 km/h example.
- Stopping distance at 80 km/h ≈ 83 m (PRD 1, PRD 13).
- Clip count: 20 single P0 lines + 25 variants (5 + 5 + 15) = 45 per language; 8 P1 clips (PRD 7.3, BP 4 S-12).
- Field scripts: F1 at 25 km/h gives Red at the 200 m minimum; F7 Red+ at the 400 m minimum (BP 8, FR-RLY-07).
- Topic suffix `topic(4)` of `kohra/v1/evt/{gh5}` is the tile (TD 5).
- Five rules counted consistently (TD 2, TD 4, TD 5, BP 4 S-04); Kinesis 2 shards consistent (TD 15.1, TD 19.2); log retention 14 days consistent (TD 16.1, TD 17.2).
- Sweeper cadence: 1-minute schedule, 4 loops 15 s apart = checks across 45 s (TD 4 S3, TD 10.7).
- Severity table (PRD 6.4) matches `levelOf` (TD 10.3) including the gradual upgrade and slow-traffic stage.
- Ownership in TD 3 matches BP 2 and the kickoff list of Muhir's modules.
- CloudFront PriceClass_200 includes India (kickoff rule 5).

(Decisions are in the table at the top of this file.)
