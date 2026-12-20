# KOHRA

**In fog your eyes see 15 metres. KOHRA sees 2 kilometres.**

KOHRA warns drivers about stopped, braking and crashed vehicles ahead. Each phone detects hazards on its own vehicle. AWS relays the event and remembers the place, so the next driver hears it in time to slow down.

Built for [Winter Hacks](https://www.wemakedevs.org/aws/winter) (WeMakeDevs x AWS), 17 to 20 December 2026.

[![CI](https://github.com/shreyasbs31/winter-hacks/actions/workflows/ci.yml/badge.svg)](https://github.com/shreyasbs31/winter-hacks/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Built on AWS](https://img.shields.io/badge/built%20on-AWS-ff9900)](#where-aws-fits)
[![Region](https://img.shields.io/badge/region-ap--south--1-232f3e)](#where-aws-fits)

**Live Drive:** https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com  
**Live Console:** https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com/console/  
**Writeup:** [docs/WRITEUP.md](docs/WRITEUP.md)  
**Architecture:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)  
**Run locally:** [docs/DEVELOP.md](docs/DEVELOP.md)

CloudFront is the designated host for the apps, tiles and cached forecast. Account verification for CloudFront did not complete in time, so the live site is served from the Origin stack: API Gateway, Lambda and S3.

![KOHRA Drive: welcome, braking, stopped, crash](docs/images/hero.png)

## The problem

In dense fog a driver may see 10 to 15 metres. At 80 km/h a car needs about 83 metres to stop. For most of that gap the driver is moving toward something they cannot see.

India recorded [34,262 road accidents in misty or foggy weather in 2022](https://deccanherald.com/india/fog-ahead-experts-say-refrain-from-speeding-use-blinkers-be-attentive-2834194) (MoRTH). On 16 December 2025, [26 people died in fog-linked crashes across Uttar Pradesh](https://www.magzter.com/en/stories/newspaper/Hindustan-Times-Noida/UP-26-DIE-IN-FOGRELATED-ACCIDENTS). At Nuh, about 18 vehicles collided within 15 minutes. Only the first impact was unavoidable. Every later vehicle was a driver who did not know what was ahead.

India already warns drivers about dangerous places. KOHRA warns them about vehicles that just stopped.

## What KOHRA does

1. **Sense.** The phone watches its own vehicle: hard braking, an unexpected stop, queue join, resume. The driver can report a crash with two taps.
2. **Relay.** AWS IoT Core fans the event out to phones on the same tile. The Hazard Service merges nearby beacons into one place and keeps the queue tail.
3. **Warn.** A follower phone speaks and shows the alert only if the hazard is ahead, on the same road and direction, and inside the warning distance.

Silence is a feature. A red light in town produces nothing.

| Who       | What they get                                                                                                              |
| --------- | -------------------------------------------------------------------------------------------------------------------------- |
| Driver    | No account. Mount the phone, tap Start, hear warnings with the screen on. Hindi or English. Car or Heavy.                  |
| Follower  | Amber for braking, Red for a stopped vehicle, Red+ for a crash or emergency team. Distance in buckets. Voice, tone, beeps. |
| Responder | Cognito console: live map, incidents, metrics, labelled simulator.                                                         |

KOHRA is an advisory aid. It is not navigation, a dashcam, or an emergency service. In an emergency, call 112.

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

The console needs an admin-created Cognito account. Demo credentials will be added here.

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

Warning distance is speed times lead time, with a floor, capped at 3 km. For a car: 12 s Amber, 25 s Red, 35 s Red+.

One function, `levelOf`, sets severity on the phone and in the cloud. No confidence scores.

## Where AWS fits

![KOHRA on AWS](docs/images/architecture-aws.png)

| Service                         | Job in KOHRA                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------- |
| Amazon Cognito                  | Anonymous driver identities. Console user pool for responders and admins.                    |
| AWS IoT Core                    | MQTT over WebSockets, five topic rules, retained tile state.                                 |
| Amazon Kinesis Data Streams     | Ordered hazard events, partitioned by home tile.                                             |
| AWS Lambda                      | Hazard Service, Sweeper, Visibility, Incident, IoT attach, Origin hosting, tile compile.     |
| Amazon DynamoDB                 | Clusters, device rate limits, incidents, visibility cells. TTL on short-lived rows.          |
| Amazon EventBridge              | Domain bus from Hazard to Incident. Sweeper schedule every minute.                           |
| Amazon API Gateway              | Visibility, time, incidents, and the live HTTPS origin.                                      |
| Amazon S3                       | Drive app, console, road tiles.                                                              |
| Amazon CloudFront               | Designated host for apps, tiles and cached forecast.                                         |
| Amazon Polly                    | Hindi and English voice clips, cached on the phone so an alert does not wait on the network. |
| Amazon CloudWatch, SNS, Budgets | Logs, metrics, alarms, spend watch.                                                          |
| AWS CDK                         | Every stack as code. GitHub Actions deploys `dev` from `main` with OIDC.                     |

Region: `ap-south-1`. No machine-learned model sits in the warning path.

## What is built

P0, the core loop, is in the repo and running:

- Onboarding, language, Car and Heavy profiles, mount check, stay-open Drive Mode
- Road tiles, greedy map matching, look-ahead path, expected-stop context, stacked roads
- Hard brake, unexpected stop, queue, heartbeat, resume, two-tap crash report
- Fast and state relay, one severity rule, one alert per place
- Fog Mode, safe speed, Polly voice, SOS, map view
- Responder Console, local mock, labelled simulator, India-wide tiles

Designed and not built for this submission: automatic crash detection, two-wheeler profile, HMM matcher, responder email, fog outlook UI, dead reckoning, test-alert history, reset ID.

## Try it

**Live, on a phone.** Open the [Drive app](https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com) in Safari or Chrome. Agree, pick language and vehicle, tap Start, allow location and motion. Keep the screen on.

**Local, no AWS account.**

```sh
pnpm install
pnpm mock
pnpm --filter drive dev
pnpm --filter @kohra/console dev
```

Drive: http://localhost:5173  
Console: http://localhost:5174/console/ (Continue on local broker)

On the local mock, fake hazards sit on the Wakad flyover. Open Drive, start, and wait for the alert ladder. Full commands: [docs/DEVELOP.md](docs/DEVELOP.md).

## Repository

```
apps/drive          Driver PWA
apps/console        Responder Console
apps/simulator      Batch and live simulator
packages/core       Shared rules: detect, match, relevance, severity, cluster
packages/iot-client Cognito and AWS IoT, the only cloud messaging client
packages/tiles-builder  OpenStreetMap to road tiles
services/           Hazard, Sweeper, Visibility, Incident, Origin
infra/              AWS CDK
audio/              Polly clip generation
tools/              mock broker, fake hazards, replay report, smoke
docs/               Writeup, architecture, PRD, Technical Design
```

## Honesty

- KOHRA cannot see unequipped vehicles. It never states a vehicle count.
- Warnings may be late, missing or wrong. Drive to the conditions.
- Simulator numbers are labelled **simulation estimate**.
- Visibility is an Open-Meteo forecast, or a value the driver sets.
- Automatic crash detection is not in this build. Crash reports use the button.
- Audio start within 150 ms is a device measurement, not a unit test.
- CloudFront is the designated host. The live HTTPS site currently comes from Origin.

## Team

Shreyas and Muhir.

## AI tools

Cursor and Claude Code. No machine-learned model runs in the product.

## Data and maps

Drivers need no account. Phones send hazard and queue events, not tracks. Followers never receive a device ID.

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Visibility forecasts from [Open-Meteo](https://open-meteo.com/).

## License

[MIT](LICENSE)
