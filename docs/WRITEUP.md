# KOHRA: a warning from the car ahead, in fog

Winter Hacks, WeMakeDevs x AWS, 17 to 20 December 2026.

- Live Drive app: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com
- Live Responder Console: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com/console/ (sign in with `judges@kohra.hackathon` / `KohraJudges!2026`)
- Code: this repository. Architecture: [ARCHITECTURE.md](ARCHITECTURE.md). Requirements: [PRD.md](PRD.md). Design: [TECHNICAL_DESIGN.md](TECHNICAL_DESIGN.md).

![KOHRA Drive: welcome, braking, stopped, crash](images/hero.png)

## The problem

In dense fog a driver may see 10 to 15 metres. At 80 km/h a car needs about 83 metres to stop. For most of that gap the driver is moving toward something they cannot see.

India recorded 34,262 road accidents in misty or foggy weather in 2022 (MoRTH). On 16 December 2025, 26 people died in fog-linked crashes across Uttar Pradesh. At Nuh, about 18 vehicles collided within 15 minutes. Only the first impact was unavoidable. Every later vehicle was a driver who did not know what was ahead.

India already warns drivers about dangerous places. Nobody warns them about vehicles that just stopped.

## Why a phone

The information that would have saved the second car at Nuh existed: the first car knew it had stopped. It just had no way to tell the car behind. Dedicated vehicle-to-vehicle radios could carry that message, but the cars on India's highways do not have them. Almost every driver does carry a phone with GPS, motion sensors, a speaker and a mobile connection. KOHRA uses that phone, in a web browser, with no install and no account.

## What we built

KOHRA turns a phone on the dashboard into a beacon and a lookout.

When a vehicle brakes hard, stops where the road does not explain the stop, or the driver reports a crash, every KOHRA vehicle behind it on the same road and direction hears a warning. The screen turns one colour, shows one distance, and speaks the same fact in Hindi or English. Above 10 km/h the driver does not touch the phone.

| Level | When                                | Car warning lead | Heavy vehicle lead |
| ----- | ----------------------------------- | ---------------- | ------------------ |
| Amber | Hard braking, or a slow queue       | 12 s             | 15 s               |
| Red   | A stopped vehicle                   | 25 s             | 30 s               |
| Red+  | A crash, or an emergency team       | 35 s             | 40 s               |

The phone does the sensing. It matches GPS to an OpenStreetMap road, ignores expected stops at signals, tolls, junctions and bus stops, and decides whether a hazard ahead can actually reach this driver. AWS relays the event and remembers the place, so a phone that joins late still sees the stop.

The driver who stopped is told what is happening too: vehicles behind have been warned, turn on hazard lights, and, in fog on a fast road, get out and stand behind the barrier if it is safe. The screen counts how many KOHRA vehicles were warned.

Fog Mode turns on when visibility is 1,000 m or less. It adds safe-speed advice based on stopping distance. Hazard alerts play in every weather.

A reported crash opens "Are you OK?" with a 15-second countdown, then the SOS screen: call 112, send a location SMS to family, share location. KOHRA never places the call itself.

Responders use a separate console: a live map of hazards and queues, incidents that open automatically for crashes and fog pileups, metrics, and a labelled simulator.

## How it decides when to speak

Silence is most of the product. A warning that fires at every red light gets switched off, so every alert has to clear four tests on two phones:

1. **The beacon phone sends only real hazards.** A stop is sent only after a real approach speed, on an open road, and when no signal, junction, toll, bus stop, fuel station or parking lies close by. Braking caused by a KOHRA alert joins the existing queue instead of starting a new hazard.
2. **The cloud merges and expires.** Nearby beacons become one place with one queue tail. A hazard with no heartbeat expires on its own.
3. **The follower phone checks relevance.** The hazard must be ahead, on the same road and direction, on the same level (a flyover and the road under it stay apart), and inside the warning distance for the follower's speed.
4. **One alert per place.** The highest level plays first, then the nearest place. A growing queue re-announces only when its tail jumps back.

## Where AWS fits

Everything runs in `ap-south-1`.

![KOHRA on AWS](images/architecture-aws.png)

- **Amazon Cognito** gives drivers a short-lived anonymous identity and gives responders a signed-in console account.
- **AWS IoT Core** carries MQTT. The fast topic rule republishes a hazard to every phone on that tile and drops the device ID. The stream rule keeps order in **Amazon Kinesis**.
- **AWS Lambda** runs the Hazard Service, Sweeper, Visibility Service, Incident Service, and Origin hosting.
- **Amazon DynamoDB** stores clusters, device rate limits, incidents, and visibility cells, with TTL.
- **Amazon EventBridge** carries crash and pileup events from the Hazard Service to the Incident Service, and schedules the Sweeper and the forecast refresh.
- **Amazon API Gateway** serves visibility, time, incidents, and the live HTTPS origin.
- **Amazon S3** holds the Drive app, the console, and road tiles.
- **Amazon CloudFront** is the designated host for the apps, tiles, and cached forecast. Account verification for CloudFront did not complete in time, so the live site is served from the Origin stack.
- **Amazon Polly** generated the Hindi and English voice clips. The phone caches them, so an alert does not wait on the network.
- **Amazon SQS** holds Hazard Service batches that keep failing, so one bad batch never blocks the stream.
- **Amazon CloudWatch**, **Amazon SNS**, and **AWS Budgets** watch the stage.
- **AWS CDK** defines every stack. GitHub Actions deploys `dev` from `main` with OIDC.

The key design choice is that the warning itself never waits on a function. The fast path is a topic rule republish inside IoT Core, so the car behind can hear the warning within the 2-second budget. The slower state path (Kinesis, Lambda, DynamoDB, retained MQTT state) is what makes the warning survive: a phone that starts Drive Mode a minute later still receives the stop.

No machine-learned model sits in the warning path. The same TypeScript rules run on the phone, in the cloud, and in the simulator.

## What makes it different

- **It warns about vehicles, not places.** Black-spot and speed-camera apps know where danger has been. KOHRA knows a vehicle stopped there 30 seconds ago.
- **It knows when to stay silent.** Expected stops never become hazards, and the follower checks road, direction and level before speaking.
- **Followers never learn who stopped.** The fast path drops the device ID, and drivers never create an account.
- **It keeps working through dead zones.** Events wait in an outbox on the phone, and hazards already received keep alerting offline.
- **One rulebook everywhere.** Detection, relevance and severity are one shared package, so the simulator tests the same code the phone runs.

## Evidence

- 577 automated tests in 20 packages. Every test name starts with the requirement it proves.
- 113 acceptance criteria from the PRD are linked to tests by `pnpm traceability`.
- CI runs lint, typecheck, tests, traceability, CDK synth, build and a simulator run on every push. A push to `main` deploys `dev` and runs a smoke test.

The simulator replays the Nuh scenario: 30 vehicles on a motorway at 15 m visibility, where the lead vehicle stops. Averaged over three seeds:

| Vehicles with KOHRA | Collisions | Mean impact speed | Stopped safely |
| ------------------- | ---------- | ----------------- | -------------- |
| 0%                  | 29.0       | 20.3 m/s          | 0.0            |
| 30%                 | 22.3       | 18.3 m/s          | 4.3            |
| 100%                | 10.0       | 11.7 m/s          | 11.7           |

This is a simulation estimate, not a measured crash reduction on a real road.

## What is live

- Drive: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com
- Console: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com/console/

The console needs an admin-created Cognito account. Demo sign-in: `judges@kohra.hackathon` / `KohraJudges!2026`. Local Drive and the console also run against `pnpm mock`, with no AWS account.

## Honest limits

KOHRA is an advisory aid. It is not an emergency service. In an emergency, call 112.

KOHRA cannot see vehicles without the app, and it never states a vehicle count. Warnings may be late, missing or wrong; drivers must still drive to the conditions.

Automatic crash detection, two-wheeler profiles, and responder email are designed and not built for this submission. Crash reports use the two-tap button.

Simulator numbers are labelled simulation estimates. They are not measured crash reductions on a real road.

Open-Meteo visibility is a forecast, not a sensor on the car. The driver can set visibility by hand.

The phone must stay open with the screen on, because a browser cannot keep sensors running in the background.

## What's next

In order: a hidden Markov model map matcher for complex junctions, automatic crash detection, pass-through clearing and quarantine against false reports, a fog outlook banner, dead reckoning in GPS gaps, a two-wheeler profile, responder actions and email, a people-on-road button, test alerts and alert history, and reset ID with delete my data.

## Team

Shreyas and Muhir.

## AI tools

Cursor and Claude Code helped with code, tests and documentation. We directed and reviewed the changes. No machine-learned model runs in the product.
