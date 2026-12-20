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

### Topics

| Topic | Direction | Carries |
| --- | --- | --- |
| `kohra/v1/{stage}/evt/{tile}` | Phone to IoT Core | HARD_BRAKE, STOPPED, CRASH, RESUMED |
| `kohra/v1/{stage}/hz/{tile}` | IoT Core to phones | Fast-path hazard, no device ID |
| `kohra/v1/{stage}/state/{tile}` | Hazard Service to phones, retained | Tile state: clusters, levels, queue tails |
| `$aws/rules/kohra_evt_state_{stage}` | Phone to Basic Ingest | QUEUE_JOIN, QUEUE_POS, HEARTBEAT, SOS_OK, SOS_HELP |
| `$aws/rules/kohra_ack_{stage}` | Phone to Basic Ingest | Acknowledgements, for latency and the warned count |
| `$aws/rules/kohra_revt_{stage}` | Console to Basic Ingest | Responder events |
| `kohra/v1/{stage}/ops/clusters`, `ops/incidents` | Cloud to console | Cluster and incident changes |
| `kohra/v1/{stage}/sim/{run}`, `simctl` | Simulator and console | Simulation frames and commands |

A tile is a geohash-5 cell, about 5 km across. A phone subscribes to the `hz` and `state` topics of its own tile and the 8 around it.

### Latency budget

The target is beacon event to follower audio in under 2 s at p95 on 4G. The per-step budget adds up to 1.1 s:

| Step | Budget (p95) |
| --- | --- |
| Phone stores the event in its outbox and publishes it | 200 ms |
| Mobile uplink to AWS IoT Core in Mumbai | 300 ms |
| Topic rule republishes to the tile | 100 ms |
| Broker to follower, mobile downlink | 300 ms |
| Follower relevance test | 50 ms |
| Audio playback starts | 150 ms |

Detection time comes before this budget: a hard brake is confirmed about 1 s after it starts, and an unexpected stop is sent 0 to 10 s after the vehicle halts, depending on road class. The console Metrics page reports live p50 and p95 from acknowledgements.

## What the phone decides

The follower phone, not the cloud, decides whether to warn:

1. Match the GPS fix to a road and direction.
2. Keep a 3 km look-ahead path.
3. Keep a hazard only if it is ahead, on the same road and direction, and inside the warning distance.
4. Play the highest level, then the nearest place.

Warning distance is speed times lead time, with a floor, capped at 3 km.

| Level | Car lead time | Heavy lead time | Minimum distance |
| --- | --- | --- | --- |
| Amber | 12 s | 15 s | 120 m |
| Red | 25 s | 30 s | 200 m |
| Red+ | 35 s | 40 s | 400 m |

A follower below 15 km/h, moving away from the hazard, or already past it is not warned, so queued traffic stays quiet.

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

## Stacks

| Stack | Holds |
| --- | --- |
| Ci | GitHub OIDC deploy role |
| Identity | Cognito identity pool for drivers, user pool for responders and admins |
| Messaging | IoT topic rules, Kinesis stream |
| Hazard | Hazard Service, Sweeper, hazard and device tables, dead-letter queue |
| Observability | Dashboard, alarms, SNS topic, budget |
| Incident | Incident Service, incidents table, console API with a Cognito JWT authorizer |
| Visibility | Open-Meteo cache, visibility and time API, refresh every 15 minutes |
| Origin | HTTPS origin on API Gateway and Lambda, web and tile buckets, on-demand tile compile |
| Edge | CloudFront distribution, deployed after account verification |

## Incidents

The Hazard Service emits domain events to EventBridge, and the Incident Service turns them into incidents. A CRASH opens an unconfirmed crash incident. It becomes confirmed on Get help, when the 15 s countdown ends, or when a second device stops or queues at the same place; cancelled on I'm OK; resolved when the place clears or expires. In Fog Mode, three or more devices or 300 m of queue at one place opens a confirmed pileup incident. Incidents carry time, place, road, level, member count, queue length and SOS state. They never carry names, phone numbers or device IDs.

## When things fail

| Failure | What happens |
| --- | --- |
| The phone loses network | Events wait in an outbox (up to 200, surviving a reload) and go out in order on reconnect. Hazards already held keep alerting: older than 5 minutes they are announced as Amber "earlier report", older than 10 minutes they are dropped. |
| An event arrives late | The cloud keeps it only while it still matters: braking and queue events under 60 s old, stops, crashes, heartbeats and resumes under 10 minutes old. |
| A device clock is wrong | Events more than 60 s ahead of server time are dropped. Every event also gets a server timestamp on arrival. |
| A Hazard Service batch keeps failing | Kinesis retries, splits the batch, and finally sends it to an SQS dead-letter queue, so the stream keeps moving. |
| A beacon disappears | With no heartbeat, its hazard expires: Amber after 90 s, Red after 10 minutes, a crash after 30 minutes. The Sweeper runs every minute and updates retained state. |
| One device floods events | It can open at most 6 hazards in 10 minutes. |
| GPS drops out | Alerts continue from the last road match for up to 10 s, without a spoken distance. After 10 s warnings pause and the screen shows GPS lost; after 30 s the phone says so. |

Alarms email the team on p95 latency over 2 s, error rate over 1%, Kinesis iterator age over 5 s, dead-letter messages and IoT rule throttling. A monthly budget alerts at $10 and $25.

## Hosting today

- Drive: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com
- Console: https://f43wj4ecu2.execute-api.ap-south-1.amazonaws.com/console/

Local work uses `pnpm mock`: an aedes broker that republishes events, applies the same cluster fold, and retains tile state.

## Privacy

Drivers need no account. Phones send hazard and queue events, not tracks. Followers never receive a device ID. Hazard rows expire. Incident rows last longer because responders need them.

## Shared core

`@kohra/core` holds contracts, estimation, detection, matching, relevance, severity, clustering, and stopping-distance physics. The Drive app, Hazard Service, console, and simulator import the same package.

Deeper design: [PRD](PRD.md), [Technical Design](TECHNICAL_DESIGN.md).
