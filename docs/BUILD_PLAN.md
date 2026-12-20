# KOHRA: Build and Demo Plan

Dec 17, 2026 · @Shreyas

Shreyas and Muhir, working remotely from different cities, build KOHRA’s P0 from Thursday 11 PM (re-planned after the design review; all times below assume that start) to the submission deadline on Dec 20, 2026 at 23:59 IST, then P1 in order if time remains. Build first: the demo video and submission sections at the end wait until the build passes Gate 4.

## 1. How we work

Two people in different cities finish the backend services, a console, a simulator and a web app in three and a half days only if neither ever waits for the other: contracts are frozen first, each builds against a mock of the other, the shared `dev` stage is always up, and the pieces meet at fixed gates on a video call.

1. **Contracts first (by Friday 11 AM).** Shreyas writes `packages/core/contracts` from Technical Design section 5: topic names, zod schemas for every message, the configuration file with the defaults of TD section 22. Muhir reviews it; after Gate 0 it changes only with both approving, in a pull request titled `contracts:`.
2. **Mocks on both sides.** Until `dev` is live, Muhir runs the driver app against `pnpm mock`, which Shreyas ships with the contracts: a local MQTT broker (aedes, over WebSocket) plus `tools/fake-hazards`, which publishes hazard and tile-state messages straight from the contracts. Shreyas develops the services against simulator virtual devices acting as phones. Muhir builds the Incident Service against `tools/sample-domain-events`, which puts sample domain events on the bus. Neither blocks on the other.
3. **Stages.** `dev` is shared and redeployed by CI on every merge to main; both apps and every test talk to it, so main must stay deployable. Risky infrastructure changes can be tried first in an optional personal sandbox (`sbx-shreyas`, `sbx-muhir`). `demo` is deployed only for gates and judging.
4. **One call room, three check-ins.** A voice room (Meet or Discord) stays open during overlapping hours. Check-ins at 9 AM, 2 PM and 9 PM, five minutes each: done, next, blocked. Anything blocked for more than 30 minutes is raised at once.
5. **Small, green commits.** Trunk-based: short branches, CI must pass, main always deployable. Every commit is after 8 AM on 17 December (the rules check repo history).
6. **Definition of done** for any task: code, tests named after the requirement IDs, merged so CI deploys it to `dev`, and the acceptance criterion checked on a real phone or in the console.
7. **AI coding tools.** Every task starts from its build brief (section 4) plus the doc sections the brief names, given to Cursor or Claude Code. The repo’s `AGENTS.md` (section 10) holds the rules every agent follows. A human reviews every change to contracts, IAM policies or IoT rules before it merges.
8. **P0 only until Gate 4.** Nothing from P1 or P2 (PRD section 10) is started before Gate 4 passes; P1 then follows the PRD order.
9. **Gates are joint.** At each gate both join the call, deploy, and run the gate’s checklist together with screens shared (section 7). A failed gate triggers the fallback in section 9, not a debate.
10. **Sleep and daylight.** Each engineer sleeps at least 6 hours a night; field tests happen only in daylight.
11. **Write it down as you go.** The README keeps the run instructions, the simulator parameters and the list of AI coding tools used (a submission requirement).

## 2. Work split

The split is 50-50 by effort, by our estimate, and P0 fills the time to Gate 4. Each of you owns a full path from the phone to AWS, so both build cloud services and both build the app. Shreyas owns **relay and warn**: the AWS foundation, messaging, the Hazard and Visibility Services, and the phone’s side that receives hazards, decides relevance and speaks. Muhir owns **sense and respond**: the phone’s sensing, estimation, detection and map matching, the app’s shell and screens, SOS, and the responder side in AWS. This matches the ownership in TD section 3.

|  | Shreyas: relay and warn | Muhir: sense and respond |
| --- | --- | --- |
| AWS | Account, budgets, IAM (including Muhir’s deploy access), CDK foundation and CI, Cognito, the 5 IoT rules, Kinesis, Hazard Service, Sweeper, Visibility Service, CloudFront hosting, CloudWatch | Incident Service (EventBridge, Lambda, DynamoDB, API Gateway with a Cognito JWT authorizer), iot-attach, Responder Console (Cognito sign-in, Amazon Location map, emergency-team marker), deployed with CDK |
| Phone | `@kohra/iot-client`, messaging and outbox, hazard cache and offline alerts, network fault lines, relevance and place merging, alert scheduler, safe speed and Fog Mode, audio engine and Polly clips | Stillness test, mount calibration, speed filter, greedy map matcher and look-ahead path, stop context, detectors and test areas, app shell and Start sequence, GPS fault lines, screens, crash report and SOS, route replay, trace recorder, debug overlay |
| Shared code | `core/contracts` (drafts), `core/severity`, `core/cluster`, `core/relevance`, `core/physics` | `core/estimate`, `core/detect`, `core/match`, `tiles-builder` |
| Data | Stage files (`stages/*.json`) | `data/areas.json`, `data/test-areas.json`, `data/stop-overrides.json` |
| Tools | Simulator, `tools/fake-hazards` with `pnpm mock`, `tools/sample-domain-events`, `tools/smoke`, `tools/create-responder` | `tools/replay-report` |

**P1 owners, after Gate 4, in the PRD section 10 order:** (1) hidden Markov model matcher: Muhir; (2) automatic crash detection: Muhir; (3) pass-through, quarantine, false-alert rate and the Prankster scenario: Shreyas, with Muhir adding the PASS\_THROUGH detector; (4) fog outlook banner: Shreyas; (5) dead reckoning: Muhir; (6) two-wheeler profile: Muhir; (7) incident actions and responder email: Muhir, with Shreyas adding the Emergency team scenario; (8) people-on-road button: Muhir; (9) test alerts and alert history: Shreyas; (10) reset ID: Shreyas; delete my data endpoint: Muhir.

**Shared:** `core/contracts` (both approve changes), field tests (section 8), the `demo` stage, the README and the writeup.

**Interfaces that let you work in parallel**

| Interface | Defined in | Producer | Consumer | Mock until ready |
| --- | --- | --- | --- | --- |
| MQTT topics and message schemas | TD section 5; `core/contracts` | Shreyas | Both | `pnpm mock`: aedes plus `tools/fake-hazards` (for Muhir); simulator virtual devices (for Shreyas) |
| `@kohra/iot-client` | TD section 12.4 | Shreyas | Muhir’s app code, console, simulator | A thin wrapper over mqtt.js pointed at local aedes, with the same function names |
| Severity function `levelOf` | TD section 10.3; `core/severity` | Shreyas | Muhir (beacon screen), Shreyas (alerts, Hazard Service) | The table in PRD section 6.4, hard-coded in one test helper |
| Detector output: `engine.emit(event)` | TD sections 8.3 to 8.6 | Muhir | Shreyas (outbox, publish) | A developer “Simulate stop” button that emits a canned STOPPED |
| Speed estimate (`vEst`, `aEst`, still) | TD section 8.2 | Muhir | Shreyas (safe speed, relevance) | Raw GPS speed |
| Match result and look-ahead path | TD sections 9.1, 9.2 | Muhir | Shreyas (relevance) | A straight path along a hand-made tile |
| Road tile format | TD section 7 | Muhir | Shreyas (simulator), Muhir (console) | Hand-made tile JSON for one road |
| Responder events (TEAM\_ON, TEAM\_OFF) | TD sections 5, 13.1 | Muhir (console) | Shreyas (`kohra_revt` rule, Hazard Service), phones | A TEAM\_ON published from the IoT MQTT test client |
| Domain events on `kohra-bus` | TD section 10.6 | Shreyas (Hazard Service) | Muhir (Incident Service) | `tools/sample-domain-events` puts sample events on the bus |
| Visibility API | TD section 6 | Shreyas | Shreyas (Fog Mode, safe speed) | Static `visibility.json` |
| Stage config | `stages/<stage>.json` | Shreyas | Both | Local values pointing at aedes |
| Audio clips | PRD section 7.3; `apps/drive/public/audio` | Shreyas | Shreyas (audio engine), Muhir (screens play the coach lines through it) | Placeholder beeps with the real file names |

## 3. Setup runbook (hour zero)

Tonight, before any feature work; about an hour each, checked at Gate 0.

**Shreyas (about 75 minutes)**

1. **AWS account.** Sign in with an admin user, not the root user. Confirm the credits are applied (Billing, Credits). Use ap-south-1 (Mumbai) for everything. Create a monthly cost budget with alerts at US$10 and US$25 (TD section 17.3); in its options, leave credits out of the calculation so the alerts track real usage instead of staying at zero.
2. **Access for Muhir.** Enable IAM Identity Center. Create a user for yourself (AdministratorAccess) and one for Muhir with a permission set `KohraDeveloper`: the AWS managed PowerUserAccess with the permissions boundary in `docs/aws/kohra-developer-permission-boundary.json` (deny account close, budgets, Identity Center, IAM users/keys, and `sts:AssumeRole` on `kohra-github-deploy`); `sts:AssumeRole` on the CDK bootstrap roles (`arn:aws:iam::<account>:role/cdk-hnb659fds-*`) so he can CDK-deploy any stage (`dev`, `demo`, `sbx-muhir`); `iot:Connect`, `iot:Subscribe`, `iot:Receive` and `iot:Publish` for the IoT MQTT test client; `logs:StartQuery` and `logs:GetQueryResults`. GitHub: collaborator with PR + one approval on `main`. Details: `docs/aws/MUHIR_ONBOARDING.md`. Never share root credentials or access keys.
3. **Laptop.** `aws configure sso` (profile `kohra`); Node 22 LTS; `corepack enable` for pnpm; `npm i -g aws-cdk`. Add `esbuild` as a dev dependency so CDK bundles Lambdas without Docker.
4. **Bootstrap.** `cdk bootstrap aws://<account>/ap-south-1 --profile kohra`. Check the IoT endpoint is the ATS one: `aws iot describe-endpoint --endpoint-type iot:Data-ATS`. Look at the IoT Core quotas in Service Quotas (TD section 15.4).
5. **Repo.** The GitHub repo is `shreyasbs31/winter-hacks` (private until submission, then public); invite Muhir. The product, package and stack names stay KOHRA. Scaffold the monorepo (pnpm workspaces, Turborepo, TypeScript strict, Vitest, ESLint, Prettier) with the layout in TD section 3, plus `AGENTS.md` and `CLAUDE.md` from section 10. Every commit after 8 AM on 17 December.
6. **CI.** The Ci stack creates the GitHub OIDC provider and the deploy role; add `ci.yml` (lint, type-check, test, simulator smoke, synth, build) and `deploy-dev.yml` (on merge to main).
7. **Contracts and mock** (brief S-02), drafted tonight for Muhir to review in the morning: Gate 0.
8. **First deploy.** Identity, Messaging and Edge to `dev`; commit `stages/dev.json` with the region, identity pool ID, IoT ATS endpoint, user pool and client IDs, the web origin and the test-area and simulation switches (TD section 12.6). Public values only.

**Muhir (about 60 minutes)**

1. **Laptop.** Node 22 LTS, `corepack enable`, Git, Cursor or VS Code, `cloudflared` (Cloudflare quick tunnels need no account), AWS CLI v2 and `npm i -g aws-cdk`.
2. **AWS.** `aws configure sso` with the access portal link (profile `kohra`). Prove the deploy path by deploying an empty Incident stack to `sbx-muhir`.
3. **Repo.** Accept the invite, clone, `pnpm install`.
4. **Phone.** `pnpm --filter drive dev`, then `pnpm tunnel`, and open the printed `https://<random>.trycloudflare.com` address in iPhone Safari. HTTPS is required: location, motion, the wake lock and the service worker do not work over plain http or a LAN address. Set `server.allowedHosts: ['.trycloudflare.com']` in `vite.config.ts`, or Vite refuses the tunnel’s host name.
5. **Prove the platform first,** with a bare test page behind a Start button: location prompt, motion prompt, a clip that plays with the silent switch on, and the screen staying awake for 5 minutes. This is the riskiest unknown of the web approach, so it is part of Gate 0.
6. **Debugging without a Mac.** Safari’s Web Inspector for an iPhone needs a Mac, so add eruda behind `?debug=1` from the start.
7. **Areas.** In `data/areas.json`, add the four tile areas `manipal`, `nuh`, `yamuna` and `muhir-home` (a bounding box for his city). In `data/test-areas.json`, add two small boxes: the Manipal campus test road (Shreyas sends its coordinates) and one quiet road in his city. Create an empty `data/stop-overrides.json` for signals OpenStreetMap is missing on the test routes.

## 4. Build briefs (for Cursor and Claude Code)

Each brief is one piece of P0 work an AI coding agent can build end to end: give it the brief, paste in the doc sections it names, and ask for code plus tests named after the requirement IDs. The owner reviews the diff and runs the “done when” check before merging. TD means the Technical Design tab. P1 work gets its briefs only after Gate 4, from the PRD section 10 list.

**Shreyas’s briefs (relay and warn)**

| Brief | What to build | Feed the agent | Done when | Watch out for |
| --- | --- | --- | --- | --- |
| S-01 Repo and CI | Monorepo scaffold, `AGENTS.md`, GitHub Actions (ci, deploy-dev, deploy-demo) with OIDC, `tools/traceability` (reports untested acceptance criteria; fails CI only for untested P0 criteria from Gate 4) | TD 3, 15.3; this plan, section 10 | A pull request runs lint, types, tests and synth (the 3-seed simulator smoke joins when S-15 exists); a merge deploys `dev` and runs `tools/smoke` (once S-04 exists) | `esbuild` as a dev dependency, or CDK falls back to Docker |
| S-02 Contracts and mock | `packages/core/contracts`: topic builders, zod schemas for every message (Event as a union on `type`, TD 5), domain-event details (TD 10.6), configuration defaults; `@kohra/iot-client` with its final API and a local mode; `pnpm mock` (aedes plus `tools/fake-hazards`) | TD 5, 10.6, 12.4, 22 | Every example payload in TD 5 parses; topic builders match the topics table; `pnpm mock` serves valid hazard and tile-state messages | Events carry `hz`, `seq`, `home` and `ref`, never an event ID; nothing a follower receives carries a device ID |
| S-03 Identity and access | Cognito identity pool (unauthenticated drivers, authenticated responders), user pool with groups responders and admins, IAM roles, console IoT policy, simulator role; Muhir’s `KohraDeveloper` permission set; `tools/create-responder` | TD 4 (S1), 15.1, 15.4, 16 | A browser connects and publishes on its own topics; connecting as another client ID fails; `tools/create-responder` makes an account that signs in; Muhir deploys to `sbx-muhir` | Unauthenticated identities get rights from the IAM role only; the policy ties the client ID to the identity ID |
| S-04 Messaging | Kinesis stream `kohra-events` (2 shards) and the 5 IoT rules: `kohra_evt_fast`, `kohra_evt_stream`, `kohra_evt_state`, `kohra_ack`, `kohra_revt` | TD 4 (S1), 5 | `tools/smoke`: a synthetic STOPPED appears on the hz topic within 3 s and reaches the stream (the state topic follows with S-07); a TEAM\_ON appears on its tile’s hz topic with no device ID | Basic Ingest needs `$aws/rules/<rule>` topic ARNs; rule SQL version 2016-03-23; partition key `${home}`; the device ID only from `clientid()`; a retained publish needs `iot:RetainPublish` |
| S-05 iot-client | The AWS mode of `packages/iot-client` (Cognito credentials, SigV4-signed WebSocket) behind the API S-02 shipped, for browser and Node | TD 12.4 | Connects from iPhone Safari, desktop Chrome and Node; still connected after a 2-hour soak with forced reconnects | Token appended after signing; service `iotdevicegateway`; re-sign in `transformWsUrl` |
| S-06 Severity, clusters, physics | `core/severity` (`levelOf`), `core/cluster` (merging, head and tail, slow-traffic stage, lifecycle, expiry), `core/physics` (stopping distance, safe speed) | TD 9.5, 10.2 to 10.4, 21; PRD 6.4, 6.5, 6.11 | The severity test vectors from the PRD 6.4 table pass; the property invariants of TD 21 for clusters, tails and expiry pass | One function for phone and cloud; a gradual stop is upgraded to Red only with 2 or more distinct devices |
| S-07 Hazard Service | Kinesis consumer per home tile: validation, rate limit, events applied with `core/cluster`, idempotent upserts, warned counts, retained tile state (with `hzs` and `cleared`), domain events, `AlertLatencyMs` from acknowledgements | TD 4 (S2), 7, 10.1 to 10.6, 17.1 | Replaying a batch twice changes nothing; in the simulator the tail moves back within 3 s; state path p95 ≤ 2 s | Retained publish at most once per second per tile; conditional writes; latency from fast-path acknowledgements only |
| S-08 Sweeper | Scheduled expiry and republish of affected tiles | TD 10.7 | A hard-brake cluster expires within 90 s plus 15 s; a stopped cluster with no heartbeat within 10 minutes plus 15 s | Schedules run at most once a minute, so loop every 15 s inside |
| S-09 Visibility | Batched Open-Meteo refresh, cache, `/api/v1/visibility` and `/api/v1/time` | TD 4 (S5), 6 | Visibility answers from cache; one upstream call per refresh batch; the time API returns server time; both load through CloudFront once `visibilityApiDomain` is set | Open-Meteo is free for non-commercial use only |
| S-10 Edge and hosting | S3, CloudFront behaviours and functions, cache headers | TD 6, 12.6, 15.1 | The driver app, the console and a tile load from one CloudFront domain; the API behaviours are added when S-09 and M-09 set their domains in the stage file | Missing tiles must stay 404; `index.html` and the service worker no-cache |
| S-11 Observability | Dashboard, alarms, budgets | TD 17 | p50 and p95 latency visible during a simulator run; a test alarm emails | Latency is the acknowledgement’s play time minus the event time, both on corrected clocks (TD 8.8) |
| S-12 Audio | Polly clips and the audio engine | PRD 7.3; TD 12.5 | 45 P0 clips per language (90 in all), named by clip ID; plays with the silent switch on; no two lines overlap; a missing clip falls back to speech | `navigator.audioSession.type = 'playback'`; HTML audio fallback |
| S-13 Phone messaging | `@kohra/iot-client` wiring, outbox, subscriptions to the 9 tiles, hazard cache, offline alerts, network fault lines | TD 12.4, 14.1; PRD 6.12 | F8 passes | Outbox in IndexedDB; held hazards older than 5 minutes play as Amber “earlier report”, older than 10 minutes are dropped |
| S-14 Relevance and alerts | `core/relevance` (path test, distance window, approaching only, low-speed roads), place merging, alert scheduler, acknowledgements, safe speed, Fog Mode and advice | TD 9.3 to 9.5; PRD 6.4, 6.6, 6.7 | Route replay at 80 km/h: the red alert starts at 556 m; the opposite carriageway and a stacked road stay silent; a fast-path hazard and its cluster give one alert | Fog Mode changes advice only, never which hazards alert; no spoken distances while GPS is degraded |
| S-15 Simulator | IDM traffic, virtual devices, live and batch modes, scenarios `replay-nuh`, `city-red-lights`, `two-way-road` | TD 13.2; PRD 6.16 | The batch table for 5 adoption levels by 20 seeds; a live run visible on the console | Virtual devices use `@kohra/core` and `@kohra/iot-client`, never their own copies |

**Muhir’s briefs (sense and respond)**

| Brief | What to build | Feed the agent | Done when | Watch out for |
| --- | --- | --- | --- | --- |
| M-01 Tiles builder | Overpass to geohash-5 tiles for each area in `data/areas.json`, with `data/stop-overrides.json` applied | TD 4 (S6), 7, 15.4; PRD FR-CTX-01, FR-CTX-04 | Tiles for `manipal`, `nuh`, `yamuna` and `muhir-home` validate against the schema; overrides appear in the tile marked as overrides | One Overpass query per area, raw responses cached in `data/raw`; keep layer, bridge, tunnel and oneway |
| M-02 Estimation | Stillness test, mount calibration, speed Kalman filter, GPS jump rejection | TD 8.1, 8.2; PRD FR-DET-01, FR-ONB-05 | A parked phone with drifting GPS stays at 0 km/h; a one-fix GPS jump of 30 km/h is rejected | Axis signs differ between browsers, so never assume them |
| M-03 Map matching | Greedy matcher, look-ahead path, stop context | TD 8.5, 9.1, 9.2; PRD FR-CTX-02 to 05 | The FR-CTX-02 drive is at least 95% correct; a flyover trace never changes layer; F4 stops are all expected | Bounded Dijkstra for route distances; cost weights from config; the HMM matcher is P1 unless the greedy one misses at Gate 3 |
| M-04 Detectors | Stop state machine with the wait set by road class, hard brake (mount and no-mount rules), queue join and position, heartbeat, resume, Report crash event, flags, test areas | TD 8.3, 8.4, 8.6; PRD FR-DET-02 to 09, FR-SIM-10 | Replay tests for each detector; a motorway stop is raised within 4 s; F4 produces no event; inside a test box TEST AREA shows and events carry `flags.test` | Detectors read only the estimators’ outputs, never raw sensors |
| M-05 App shell and adapters | Store, engine, every adapter in TD 12.1, Start sequence, lifecycle and paused line, GPS fault lines, service worker, one-tab lock, Resume | TD 12.1 to 12.3, 12.6; PRD FR-ONB-03, 04, FR-RES-01, FR-WEB-01 to 06 | One tap on a fresh iPhone grants all four; switching apps and back retakes the wake lock and plays the paused line | Permission calls before any await |
| M-06 Screens | Onboarding and consent, settings, profiles (Car, Heavy), language, privacy screen, Drive screen, alert screen, beacon coach lines and warned count | PRD 7.1, FR-ONB, FR-SET-01 to 04, FR-PRF-01 to 03, FR-SLF-01 to 04, FR-ALR-06 | First run to Drive Mode in under a minute; taps above 10 km/h ignored | Contacts typed in, at most 3 |
| M-07 Crash report and SOS | Report crash button, Are you OK, SOS screen, `tel:` and `sms:` links, Web Share | PRD FR-DET-07, FR-SOS-01 to 05, FR-SOS-08 | F7 passes on an iPhone | The SMS body goes after `&body=` on iOS and `?body=` on Android |
| M-08 Replay and debug tools | Route replay, trace recorder, debug overlay, eruda, the developer Simulate stop and Simulate resume buttons, `tools/replay-report` | PRD FR-SIM-09; TD 12.7, 21 | Every desk test in section 8 runs from route replay; `tools/replay-report` lists every event a recorded drive would have sent | Everything replay publishes carries `flags.sim` |
| M-09 Incident Service | EventBridge consumer, incidents table, HTTP API with JWT authorizer (clusters, incidents, metrics), iot-attach | TD 4 (S4), 6, 10.6; PRD FR-SOS-06, 07, FR-CON-01 | F7: the incident appears unconfirmed, then confirmed; I’m OK cancels it; a repeated CrashReported opens no second incident | Incident keys `I-{hz}` and `P-{clusterId}` with a conditional create |
| M-10 Responder Console | Sign-in, live map with queue lines, incidents, metrics, Simulator page, emergency-team marker (TEAM\_ON, TEAM\_OFF) | TD 13.1; PRD FR-CON-01 to 06, FR-QUE-06 | During a simulator run the map shows a queue line growing back; F11 passes | API key restricted to the CloudFront domain; the marker snaps to a way with `@kohra/core/match` |

## 5. Timeline

P0 must be complete by Sunday noon (Gate 4), leaving Sunday afternoon for the demo build, filming and a 9 PM submission with three hours of buffer; the P1 extras will most likely not fit.

*Chart: Six gates lead to the Sunday 9 PM submission (Build timeline · work streams and gates, Thu 11 PM to Sun 9 PM)*

Field tests are daylight windows only (Saturday 3 to 5:30 PM, Sunday 7 to 10 AM); the bar spans the nights between them. Gate checklists are in section 7.

## 6. Day-by-day tasks

Each day ends at a gate; tick tasks as they finish, and anything unticked at a gate goes to the fallback table in section 9. Brief IDs refer to section 4. Route replay (M-08) comes early because most features are tested with it at a desk.

### Thursday 17 Dec, 11 PM to 3 AM

**Shreyas**

- [ ] Setup runbook (section 3), Muhir’s AWS access first
- [ ] S-01 repo, `AGENTS.md`, CI
- [ ] S-02 contracts and `pnpm mock`, drafted for Muhir’s review in the morning
- [ ] S-03, S-04, S-10: Identity, Messaging and Edge on `dev`; `stages/dev.json` committed

**Muhir**

- [ ] Setup runbook (section 3); the platform test page proven on his iPhone
- [ ] M-01 tiles builder started; a hand-made tile for one road until then
- [ ] M-02 first pass: stillness test and mount calibration, with tests

### Friday 18 Dec

**Shreyas**

- [ ] Contracts merged after Muhir’s review (Gate 0, 11 AM)
- [ ] S-05 `@kohra/iot-client`, tested from iPhone Safari against `dev`, by 2 PM so Muhir can leave the mock
- [ ] S-06 severity, clusters and physics, with the severity test vectors
- [ ] S-07 Hazard Service v1: decode, apply events per home tile, idempotent upserts, retained tile state; `tools/smoke`
- [ ] S-12 Polly clips committed; audio engine
- [ ] S-13 phone messaging: outbox, subscriptions, hazard cache
- [ ] S-14 first pass: relevance on the look-ahead path, place merging and the alert scheduler (Gate 1)
- [ ] S-15 simulator skeleton: one virtual device connects, publishes, subscribes

**Muhir**

- [ ] Review the contracts; an empty Incident stack deployed to `sbx-muhir` (Gate 0)
- [ ] M-01 tiles for `manipal`, `nuh`, `yamuna` and `muhir-home`, with the stop overrides
- [ ] M-02 speed Kalman filter, with replay tests
- [ ] M-03 greedy matcher, look-ahead path and stop context
- [ ] M-05 app shell: Start sequence, adapters, wake lock, lifecycle, one-tab lock, Resume
- [ ] M-08 route replay, debug overlay, eruda; the developer Simulate stop and Simulate resume buttons (Gate 1)

**Gate 1** (11 PM, on the call): Muhir’s iPhone replays a Manipal road and taps Simulate stop; Shreyas’s iPhone, replaying the same road toward it at 60 km/h from 400 m behind (inside the 417 m red window), speaks the red alert with the right distance; a laptop tab replaying the opposite carriageway stays silent; the latency shows in CloudWatch.

### Saturday 19 Dec

**Shreyas**

- [ ] S-07 Hazard Service v2: validation, rate limit, queue tails, levels from `levelOf`, slow-traffic stage, lifecycle, warned counts, domain events, latency metric (Gate 2, 11 AM)
- [ ] S-08 Sweeper; S-11 dashboard, alarms and budgets
- [ ] S-09 Visibility Service; S-14 safe speed, Fog Mode and advice
- [ ] S-13 offline alerts and spoken network faults
- [ ] Field test 1 in Manipal, daylight (3 to 5:30 PM), as the real phone, with Muhir running virtual cars (section 8)
- [ ] S-15 traffic model; Replay Nuh in batch mode

**Muhir**

- [ ] M-04 detectors and test areas, with replay tests
- [ ] M-07 crash report and SOS
- [ ] M-06 screens: onboarding and consent, settings, profiles, language, privacy, alert screen, beacon coach lines
- [ ] Trace recorder; Field test 1 in his city, daylight (3 to 5:30 PM), with Shreyas running virtual cars

**Gate 2** (11 AM) and **Gate 3** (6 PM): checklists in section 7.

**Saturday evening**

- [ ] Shreyas: S-15 live mode started from the console; batch results, 20 seeds per adoption level; responder accounts with `tools/create-responder`; deploy `demo` from main; smoke test
- [ ] Muhir: M-09 Incident Service, HTTP API and iot-attach (sample events until Hazard v2 emits real ones); M-10 console (sign-in, live map, incidents, metrics, emergency-team marker, Simulator page)
- [ ] Muhir, only if the greedy matcher missed FR-CTX-02 at Gate 3: the HMM matcher (FR-CTX-07), with Shreyas taking over any unfinished console work
- [ ] Both: fix everything Field test 1 found; Muhir runs `tools/replay-report` on the Field test 1 traces

### Sunday 20 Dec

- [ ] Both: Field test 2 in daylight (7 to 10 AM), the full script F1 to F11 in both cities, including the 30-minute red-light silence drive (F9)
- [ ] Both: fix what it found; Gate 4 at noon: every P0 acceptance criterion passes
- [ ] Muhir: `tools/replay-report` output for the field traces and any threshold change committed in config with that evidence; README with run instructions, simulator parameters and the AI tools list
- [ ] Shreyas: `demo` redeployed from main; smoke test green (Gate 5, 3 PM)
- [ ] Both: demo video and writeup, 3 to 8 PM (sections 11 and 12)
- [ ] Both: submit by 9 PM; open the video link in a signed-out browser; keep 23:59 as buffer only
- [ ] Only if Gate 4 passes early: P1 in the PRD section 10 order, with the owners in section 2

## 7. Integration gates and mocks

There are seven gates; both engineers run each gate’s checklist together on the call with screens shared, on the `dev` stage until Gate 4 and on `demo` after it, and a gate passes only when every line passes.

| Gate | Target time | Must be true | Proves |
| --- | --- | --- | --- |
| 0 Foundations | Fri 11 AM | Contracts merged; `pnpm mock` serves valid messages; Identity, Messaging and Edge on `dev`; `stages/dev.json` committed; Muhir’s iPhone opens the test page over the tunnel with location, motion, silent-switch audio and the wake lock working; Muhir has deployed an empty stack to `sbx-muhir` | Nobody is blocked |
| 1 Loop on a desk | Fri 11 PM | Simulate stop on one iPhone reaches the other as a spoken red alert with the right distance; a tab on the opposite carriageway stays silent; a parked phone’s filtered speed stays at 0; the severity test vectors pass in CI; latency visible in CloudWatch | The core promise (fast path) |
| 2 State path | Sat 11 AM | Retained tile state reaches a newly opened phone within 2 s; as simulated vehicles queue, the tail moves back and the level follows `levelOf`; a fast-path hazard and its cluster give one alert, not two; replaying a Kinesis batch twice changes nothing | Queue tails, one place, idempotency |
| 3 Field test 1 | Sat 6 PM | Scripts F1 to F4 pass in their remote form in both cities; no wrong-direction alerts; the greedy matcher is at least 95% correct on the FR-CTX-02 drive (if not, the HMM matcher is built before Gate 4, section 9); the crash report and SOS flow works in iPhone Safari | Real-world detection and relevance |
| 4 P0 complete | Sun noon | Every P0 acceptance criterion has a passing test or a checked field result, and the traceability script lists no untested P0 criterion (TD 21); F1 to F11 passed in Field test 2; any threshold change is in config with its `tools/replay-report` evidence | The build is done |
| 5 Demo ready | Sun 3 PM | `demo` deployed from main; end-to-end smoke green; field results written in `tests/field/` | Safe to film and to judge |
| 6 Submitted | Sun 9 PM | Video public or unlisted and opens signed-out; repo public; writeup complete | Done, with buffer |

**Mocks and tools that make the parallel work possible**

| Tool | Owner | Replaces | Used until |
| --- | --- | --- | --- |
| `pnpm mock`: aedes broker over WebSocket plus `tools/fake-hazards` (publishes hazard and tile-state messages from the contracts) | Shreyas | AWS IoT Core and the Hazard Service | `@kohra/iot-client` works against `dev` (Friday 2 PM) |
| Route replay mode in the app | Muhir | Driving | Always (desk tests, virtual cars in remote field tests) |
| Developer Simulate stop and Simulate resume buttons | Muhir | A real stopped car | Always (desk tests, Gate 1, F10) |
| Hand-made tile JSON for one road | Muhir | Tiles builder output | Tiles are built (Friday) |
| Raw GPS speed in place of the filtered speed | Muhir | `core/estimate` | The Kalman filter merges (Friday) |
| `tools/sample-domain-events` (CrashReported, PileupForming) | Shreyas | Hazard Service domain events | Hazard Service v2 (Saturday morning) |
| Static `visibility.json` | Shreyas | Visibility Service | Saturday |
| Placeholder beeps with the real clip names | Shreyas | Polly clips | Clips committed (Friday) |
| Simulator virtual devices | Shreyas | Real phones | Always (load, demo, virtual cars) |
| `tools/smoke` (publish a synthetic STOPPED, expect it on hz and state within 3 s) | Shreyas | Manual checking | Every deploy |

## 8. Test plan and field-test protocol

High-speed behaviour is tested with route replay and the simulator; real roads are used only at low speed to prove detection, relevance and audio in the physical world, under safety rules that are not negotiable.

**Remote form of every script.** Each script needs cars A, B and C on the same road, but the two of you are in different cities. So each script runs in one city with one real phone, and the other cars are virtual: the teammate in the other city runs route replay on the same road at the right offset (on his phone or a laptop tab), or the simulator places virtual devices there, all through the same `dev` cloud. Run every safety script twice: once with the real phone as the follower (it must hear the alert) and once as the leader (it must publish and become the beacon). A friend in the same city can be another real car by opening the link in their phone’s browser; there is nothing to install.

**Test settings.** Field scripts run inside the test boxes of `data/test-areas.json` (the Manipal campus test road and one quiet road in Muhir’s city). There every road is treated as secondary, a hard brake counts from 20 km/h and a stop counts after 15 km/h (PRD FR-SIM-10), so the scripts work at 30 km/h or less. The screen and the debug overlay show TEST AREA, events carry `flags.test`, and test areas exist only on the `dev` and `demo` stages. Hazard alerts play in every weather, so nothing needs to be faked for fog; Fog Mode matters only for the safe-speed and get-out lines, which are desk tests. F9 runs outside the test boxes with the normal thresholds. Footage filmed in a test area is labelled “test road”.

**Safety rules for every field test**

1. Daylight only, on a closed campus road, an empty lot or a quiet straight road at a low-traffic hour, with campus security informed.
2. Scripted manoeuvres stay at or below 30 km/h; anything faster is tested with route replay. F9 is ordinary driving within the speed limit.
3. The driver never touches a phone. Phones are mounted; a passenger operates them. The person filming stands off the road.
4. A crash is only ever reported with the Report crash button; nothing is hit or dropped (automatic crash detection is P1).
5. Firm braking (F6) only on a closed, empty road.
6. The 112 dial screen is opened, never dialled; SOS SMS goes only to a teammate.

**Field scripts**

| ID | Setup | Steps | Expected | Proves |
| --- | --- | --- | --- | --- |
| F1 Stop | A ahead, B 300 m behind, same road and direction | A brakes normally to a stop (not gently: a stop with peak deceleration under 2 m/s² is Amber by design) on a straight stretch away from junctions and waits 15 s; B approaches at 25 km/h and stops at least 50 m short of A | B hears the red alert at the 200 m bucket, then beeps; A hears the beacon line; the console shows a cluster with head A and tail B | FR-DET-02, FR-DET-04, FR-RLY-03, FR-RLY-06, FR-RLY-07, FR-ALR-01 to 04, FR-SLF-01 |
| F2 Opposite | C drives the other way past stopped A | Pass A | C stays silent | FR-RLY-06, FR-RLY-09 |
| F3 Clear | A stopped as a beacon; B has ended Drive Mode and 60 s have passed; C 800 m behind A | C approaches at 25 km/h; as soon as C hears the red alert, A drives off and stays above 20 km/h for 15 s | C hears “road clear” within 30 s of A moving off; the console shows the cluster cleared | FR-DET-06, FR-ALR-08, FR-TRU-03 |
| F4 Expected stops | A alone | Stop at a signal, a junction, a bus stop, a fuel station | No event (the debug overlay shows the reason) | FR-CTX-04, EC-01 |
| F5 Queue | A stopped, B stopped behind it, C 600 m back | C approaches at 25 km/h | C’s distance is to B (the tail), not A | FR-QUE-01 to 03, FR-DET-04 |
| F6 Hard brake | Closed road; A with a calibrated mount at 30 km/h; B 100 m behind at 25 km/h | A brakes firmly from 30 to about 10 km/h, then drives on | B hears the Amber braking alert | FR-DET-03, FR-RLY-04 |
| F7 Report crash and SOS | A stopped as a beacon; B 600 m back | A taps Report crash and confirms, then does not answer; B approaches at 25 km/h. Repeat with I’m OK | B hears the Red+ crash alert from about 400 m; A gets Are you OK, then SOS after 15 s; dial screen and SMS composer open; the console incident goes unconfirmed, then confirmed. With I’m OK the incident is cancelled | FR-DET-07, FR-SOS-01 to 07 |
| F8 Network loss | A stopped (hazard live); B 1 km away has received it (debug overlay) | B turns on airplane mode, drives on for 15 s, then approaches at 25 km/h | The held alert plays at the 200 m bucket; the network line plays after 10 s; “KOHRA is back” when airplane mode is off | FR-RES-02, FR-RES-03, FR-RES-06 |
| F9 Red-light silence | One car; the real phone plus any friends’ phones in it (just the link) | 30-minute drive through Manipal town signals, outside the test boxes | No STOPPED or HARD\_BRAKE event in `tools/replay-report` or on the console; zero alerts | Expected-stop silence metric; FR-CTX-04, FR-DET-02 |
| F10 Latency | A, B and C in route replay on the same Yamuna Expressway way, on 4G, in any city; A parked; B and C at 60 km/h starting 400 m behind A (inside the 417 m red window), restarted when they reach A | A taps Simulate stop and, once B and C have spoken, Simulate resume; 100 times | p50 and p95 of AlertLatencyMs from CloudWatch meet NFR-01 | NFR-01, FR-RLY-03 |
| F11 Emergency team | A responder signed in to the console (any city); B 600 m back on the test road | The responder places a marker on B’s road ahead of B, protecting B’s direction; B approaches at 25 km/h; then the responder removes it | B hears the emergency-team line at Red+ from about 400 m; after removal B hears “road clear” | FR-CON-04 |

**Desk tests with route replay (high speeds, no risk)**

- Yamuna Expressway tile at 80 km/h: the red alert starts at 556 m with the 500 m line, then 300, 200 and 100 m in order; the beep interval falls from 1,000 ms at 500 m to 250 ms at 100 m.
- Safe-speed advice with the visibility set to 25 m and replay at 60 km/h: the advice line plays after 10 s more than 10 km/h above safe speed, at most once every 3 minutes, never during an alert.
- Fog Mode does not gate alerts: with Fog Mode off, a stopped queue on the expressway still alerts Red and no advice plays; with the visibility set to 200 m, Fog Mode turns on and the advice plays when too fast.
- GPS gap of 25 s during replay: for the first 10 s alerts continue without spoken distances; then warnings pause and the strip shows GPS lost. “No GPS. Warnings are paused.” plays only if the gap lasts 30 s; “GPS is back” plays only if that Fault line played.
- Flyover tile: a hazard on the flyover never alerts the road below.
- Estimation: a parked phone whose GPS speed drifts up to 5 km/h keeps a filtered speed of 0; a one-fix GPS jump of 30 km/h is rejected.
- Stop timing: a motorway stop is raised within 4 s of the speed falling below 3 km/h, a primary-road stop after its 6 s wait, a tertiary-road stop after its 10 s wait; a stop on a residential road never is.
- Severity: a single gradual STOPPED stays Amber until a second device joins it, then turns Red; the phone code and the Hazard Service give the same level on every shared test vector.
- Test areas: inside a test box the screen shows TEST AREA and events carry `flags.test`; outside it, a braking from 25 km/h raises nothing.
- Two-way road: in the simulator’s two-way-road scenario only same-direction followers alert.
- Offline reload: with the network off, a reload offers Resume, opens Drive Mode, and a held hazard still alerts.
- Idempotency: replaying the same recorded batch into the Hazard Service twice leaves every table unchanged.

**Recording results.** Each run logs the debug overlay output and the CloudWatch latency for that window into `tests/field/<date>.md`, and the trace recorder’s drives go to `tools/traces` for `tools/replay-report`; any failed P0 criterion is fixed before new work starts.

## 9. Fallback decisions

Every risky piece has a deadline and a pre-agreed fallback, so a failure costs a feature, never the submission; when a deadline passes, take the fallback without debate and note it in the writeup’s limits.

| If this is not working | By | Then |
| --- | --- | --- |
| Safari platform test on Muhir’s iPhone (location, motion, silent-switch audio, wake lock) | Fri 11 AM (Gate 0) | Audio: HTML audio elements instead of Web Audio. Wake lock: the looping-video fallback plus Auto-Lock set to Never. Motion denied or broken: Drive Mode runs on GPS alone (`noMotion`), hard braking uses the speed-only rule, stops are still detected; stated in the limits |
| Cloudflare tunnel to the phone | Fri 11 AM | ngrok instead; or merge to main and test the CI-deployed `dev` build |
| `@kohra/iot-client` connecting from Safari | Fri 4 PM | Check in order: token appended after the signature, service name `iotdevicegateway`, client ID equal to the identity ID, the role policy, the phone’s clock. Then switch to Amplify PubSub in the browser |
| Tiles builder (Overpass) | Fri 6 PM | Hand-draw the demo roads (Manipal test road, Nuh replay stretch, one road in Muhir’s city) as tile JSON; full builder later |
| Kinesis to Hazard Service | Sat 11 AM (Gate 2) | The stream rule invokes the Hazard Lambda directly with reserved concurrency 1, so events are applied one at a time; the upserts and `seq` checks are already idempotent, so nothing else changes |
| Kalman filter or stillness test misbehaving on real phones | Sat 6 PM | Detectors read GPS speed smoothed over 3 s; hard braking uses the speed-only rule; note it in the limits |
| Greedy matcher below 95% on the FR-CTX-02 drive | Sat 6 PM (Gate 3) | Muhir builds the HMM matcher (PRD FR-CTX-07) behind the same interface before Gate 4; Shreyas takes over unfinished console work. If the HMM is not ready by Sun 10 AM, keep the greedy matcher and test and film only on roads where it is verified |
| Wrong-direction or parallel-road alerts in Field test 1 | Sat 6 PM (Gate 3) | Tighten the path test to 20 m lateral and the follower minimum to 20 km/h in config; test and film on roads where it is verified; note the limit |
| P0 behind at Gate 3 | Sat 6 PM | Cut in this order until on track, each noted as a limit: forecast visibility (the driver’s visibility setting stays), the console metrics panel (the CloudWatch dashboard stays), simulator live mode (batch results stay), the emergency-team marker, the Heavy profile |
| Console map with Amazon Location | Sat 9 PM | Plain MapLibre canvas with the road geometry from our own tiles; keep the rest of the console |
| Simulator live mode | Sun 10 AM | Record a good live run; show batch results; label both |
| Any alert in F9, or an unexpected-stop event at a known signal | Sun noon | Add the missing signals to `data/stop-overrides.json`, raise the wait for the affected road class in config with the `tools/replay-report` evidence, rerun F9; report the result honestly |
| Latency p95 above 2 s | Sun noon | Confirm every resource is in ap-south-1, the fast rule is the one delivering (not the state path), and the phones’ clock offsets are applied; report the measured value |
| Gate 4 missed (P0 incomplete) | Sun noon | Keep cutting in the Gate 3 order; film only what passes |
| Video edit running late | Sun 7 PM | Ship storyboard v1 with fewer cuts; submit at 9 PM regardless |

**Never cut:** the fast path, the one severity rule, relevance on the look-ahead path (including opposite-direction silence), the spoken alert with countdown, queue-tail tracking, the Report crash and SOS flow, spoken fault messages, and the Replay Nuh simulation with honest labels.

## 10. Repo instructions for AI coding tools

Put the text below in `AGENTS.md` at the repo root (Cursor reads it) and add a `CLAUDE.md` holding the single line `@AGENTS.md` (Claude Code reads it and follows the import), so both tools work to the same rules.

```
# KOHRA: rules for AI coding agents

KOHRA warns drivers about stopped, braking and crashed vehicles ahead, built for fog.
Phones detect and warn; AWS relays and remembers. The docs (PRD, Technical Design,
Build and Demo Plan) are the source of truth: if code and docs disagree, stop and ask.
Build P0 only until Gate 4; then P1 in the PRD section 10 order; never build P2.

## Layout
packages/core/contracts  topics, zod schemas, config defaults (TD 22); changes need both owners
packages/core/estimate   stillness test, mount calibration, speed filter (TD 8.2)
packages/core/detect     stop state machine, hard brake, queue, heartbeat, resume, crash report (TD 8.3 to 8.6)
packages/core/match      greedy matcher (HMM in P1), look-ahead path, stop context (TD 8.5, 9.1, 9.2)
packages/core/relevance  path test, distance window, alert scheduler rules (TD 9.3, 9.4)
packages/core/severity   levelOf, the one severity function (TD 10.3)
packages/core/cluster    merging, head and tail, lifecycle, expiry (TD 10.2 to 10.4)
packages/core/physics    stopping distance, safe speed (TD 9.5)
packages/iot-client      the only code that talks to Cognito and AWS IoT
packages/tiles-builder   OpenStreetMap to road tiles
apps/drive               driver web app (React, Vite, PWA); browser APIs only behind adapters
apps/console  apps/simulator  services/*  infra (CDK)  tools  data  audio  stages

## Rules
- TypeScript strict, no any. Parse every incoming message with its zod schema.
- Topics, schemas and every threshold come from contracts and config; never hard-code them.
  A threshold changes only in config, with tools/replay-report evidence in the pull request.
- Levels come only from core/severity (levelOf), on the phone and in the cloud.
  No confidence scores, probabilities or trust weights.
- Detectors never read raw sensors or raw GPS speed; they read core/estimate.
- No per-event IDs. Events carry hz, seq, home and ref; every cloud write is an idempotent upsert.
- Units: metres, seconds and m/s inside; km/h only when shown to people.
- Test names start with the requirement ID they prove,
  for example 'FR-RLY-06 opposite carriageway stays silent'.
- Nothing a follower receives carries a device ID; only the stream rule adds it, from clientid().
- No machine-learned models in P0 or P1.
- flags.sim and flags.test exist only on the dev and demo stages.
- Region ap-south-1. No secrets in the repo; stages/*.json holds public IDs only.
- Browser code reaches sensors, audio, storage and network only through adapters (TD 12.1).
- In the Start handler, call permission APIs before any await (TD 12.3).
- No new dependency without one line in the pull request saying why.
- Core functions stay small and pure; side effects live in the engine and adapters.

## Commands
pnpm install, pnpm test, pnpm lint, pnpm typecheck
pnpm mock   (local aedes broker plus tools/fake-hazards, for work before dev is up)
pnpm --filter drive dev, then pnpm tunnel for an HTTPS address on the iPhone
pnpm --filter tiles-builder build --areas manipal,nuh,yamuna,muhir-home
pnpm --filter simulator batch --scenario replay-nuh --seeds 3
pnpm replay-report --traces tools/traces   (every event a recorded drive would have sent)
cdk deploy <Stack> -c stage=sbx-<your name>   (each owner deploys only his own stacks)

## Done means
Code, tests named by requirement ID, CI green, merged so CI deploys dev,
and the acceptance criterion checked on a phone or in the console.
```

## 11. Demo video (after the build)

Parked until the build passes Gate 4; nothing here blocks building. The judges see only this video, so it tells one story in 2 minutes 55 seconds: a real pileup, one driver at dawn, a warning that arrives in about a second, proof that it is built on AWS, and an honest simulation of what it would have prevented.

**Storyboard**

| Time | Picture | Sound | On-screen text |
| --- | --- | --- | --- |
| 0:00 to 0:12 | Black, slow fog texture | Wind, a distant horn | “16 Dec 2025, 4:30 AM. Yamuna Expressway, milestone 127. 13 dead.” then “The day before, Nuh: 18 vehicles in 15 minutes.” |
| 0:12 to 0:22 | Title card | Voiceover: “Only the first crash was unavoidable. Every other driver simply could not see what had stopped ahead.” | KOHRA: phones that stop fog pileups |
| 0:22 to 0:40 | Driver mounts a phone, taps Start; the status line shows Fog Mode on | “KOHRA chalu hai” | “Fog added in editing” (small, bottom corner) |
| 0:40 to 1:20 | Split screen: car A stops ahead; phone B behind goes red with a countdown; phone C on the other side stays green | “Saavdhaan! 300 meter aage gaadiyan ruki hain. Dheere kijiye.” then beeps; later “Aage raasta saaf hai” | Subtitles; “Opposite side: silent”; “Measured latency \<p50> s” (real number from CloudWatch) |
| 1:20 to 1:40 | Phone A: “You are a beacon, 3 vehicles warned”; Report crash; Are you OK; SOS screen; console incident appears | “Hazard light jalaiye”; crash prompt | “Followers warned before anyone dials” |
| 1:40 to 2:15 | Console: Replay Nuh, without and with KOHRA side by side; queue tail moving back; then the batch results table | Voiceover on what changes | “SIMULATED” badge throughout; “Simulation estimate, 20 runs per adoption level” |
| 2:15 to 2:40 | Architecture diagram, then quick real cuts: IoT Core MQTT test client showing an `hz` message, Kinesis, Lambda, DynamoDB items, the CloudWatch latency graph, CloudFront | Voiceover: fast path and state path in one sentence each | Service names as captions |
| 2:40 to 2:55 | Back to the car, phone green | “Kohra mein aankhein 15 metre dekhti hain. KOHRA 2 kilometre.” | Roadmap line: bus fleets, NHAI, warnings without network; team names; repository link |

**Production rules**

- No news footage or news photos (copyright); text cards only, with the sources listed in the video description.
- Every simulated element shows the SIMULATED badge; fog overlays are labelled; the latency number on screen is the real measured value.
- Hindi lines are subtitled in English; the voiceover is in English.
- AWS must be visible in the video itself, not only named (a rule).
- Phone footage: iOS screen recording (captures app audio) plus a second camera for the car shots; nobody films while driving.
- Export 1080p, under 2:58, upload to YouTube as unlisted, then open the link in a signed-out browser.

**Shot list** (filming session, Sunday 3 to 6 PM in daylight, plus clips recorded during the field tests)

- [ ] Mounting the phone and tapping Start, two angles
- [ ] F1 alert on phone B (screen recording) plus the exterior shot of car A stopped ahead
- [ ] Phone C passing silently on the other side
- [ ] “Road clear” as car A drives off
- [ ] Beacon screen with warned count; Report crash; Are you OK; SOS screen
- [ ] Console: incident appearing live; queue line growing in Replay Nuh live mode
- [ ] Console Simulator page with the results table
- [ ] AWS console screen recordings: IoT MQTT test client, Kinesis monitoring, Lambda logs, DynamoDB items, CloudWatch dashboard, CloudFront distribution
- [ ] Console: a responder placing an emergency-team marker and phone B hearing the emergency-team line (F11)
- [ ] Clean sound recording of every voice line for the edit

## 12. Submission checklist

Submit by 9 PM on Sunday, three hours before the deadline; every item below is checked by both engineers before the form is sent.

**Eligibility and rules**

- [ ] Every commit in the repository is dated after 8 AM on 17 December 2026 (no code written before the event)
- [ ] AWS is used and is visible in the video, not just named in the writeup
- [ ] The submission form’s required fields read on Day 1 (team members, any AWS Builder Center profile or student details asked for), so nothing is discovered at 9 PM

**Video**

- [ ] Under 3 minutes, on YouTube, public or unlisted
- [ ] Opens in a signed-out browser
- [ ] SIMULATED badges, fog labels and the real measured latency on screen
- [ ] Description lists the news sources behind the opening text cards

**Writeup**

- [ ] The problem, with the evidence (PRD section 1)
- [ ] What was built: the one loop, then the supporting features
- [ ] Where AWS fits: IoT Core rules (fast path), Kinesis and Lambda (state path), DynamoDB, EventBridge, Cognito, API Gateway, CloudFront and S3, Amazon Location Service, Polly, CloudWatch, CDK
- [ ] Measured results (latency p50 and p95, field-test outcomes) and simulation estimates, clearly separated
- [ ] List of AI coding tools used
- [ ] Honest limits: what is simulated, what needs adoption, what is roadmap

**Repository**

- [ ] Public; README with a one-paragraph pitch, architecture diagram, setup and run instructions, stage deployment, simulator parameters and results, AI tools list, OpenStreetMap attribution, licence
- [ ] No secrets committed (stage config holds only public IDs)
- [ ] CI green on `main`

**Demo environment**

- [ ] `demo` stage left running through judging, with budget alarms on
- [ ] Console reachable with a demo responder account if the form asks for access