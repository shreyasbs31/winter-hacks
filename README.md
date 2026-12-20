# KOHRA

**In fog your eyes see 15 metres. KOHRA sees 2 kilometres.**

KOHRA warns drivers about stopped, braking and crashed vehicles ahead. Each phone watches its own vehicle. AWS relays the event and remembers the place, so the driver behind hears it in time to slow down.

Built for [Winter Hacks](https://www.wemakedevs.org/aws/winter) (WeMakeDevs x AWS), 17 to 20 December 2026.

[![CI](https://github.com/shreyasbs31/winter-hacks/actions/workflows/ci.yml/badge.svg)](https://github.com/shreyasbs31/winter-hacks/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Built on AWS](https://img.shields.io/badge/built%20on-AWS-ff9900)](#where-aws-fits)
[![Region](https://img.shields.io/badge/region-ap--south--1-232f3e)](#where-aws-fits)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)](tsconfig.base.json)

|                            |                                                                  |
| -------------------------- | ---------------------------------------------------------------- |
| **Live Drive app** (phone) | https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com          |
| **Live Responder Console** | https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com/console/ |
| **Console sign-in**        | `judges@kohra.hackathon` / `KohraJudges!2026`                    |
| **Writeup**                | [docs/WRITEUP.md](docs/WRITEUP.md)                               |
| **Architecture**           | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                     |
| **Product requirements**   | [docs/PRD.md](docs/PRD.md)                                       |
| **Technical design**       | [docs/TECHNICAL_DESIGN.md](docs/TECHNICAL_DESIGN.md)             |
| **Run it locally**         | [docs/DEVELOP.md](docs/DEVELOP.md)                               |

CloudFront is the designated host for the apps, tiles and cached forecast. Account verification for CloudFront did not complete in time, so the live site is served from the Origin stack: API Gateway, Lambda and S3.

![KOHRA Drive: welcome, braking, stopped, crash](docs/images/hero.png)

> ### Judge KOHRA in three minutes
>
> 1. **The responder view, live on AWS.** Open the [console](https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com/console/) and sign in with `judges@kohra.hackathon` / `KohraJudges!2026`. **Map** draws live hazards and queues from the retained tile state in AWS IoT Core. **Incidents** lists crash and pileup incidents from DynamoDB. **Metrics** shows the last 15 minutes: latency p50 and p95, acknowledgements, active clusters and incidents by status. **Simulator** starts and stops a labelled scenario run; its frames appear while a simulator process is connected to the stage.
> 2. **The driver view, on a phone.** Open the [Drive app](https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com) in Safari or Chrome. Agree, pick a language and vehicle, do the five-second mount check (or skip it) and tap Start. A warning plays only when another KOHRA phone ahead of you, on your road and direction, brakes, stops or reports a crash. Silence on an empty road is correct.
> 3. **The full alert ladder, without a second car.** Run `pnpm mock` and the Drive app locally. Fake hazards on the Wakad flyover in Pune cycle through braking, stopped, crash and clear. The browser check in [docs/DEVELOP.md](docs/DEVELOP.md#see-every-alert-in-a-browser) places a moving follower behind them and walks through every alert screen.
> 4. **The evidence.** `pnpm test` runs 577 tests in 20 packages. `pnpm traceability` maps 113 acceptance criteria to the tests that prove them. The simulator replays the Nuh pileup with and without KOHRA (see [Simulation estimate](#simulation-estimate)).

## Contents

- [The problem](#the-problem)
- [What KOHRA does](#what-kohra-does)
- [Screens](#screens)
- [How a warning travels](#how-a-warning-travels)
- [Where AWS fits](#where-aws-fits)
- [Product surfaces](#product-surfaces)
- [Reliability and privacy, and where each is enforced](#reliability-and-privacy-and-where-each-is-enforced)
- [Tests and evidence](#tests-and-evidence)
- [Simulation estimate](#simulation-estimate)
- [What is built](#what-is-built)
- [Run it](#run-it)
- [Deploy](#deploy)
- [Repository](#repository)
- [Documents](#documents)
- [Honesty and known limits](#honesty-and-known-limits)
- [Team, AI tools, data and license](#team)

## The problem

In dense fog a driver may see 10 to 15 metres. At 80 km/h a car needs about 83 metres to stop. For most of that gap the driver is moving toward something they cannot see.

India recorded [34,262 road accidents in misty or foggy weather in 2022](https://deccanherald.com/india/fog-ahead-experts-say-refrain-from-speeding-use-blinkers-be-attentive-2834194) (MoRTH). On 16 December 2025, [26 people died in fog-linked crashes across Uttar Pradesh](https://www.magzter.com/en/stories/newspaper/Hindustan-Times-Noida/UP-26-DIE-IN-FOGRELATED-ACCIDENTS). At Nuh, about 18 vehicles collided within 15 minutes. Only the first impact was unavoidable. Every later vehicle was a driver who did not know what was ahead.

India already warns drivers about dangerous places: black spots, sharp curves, speed limits. Nothing warns them about a vehicle that stopped 30 seconds ago, 400 metres ahead, in fog. That is the gap KOHRA fills, with the one device every driver already carries.

## What KOHRA does

1. **Sense.** The phone watches its own vehicle: hard braking, an unexpected stop, joining a queue, driving away. The driver can report a crash with two taps.
2. **Relay.** AWS IoT Core fans the event out to phones on the same map tile. The Hazard Service merges nearby beacons into one place and keeps the tail of the queue.
3. **Warn.** A follower phone speaks and shows the alert only if the hazard is ahead, on the same road and direction, and inside its warning distance.

Silence is a feature. A red light in town produces nothing.

| Who       | What they get                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------- |
| Driver    | No account. Mount the phone, tap Start, hear warnings with the screen on. Hindi or English. Car or Heavy.                  |
| Follower  | Amber for braking, Red for a stopped vehicle, Red+ for a crash or emergency team. Distance in buckets. Voice, tone, beeps. |
| Responder | Cognito console: live map, incidents, metrics, labelled simulator.                                                         |

KOHRA is an advisory aid. It is not navigation, a dashcam, or an emergency service. In an emergency, call 112.

### Capabilities

| Capability                | Detail                                                                                                                                                                                                         |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hard brake detection      | 3.5 m/s² or more for 0.5 s from 30 km/h or more, confirmed by a 12 km/h drop within 3 s. Without a calibrated mount, a 20 km/h drop from 40 km/h. One event per 20 s at most.                                  |
| Unexpected stop           | A stop is sent only on an open road, after a real approach speed, and when nothing on the map explains it. The wait before sending depends on risk: 0 s after an emergency stop, 10 s on a minor road.         |
| Expected stops stay quiet | Signals, stop signs, junctions, roundabouts, tolls, level crossings, bus stops, fuel, parking, and residential or service roads never raise a hazard.                                                          |
| Queues                    | A vehicle that slows behind a known hazard joins its queue instead of opening a new one. The cloud keeps the tail, so warnings point at the last car, not the first.                                           |
| Crash report              | A large button while stopped. Two taps send CRASH, upgrade the hazard to Red+, and start the post-crash flow.                                                                                                  |
| On-phone map matching     | Road tiles from OpenStreetMap, matched to road and direction, with a 3 km look-ahead path. Flyovers and the road beneath stay apart.                                                                           |
| Relevance on the phone    | Only the follower knows its road, direction and speed, so the follower decides whether a hazard can reach it.                                                                                                  |
| Fog Mode and safe speed   | Turns on at 1,000 m visibility or less. Adds spoken safe-speed advice from stopping distance. Hazard alerts play in every weather.                                                                             |
| Hands-off above 10 km/h   | Input locks while moving. One colour, one distance, one spoken fact.                                                                                                                                           |
| You are the hazard        | A stopped phone tells its own driver that vehicles behind were warned and to turn on hazard lights, shows a live count of KOHRA vehicles warned, and in fog on a fast road advises getting behind the barrier. |
| Works through dead zones  | Every event is stored on the phone before it is sent and goes out in order on reconnect. Hazards already received keep alerting without network, marked "earlier report" after 5 minutes.                      |
| SOS after a crash         | "Are you OK?" with a 15 s countdown, then Call 112, a pre-filled SMS with location to up to three family contacts, and Share location. KOHRA never places a call itself.                                       |
| Responder Console         | Cognito sign-in, live map of hazards and queues, incidents, metrics, and a labelled simulator.                                                                                                                 |

### Example moments

| Moment                                              | What happens                                                                                                                                                                                 | AWS                                                 |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| A car brakes hard at 80 km/h on an expressway       | The phone confirms the brake in about a second and publishes HARD_BRAKE. Phones on that tile receive it with no device ID. Followers inside 12 s of travel hear Amber.                       | AWS IoT Core topic rule                             |
| A truck stops in the lane                           | STOPPED goes out after a short wait. The Hazard Service folds it into a cluster and publishes retained tile state, so a phone that opens Drive later still sees it. Followers hear Red.      | IoT Core, Kinesis, Lambda, DynamoDB                 |
| Cars pile up behind it                              | Each slowing car sends QUEUE_JOIN, never a new hazard. The cluster grows a tail, and warnings re-announce when the tail jumps back by 100 m or more.                                         | IoT Basic Ingest, Kinesis, Lambda                   |
| A driver taps Report crash                          | CRASH upgrades the place to Red+. The Hazard Service emits a domain event, and the Incident Service opens an incident on the console. The phone asks "Are you OK?" and opens SOS after 15 s. | EventBridge, Lambda, DynamoDB, Cognito              |
| In fog, three phones or 300 m of queue at one place | The Hazard Service emits PileupForming, and the Incident Service opens a confirmed pileup incident for responders.                                                                           | EventBridge, Lambda, DynamoDB                       |
| A car waits at a red light in town                  | The stop context says expected. Nothing is sent. Nobody is warned.                                                                                                                           | None                                                |
| Fog thickens                                        | The Visibility Service refreshes Open-Meteo forecasts every 15 minutes per 0.1° cell. Fog Mode turns on at 1,000 m and adds safe-speed advice.                                               | EventBridge schedule, Lambda, DynamoDB, API Gateway |
| The road clears                                     | RESUMED goes out after 15 s above 20 km/h. Followers hear "road clear". Hazards with no heartbeat expire, and the Sweeper checks every minute.                                               | Lambda, EventBridge schedule, DynamoDB TTL          |

## Screens

| Drive Mode                                         | Map                                    | Crash report                                          |
| -------------------------------------------------- | -------------------------------------- | ----------------------------------------------------- |
| ![Parked Drive Mode](docs/images/drive-parked.png) | ![Map view](docs/images/drive-map.png) | ![Crash confirm](docs/images/drive-crash-confirm.png) |

| Braking                                               | Stopped                                               | Crash                                             | Clear                                       |
| ----------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------- | ------------------------------------------- |
| ![Braking alert](docs/images/drive-alert-braking.png) | ![Stopped alert](docs/images/drive-alert-stopped.png) | ![Crash alert](docs/images/drive-alert-crash.png) | ![Clear](docs/images/drive-alert-clear.png) |

| Are you OK                                      | SOS                               | Console map                                 | Simulator                                       |
| ----------------------------------------------- | --------------------------------- | ------------------------------------------- | ----------------------------------------------- |
| ![Are you OK](docs/images/drive-are-you-ok.png) | ![SOS](docs/images/drive-sos.png) | ![Console map](docs/images/console-map.png) | ![Simulator](docs/images/console-simulator.png) |

Getting started on the phone takes four screens and no account:

| Agree                                          | Language and vehicle                                    | Mount check                                 | Start                                                 |
| ---------------------------------------------- | ------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------- |
| ![Welcome](docs/images/drive-welcome-live.png) | ![Language and vehicle](docs/images/drive-language.png) | ![Mount check](docs/images/drive-mount.png) | ![Start Drive Mode](docs/images/drive-start-live.png) |

The live console needs an admin-created Cognito account.

|          |                                                                  |
| -------- | ---------------------------------------------------------------- |
| Console  | https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com/console/ |
| Email    | `judges@kohra.hackathon`                                         |
| Password | `KohraJudges!2026`                                               |

Local mock hazards on the Wakad flyover cycle through braking, stopped, crash and clear, so two Drive tabs can show the full alert ladder without a second car.

## How a warning travels

![How a warning travels](docs/images/architecture-flow.png)

```mermaid
flowchart LR
  Phone["Beacon phone"] -->|MQTT evt| IoT["AWS IoT Core"]
  IoT -->|fast rule, no device ID| Followers["Phones on the tile"]
  IoT -->|stream rule| Kinesis["Kinesis"]
  Kinesis --> Hazard["Hazard Lambda"]
  Hazard --> DDB[("DynamoDB")]
  Hazard -->|retained state| Followers
  Hazard --> Bus["EventBridge"]
  Bus --> Incident["Incident Lambda"]
  Followers -->|relevance on the phone| Alert["Voice and full-screen alert"]
```

The fast path has no Lambda in the way. The state path is what a late joiner sees. The follower phone decides relevance, because only the phone knows its road, direction and speed.

**Fast path.** The phone publishes one event to `kohra/v1/{stage}/evt/{tile}`. Topic rule `kohra_evt_fast` adds a server timestamp and republishes it to `kohra/v1/{stage}/hz/{tile}` for every phone on that tile. It drops the device ID.

**State path.** Topic rule `kohra_evt_stream` adds the device ID from the connection and writes the event to Kinesis, partitioned by the cluster's home tile, so events for one place stay in order. The Hazard Service folds events into clusters, writes DynamoDB, and publishes retained state to `kohra/v1/{stage}/state/{tile}`. Routine messages (queue position, heartbeat, acknowledgements, SOS answers) use IoT Basic Ingest.

**Warning distance** is speed times lead time, with a floor, capped at 3 km.

| Level | Meaning                       | Car lead time | Heavy lead time | Minimum distance |
| ----- | ----------------------------- | ------------- | --------------- | ---------------- |
| Amber | Hard braking, or a slow queue | 12 s          | 15 s            | 120 m            |
| Red   | A stopped vehicle             | 25 s          | 30 s            | 200 m            |
| Red+  | A crash, or an emergency team | 35 s          | 40 s            | 400 m            |

One function, `levelOf` in `packages/core/severity`, sets severity on the phone and in the cloud. No confidence scores.

**Latency budget.** The design target is beacon event to follower audio in under 2 s at p95 on 4G. The per-step budget adds up to 1.1 s: outbox and publish 200 ms, uplink 300 ms, rule republish 100 ms, downlink 300 ms, relevance 50 ms, audio start 150 ms. This is a budget, not a field measurement. The console Metrics page reports live p50 and p95.

### Design rules

- Phones detect and warn. AWS relays and remembers.
- No machine-learned model in the warning path. Fixed, tested rules decide every alert.
- One severity function on the phone, in the cloud and in the simulator.
- Every threshold lives in one config file (`packages/core/contracts/config.ts`), documented in [docs/CONFIG_REFERENCE.md](docs/CONFIG_REFERENCE.md). Units are metres, seconds and m/s inside, and km/h only on screen.
- Followers never receive a device ID.
- Detection never waits for the network. Events made offline wait in an outbox.

## Where AWS fits

![KOHRA on AWS](docs/images/architecture-aws.png)

| Service                         | Job in KOHRA                                                                                 | Where                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Amazon Cognito                  | Anonymous driver identities. Console user pool for responders and admins.                    | `infra/lib/identity-stack.ts`, `packages/iot-client`                    |
| AWS IoT Core                    | MQTT over WebSockets, five topic rules, retained tile state, Basic Ingest.                   | `infra/lib/messaging-stack.ts`                                          |
| Amazon Kinesis Data Streams     | Ordered hazard events, partitioned by home tile. 2 shards, 24 h retention.                   | `infra/lib/messaging-stack.ts`                                          |
| AWS Lambda                      | Hazard Service, Sweeper, Visibility, Incident, IoT attach, Origin hosting, tile compile.     | `services/*`, `infra/lib/*-stack.ts`                                    |
| Amazon DynamoDB                 | Clusters, device rate limits, incidents, visibility cells. TTL on short-lived rows.          | `infra/lib/hazard-stack.ts`, `incident-stack.ts`, `visibility-stack.ts` |
| Amazon SQS                      | Dead-letter queue for Hazard Service batches that keep failing.                              | `infra/lib/hazard-stack.ts`                                             |
| Amazon EventBridge              | Domain bus from Hazard to Incident. Sweeper every minute. Visibility refresh every 15 min.   | `infra/lib/hazard-stack.ts`, `incident-stack.ts`, `visibility-stack.ts` |
| Amazon API Gateway              | Visibility, time, incidents, and the live HTTPS origin.                                      | `infra/lib/visibility-stack.ts`, `incident-stack.ts`, `origin-stack.ts` |
| Amazon S3                       | Drive app, console, road tiles.                                                              | `infra/lib/origin-stack.ts`, `edge-stack.ts`                            |
| Amazon CloudFront               | Designated host for apps, tiles and cached forecast.                                         | `infra/lib/edge-stack.ts`                                               |
| Amazon Polly                    | Hindi and English voice clips, cached on the phone so an alert does not wait on the network. | `audio/`                                                                |
| Amazon CloudWatch, SNS, Budgets | Logs, metrics, alarms, spend watch.                                                          | `infra/lib/observability-stack.ts`                                      |
| AWS IAM and GitHub OIDC         | A deploy role for GitHub Actions, with no stored AWS keys.                                   | `infra/lib/ci-stack.ts`                                                 |
| AWS CDK                         | Every stack as code. GitHub Actions deploys `dev` from `main` with OIDC.                     | `infra/`                                                                |

Region: `ap-south-1`. No machine-learned model sits in the warning path.

### Why each choice

| Need                                                  | Choice                                        | Why                                                                                               |
| ----------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A hazard must reach the car behind in under 2 seconds | IoT Core topic rule republish, no Lambda      | The republish step is budgeted at 100 ms. A function on this path would add cold starts and cost. |
| A phone that opens late must still see the stop       | Retained MQTT tile state                      | The broker hands the last state to every new subscriber, with no extra API call.                  |
| Events for one place must stay in order               | Kinesis, partitioned by home tile             | One shard sees every event for a place, in order, so merging is deterministic.                    |
| Drivers must not sign up                              | Cognito identity pool, unauthenticated role   | Short-lived credentials for MQTT, no account, no name, no phone number.                           |
| Responders need a separate, signed-in view            | Cognito user pool with groups, JWT on the API | Responder and admin roles, checked by API Gateway before any read.                                |
| Old hazards must disappear on their own               | DynamoDB TTL plus a one-minute Sweeper        | TTL cleans storage. The Sweeper updates the retained state that phones see.                       |
| Alerts must not wait on speech synthesis              | Polly clips generated ahead, cached on phone  | The phone plays a local file, so an alert never waits on synthesis or on the network.             |

### Stacks

| Stack                     | Holds                                                                      | Deployed on `dev`                          |
| ------------------------- | -------------------------------------------------------------------------- | ------------------------------------------ |
| `KohraCi`                 | GitHub OIDC deploy role                                                    | Yes                                        |
| `Kohra-dev-Identity`      | Cognito identity pool and console user pool                                | Yes                                        |
| `Kohra-dev-Messaging`     | IoT topic rules, Kinesis stream                                            | Yes                                        |
| `Kohra-dev-Hazard`        | Hazard Service, Sweeper, hazard and device tables, dead-letter queue       | Yes                                        |
| `Kohra-dev-Observability` | Dashboards, alarms, SNS topic, budget                                      | Yes                                        |
| `Kohra-dev-Incident`      | Incident Service, incidents table, console API                             | Yes                                        |
| `Kohra-dev-Visibility`    | Visibility and time API, scheduled forecast refresh                        | Yes                                        |
| `Kohra-dev-Origin`        | HTTPS origin on API Gateway and Lambda, web and tile buckets, tile compile | Yes (live site)                            |
| `Kohra-dev-Edge`          | CloudFront distribution                                                    | Waiting on CloudFront account verification |

## Product surfaces

| Surface             | Address                                                                                        | Who                              | Purpose                                                              |
| ------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------- |
| Drive               | `/`                                                                                            | Drivers                          | Onboarding, Start, Drive Mode, alerts, map view, settings, SOS       |
| Drive debug overlay | `/?debug=1`                                                                                    | Testers                          | Road match, relevance reasons, trace recording for replay            |
| Console map         | `/console/`                                                                                    | Responders, admins               | Live hazards and queues from retained tile state                     |
| Console incidents   | `/console/#/incidents`                                                                         | Responders, admins               | Crash and pileup incidents                                           |
| Console metrics     | `/console/#/metrics`                                                                           | Responders, admins               | Latency p50 and p95, acknowledgements, clusters, incidents by status |
| Console simulator   | `/console/#/simulator`                                                                         | Admins, dev and demo stages only | Start, stop and reset a labelled scenario run                        |
| Road tiles          | `/tiles/v1/{tile}.json`                                                                        | Drive, console                   | Prebuilt, or compiled from OpenStreetMap on first request            |
| Visibility and time | `GET /api/v1/visibility`, `GET /api/v1/time`                                                   | Drive                            | Fog forecast for the current cell, and a server clock                |
| Console API         | `GET /api/v1/clusters`, `/incidents`, `/incidents/{id}`, `/metrics`; `POST /api/v1/iot/attach` | Console                          | Cognito JWT required                                                 |

| MQTT topic                                       | Direction                | Carries                                            |
| ------------------------------------------------ | ------------------------ | -------------------------------------------------- |
| `kohra/v1/{stage}/evt/{tile}`                    | Phone to IoT Core        | HARD_BRAKE, STOPPED, CRASH, RESUMED                |
| `kohra/v1/{stage}/hz/{tile}`                     | IoT Core to phones       | Fast-path hazard, with no device ID                |
| `kohra/v1/{stage}/state/{tile}`                  | Hazard Service to phones | Retained tile state: clusters, levels, queue tails |
| `$aws/rules/kohra_evt_state_{stage}`             | Phone to Basic Ingest    | QUEUE_JOIN, QUEUE_POS, HEARTBEAT, SOS_OK, SOS_HELP |
| `$aws/rules/kohra_ack_{stage}`                   | Phone to Basic Ingest    | Alert acknowledgements, for latency metrics        |
| `kohra/v1/{stage}/ops/clusters`, `ops/incidents` | Cloud to console         | Cluster and incident changes                       |
| `kohra/v1/{stage}/sim/{run}`, `simctl`           | Simulator and console    | Simulation frames and commands                     |

## Reliability and privacy, and where each is enforced

| Concern                                                                                                                                              | Where                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Every incoming message is parsed with its zod schema, on the phone and in the cloud                                                                  | `packages/core/contracts`                             |
| Followers never receive a device ID. Only the stream rule adds it, from the connection                                                               | `infra/lib/messaging-stack.ts`                        |
| No per-event IDs. Events carry hazard ID, sequence and home tile, and every cloud write is an idempotent upsert                                      | `services/hazard`, `services/incident`                |
| Events for one place are processed in order                                                                                                          | Kinesis partition key, `infra/lib/messaging-stack.ts` |
| A batch that keeps failing goes to a dead-letter queue instead of blocking the stream                                                                | `infra/lib/hazard-stack.ts`                           |
| Events with a clock skew over 60 s, or that arrive too late to matter, are dropped                                                                   | `packages/core/contracts/config.ts` (`val`, `late`)   |
| One device can open at most 6 hazards in 10 minutes                                                                                                  | `services/hazard`, `config.rate`                      |
| Hazards expire unless refreshed: Amber after 90 s, Red after 10 minutes, a crash after 30 minutes                                                    | `config.ttl`, `services/sweeper`                      |
| Braking caused by a KOHRA alert joins the queue and never starts a new hazard                                                                        | `packages/core/detect`                                |
| The visibility route is throttled at 100 requests a second, the console routes at 20                                                                 | `infra/lib/visibility-stack.ts`, `incident-stack.ts`  |
| Alarms on p95 latency over 2 s, error rate over 1%, Kinesis iterator age over 5 s, dead-letter messages and IoT rule throttling, emailed through SNS | `infra/lib/observability-stack.ts`                    |
| Monthly budget alerts at $10 and $25                                                                                                                 | `infra/lib/observability-stack.ts`                    |
| Lambda logs are kept for 14 days                                                                                                                     | `config.ops.logRetentionDays`                         |
| No AWS keys in GitHub. Deploys assume a role through OIDC. `stages/*.json` holds public IDs only                                                     | `infra/lib/ci-stack.ts`, `.github/workflows`          |
| Drivers need no account. Phones send hazard and queue events, not tracks                                                                             | `apps/drive`, `packages/core/contracts`               |

## Tests and evidence

```sh
pnpm lint && pnpm typecheck && pnpm test   # 577 tests in 20 packages
pnpm traceability                          # 113 acceptance criteria with a test
pnpm synth                                 # every CDK stack synthesises
pnpm --filter simulator batch --scenario replay-nuh --seeds 3
```

Every test name starts with the requirement it proves, for example `FR-RLY-06 opposite carriageway stays silent`. `tools/traceability` reads the requirement tables in [docs/PRD.md](docs/PRD.md) and reports which acceptance criteria have a test. One P0 criterion, FR-ALR-09, is still reported without one.

| Package                   | Tests |
| ------------------------- | ----- |
| `packages/core`           | 198   |
| `apps/drive`              | 98    |
| `infra` (CDK assertions)  | 70    |
| `apps/simulator`          | 28    |
| `apps/console`            | 28    |
| `services/incident`       | 21    |
| `services/hazard`         | 18    |
| `packages/tiles-builder`  | 18    |
| `services/visibility`     | 17    |
| `packages/iot-client`     | 17    |
| `services/sweeper`        | 14    |
| Tools, audio and the rest | 50    |

CI runs on every push: lint and Prettier, typecheck, tests, traceability, CDK synth, build, and a three-seed simulator run. A push to `main` then deploys `dev` and runs a smoke test against it.

## Simulation estimate

The simulator replays the Nuh scenario: 30 vehicles on a motorway at 15 m visibility, where the lead vehicle stops. It runs the same `@kohra/core` rules the phone runs, at different shares of vehicles with KOHRA. Three seeds per level, averaged.

| Vehicles with KOHRA | Collisions | Mean impact speed | Stopped safely | Mean warning lead |
| ------------------- | ---------- | ----------------- | -------------- | ----------------- |
| 0%                  | 29.0       | 20.3 m/s          | 0.0            | none              |
| 10%                 | 28.7       | 19.7 m/s          | 0.3            | 7.8 s             |
| 30%                 | 22.3       | 18.3 m/s          | 4.3            | 9.5 s             |
| 60%                 | 16.0       | 15.7 m/s          | 9.0            | 7.6 s             |
| 100%                | 10.0       | 11.7 m/s          | 11.7           | 7.3 s             |

This is a **simulation estimate**, not a measured crash reduction on a real road. Network latency in the simulator is modelled, not measured. The model's assumptions (headway, braking, reaction time) are in `config.sim` and [docs/TECHNICAL_DESIGN.md](docs/TECHNICAL_DESIGN.md).

## What is built

P0, the core loop, is in the repo and running:

- Onboarding, language, Car and Heavy profiles, mount check, stay-open Drive Mode
- Road tiles, greedy map matching, look-ahead path, expected-stop context, stacked roads
- Hard brake, unexpected stop, queue, heartbeat, resume, two-tap crash report
- Fast and state relay, one severity rule, one alert per place
- Fog Mode, safe speed, Polly voice, SOS, map view
- Responder Console, local mock, labelled simulator, India-wide tiles

Designed and not built for this submission: automatic crash detection, two-wheeler profile, HMM matcher, responder email, fog outlook UI, dead reckoning, test-alert history, reset ID.

| Part                                           | State                                                                                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Drive app, relay, Hazard and Incident Services | Live on `dev` in `ap-south-1`                                                                                                          |
| Responder Console                              | Live, behind Cognito sign-in                                                                                                           |
| Road tiles                                     | Prebuilt for Manipal, Nuh, the Yamuna Expressway, Noida, Greater Noida, Delhi and Pune. Any other India cell compiles on first request |
| CloudFront                                     | Defined and synthesised in CDK. Not deployed until account verification completes                                                      |
| Simulator                                      | Batch runs in CI. Live runs connect to a stage and draw on the console                                                                 |
| Automatic crash detection                      | Designed, not built. Crash reports use the button                                                                                      |

## Run it

**Live, on a phone.** Open the [Drive app](https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com) in Safari or Chrome. Agree, pick language and vehicle, tap Start, allow location and motion. Keep the screen on.

**Local, no AWS account.** You need Node 22 (22.12 or later) and pnpm through Corepack.

```sh
corepack enable
pnpm install
pnpm mock                        # terminal 1: local MQTT broker and fake hazards
pnpm --filter drive dev          # terminal 2: Drive on http://localhost:5173
pnpm --filter @kohra/console dev # terminal 3: Console on http://localhost:5174/console/
```

In the console, choose Continue on local broker. On the local mock, fake hazards sit on the Wakad flyover. Full commands, including the browser check that walks through every alert: [docs/DEVELOP.md](docs/DEVELOP.md).

| Command                                                         | What it does                                                             |
| --------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm lint`, `pnpm typecheck`, `pnpm test`                      | ESLint and Prettier, TypeScript, every test                              |
| `pnpm traceability`                                             | Acceptance criteria with a test, from the PRD                            |
| `pnpm synth`                                                    | Synthesise every CDK stack                                               |
| `pnpm mock`                                                     | Local broker with fake hazards. `--lat` and `--lon` move them            |
| `pnpm tunnel`                                                   | An HTTPS address for testing Drive on a real phone (needs `cloudflared`) |
| `pnpm --filter tiles-builder build --areas manipal,delhi`       | Build road tiles from OpenStreetMap                                      |
| `pnpm --filter simulator batch --scenario replay-nuh --seeds 3` | Simulation estimate table                                                |
| `pnpm replay-report --traces tools/traces`                      | Every event a recorded drive would have sent                             |

## Deploy

`dev` deploys from `main` through GitHub Actions ([deploy-dev.yml](.github/workflows/deploy-dev.yml)). The workflow assumes an AWS role through OIDC, deploys every stack except Edge, builds Drive and the console, syncs them and the tiles to the Origin buckets, and runs a smoke test.

To deploy your own stage, add a `stages/sbx-<name>.json` with public IDs and run:

```sh
cd infra
pnpm exec cdk deploy Identity Messaging Hazard Observability Incident Visibility Origin -c stage=sbx-<name>
```

Console accounts are created by an admin with `tools/create-responder`. Drivers never sign up. Full steps, including the web builds: [docs/DEVELOP.md](docs/DEVELOP.md#deploy-a-stage).

## Repository

```
apps/drive              Driver PWA (React, Vite). Browser APIs only behind adapters
apps/console            Responder Console (React, Vite, Cognito sign-in)
apps/simulator          Batch and live simulator, labelled "simulation estimate"
packages/core           Shared rules, used by the phone, the cloud and the simulator
  contracts             Topics, zod schemas, every threshold
  estimate              Speed filter, stillness test, mount calibration
  detect                Stop state machine, hard brake, queue, heartbeat, resume, crash report
  match                 Map matching, look-ahead path, stop context
  relevance             Ahead, same road and direction, warning distance, alert scheduling
  severity              levelOf, the one severity function
  cluster               Merging, head and tail, lifecycle, expiry
  physics               Stopping distance, safe speed
packages/iot-client     The only code that talks to Cognito and AWS IoT
packages/tiles-builder  OpenStreetMap to road tiles
services/hazard         Kinesis consumer: clusters, retained tile state, domain events
services/sweeper        One-minute expiry and state refresh
services/incident       Incidents from crash and pileup events, console read API
services/visibility     Open-Meteo forecast cache, visibility and time API
services/iot-attach     Attaches the IoT policy to a signed-in console identity
infra/                  AWS CDK: every stack, with assertion tests
audio/                  Polly clip generation
data/                   Area boxes, stop overrides, prebuilt tiles
stages/                 Public stage IDs (no secrets)
tools/                  Mock broker, fake hazards, replay report, smoke, traceability, create-responder
docs/                   Writeup, architecture, PRD, technical design, config reference, images
```

## Documents

| Document                                             | What it covers                                                                                                  |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [docs/WRITEUP.md](docs/WRITEUP.md)                   | The submission writeup: problem, what we built, AWS, limits                                                     |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)         | Diagrams, the two paths, what the phone decides, cloud services                                                 |
| [docs/PRD.md](docs/PRD.md)                           | Product requirements: users, every functional requirement with its acceptance criterion, non-functional budgets |
| [docs/TECHNICAL_DESIGN.md](docs/TECHNICAL_DESIGN.md) | How it is built: topics, schemas, algorithms, stacks, security, operations                                      |
| [docs/CONFIG_REFERENCE.md](docs/CONFIG_REFERENCE.md) | Every threshold, its unit, and where it is used                                                                 |
| [docs/DEVELOP.md](docs/DEVELOP.md)                   | Local setup, mock broker, tiles, simulator, browser checks, live stage                                          |
| [docs/kohra-aws.drawio](docs/kohra-aws.drawio)       | Editable AWS architecture diagram                                                                               |

## Honesty and known limits

- KOHRA cannot see unequipped vehicles. It never states a vehicle count.
- Warnings may be late, missing or wrong. Drive to the conditions.
- Simulator numbers are labelled **simulation estimate**.
- Visibility is an Open-Meteo forecast, or a value the driver sets.
- Automatic crash detection is not in this build. Crash reports use the button.
- Audio start within 150 ms is a device measurement, not a unit test.
- CloudFront is the designated host. The live HTTPS site currently comes from Origin.
- A phone must stay open with the screen on. A browser cannot keep sensors running in the background.
- The live stage runs within default AWS IoT Core quotas. Scale beyond that is shown by the design and the simulator, not by load on the live stage.
- The console Simulator tab draws frames only while a live simulator process is connected to the stage.

## Team

Shreyas and Muhir.

## AI tools

Cursor and Claude Code helped with code, tests and documentation. We directed and reviewed the changes. No machine-learned model runs in the product.

## Data and maps

Drivers need no account. Phones send hazard and queue events, not tracks. Followers never receive a device ID.

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Visibility forecasts from [Open-Meteo](https://open-meteo.com/).

## License

[MIT](LICENSE)
