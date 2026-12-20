# KOHRA writeup

Winter Hacks, WeMakeDevs x AWS, 17 to 20 December 2026.

## The problem

In dense fog a driver may see 10 to 15 metres. At 80 km/h a car needs about 83 metres to stop. For most of that gap the driver is moving toward something they cannot see.

India recorded 34,262 road accidents in misty or foggy weather in 2022 (MoRTH). On 16 December 2025, 26 people died in fog-linked crashes across Uttar Pradesh. At Nuh, about 18 vehicles collided within 15 minutes. Only the first impact was unavoidable. Every later vehicle was a driver who did not know what was ahead.

India already warns drivers about dangerous places. Nobody warns them about vehicles that just stopped.

## What we built

KOHRA turns a phone on the dashboard into a beacon and a lookout.

When a vehicle brakes hard, stops where the road does not explain the stop, or the driver reports a crash, every KOHRA vehicle behind it on the same road and direction hears a warning. The screen turns one colour, shows one distance, and speaks the same fact. Above 10 km/h the driver does not touch the phone.

The phone does the sensing. It matches GPS to an OpenStreetMap road, ignores expected stops at signals, tolls, junctions and bus stops, and decides whether a hazard ahead can actually hit this driver. AWS relays the event and remembers the place, so a phone that joins late still sees the stop.

Fog Mode turns on when visibility is 1,000 m or less. It adds safe-speed advice. Hazard alerts play in every weather.

A reported crash opens the SOS screen: call 112, share location, and wait for "I'm OK". KOHRA never places the call itself.

Responders use a separate console: live map, incidents, metrics, and a labelled simulator.

## Where AWS fits

Everything runs in `ap-south-1`.

- **Amazon Cognito** gives drivers a short-lived anonymous identity and gives responders a signed-in console account.
- **AWS IoT Core** carries MQTT. The fast topic rule republishes a hazard to every phone on that tile and drops the device ID. The stream rule keeps order in **Amazon Kinesis**.
- **AWS Lambda** runs the Hazard Service, Sweeper, Visibility Service, Incident Service, and Origin hosting.
- **Amazon DynamoDB** stores clusters, device rate limits, incidents, and visibility cells, with TTL.
- **Amazon EventBridge** carries crash and pileup events from the Hazard Service to the Incident Service.
- **Amazon API Gateway** serves visibility, time, incidents, and the live HTTPS origin.
- **Amazon S3** holds the Drive app, the console, and road tiles.
- **Amazon CloudFront** is the designated host for the apps, tiles, and cached forecast. Account verification for CloudFront did not complete in time, so the live site is served from the Origin stack.
- **Amazon Polly** generated the Hindi and English voice clips. The phone caches them, so an alert does not wait on the network.
- **Amazon CloudWatch**, **Amazon SNS**, and **AWS Budgets** watch the stage.
- **AWS CDK** defines every stack. GitHub Actions deploys `dev` from `main` with OIDC.

No machine-learned model sits in the warning path. The same TypeScript rules run on the phone, in the cloud, and in the simulator.

## What is live

- Drive: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com
- Console: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com/console/

The console needs an admin-created Cognito account. Local Drive and the console also run against `pnpm mock`, with no AWS account.

## Honest limits

KOHRA is an advisory aid. It is not an emergency service. In an emergency, call 112.

Automatic crash detection, two-wheeler profiles, and responder email are designed and not built for this submission. Crash reports use the two-tap button.

Simulator numbers are labelled simulation estimates. They are not measured crash reductions on a real road.

Open-Meteo visibility is a forecast, not a sensor on the car. The driver can set visibility by hand.

## Team

Shreyas and Muhir.

## AI tools

Cursor and Claude Code. No machine-learned model runs in the product.
