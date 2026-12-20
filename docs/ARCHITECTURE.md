# KOHRA architecture

Phones detect and warn. AWS relays and remembers. Region: `ap-south-1`.

![How a warning travels](images/architecture-flow.png)

![KOHRA on AWS](images/architecture-aws.png)

Editable sources: [architecture-flow.svg](images/architecture-flow.svg), [architecture-aws.svg](images/architecture-aws.svg), [kohra-aws.drawio](kohra-aws.drawio).

## The two paths

A phone publishes one event. Two IoT rules take it from there.

**Fast path.** Rule `kohra_evt_fast` adds a server timestamp and republishes the event to every phone subscribed to that tile. It adds no device ID. No Lambda sits on this path.

**State path.** Rule `kohra_evt_stream` adds the device ID from `clientid()` and writes the event to Kinesis, partitioned by the cluster's home tile. The Hazard Service folds the events into clusters, writes DynamoDB, and publishes retained tile state. A phone that opens Drive after the stop still sees the hazard.

Routine messages (queue, heartbeat, acknowledgements, SOS answers) use IoT Core Basic Ingest. Alertable events use one write-only topic so the fast path can stay anonymous.

## What the phone decides

The follower phone, not the cloud, decides whether to warn:

1. Match the GPS fix to a road and direction.
2. Keep a 3 km look-ahead path.
3. Keep a hazard only if it is ahead, on the same road and direction, and inside the warning distance.
4. Play the highest level, then the nearest place.

Warning distance is speed times lead time, with a floor, capped at 3 km. For a car the lead times are 12 s Amber, 25 s Red, 35 s Red+.

Expected stops stay silent: signals, stop signs, junctions, roundabouts, tolls, level crossings, bus stops, fuel, parking, and low-speed roads.

## Severity

One function, `levelOf` in `packages/core/severity`, runs on the phone and in the Hazard Service.

| Kind | Level |
| --- | --- |
| Hard brake | Amber |
| Unexpected stop | Red |
| Gradual stop | Amber, or Red if a queue has formed |
| Crash or emergency team | Red+ |
| Slow queue with no live beacon | Amber |

## Cloud services

| Service | Job |
| --- | --- |
| Amazon Cognito | Anonymous driver identities; console user pool with responder and admin groups |
| AWS IoT Core | MQTT over WebSockets, topic rules, retained tile state |
| Amazon Kinesis Data Streams | Ordered hazard events, 2 shards, 24 h retention |
| AWS Lambda | Hazard, Sweeper, Visibility, Incident, IoT attach, Origin hosting, tile compile |
| Amazon DynamoDB | Hazards, devices, incidents, visibility. TTL on short-lived rows |
| Amazon EventBridge | Domain bus from Hazard Service to Incident Service; Sweeper schedule |
| Amazon API Gateway | Visibility, time, incidents, Origin HTTPS |
| Amazon S3 | Drive, console, road tiles |
| Amazon CloudFront | Designated host for apps, tiles, and cached forecast |
| Amazon Polly | Hindi and English voice clips, cached on the phone |
| Amazon CloudWatch, SNS, Budgets | Logs, metrics, alarms, spend watch |
| AWS CDK | Every stack as code |

CloudFront account verification did not complete in time. The live site is served from the Origin stack: API Gateway, Lambda, and S3.

## Hosting today

- Drive: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com
- Console: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com/console/

Local work uses `pnpm mock`: an aedes broker that republishes events, applies the same cluster fold, and retains tile state.

## Privacy

Drivers need no account. Phones send hazard and queue events, not tracks. Followers never receive a device ID. Hazard rows expire. Incident rows last longer because responders need them.

## Shared core

`@kohra/core` holds contracts, estimation, detection, matching, relevance, severity, clustering, and stopping-distance physics. The Drive app, Hazard Service, console, and simulator import the same package.

Deeper design: [PRD](PRD.md), [Technical Design](TECHNICAL_DESIGN.md).
