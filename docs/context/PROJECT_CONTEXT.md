# KOHRA: project context

Working memory for agents. Every claim points to its source: (PRD x.y) is `docs/PRD.md`, (TD x.y) is `docs/TECHNICAL_DESIGN.md`, (BP x) is `docs/BUILD_PLAN.md`. If this file and the docs disagree, the docs win (PRD on behaviour, TD on implementation, BP on schedule and ownership) (PRD 0).

## The hackathon

- WeMakeDevs x AWS Winter Hacks; submission due 23:59 IST, Sunday 20 December 2026; we aim to submit at 9 PM (PRD 0, BP 5, BP 12).
- Two engineers in different cities, 50-50 split. Shreyas owns **relay and warn** (AWS account, messaging, Hazard and Visibility Services, the phone's relevance, alerts and audio, the simulator). Muhir owns **sense and respond** (sensing, detection, map matching, road tiles, app shell and screens, SOS, Incident Service, Responder Console) (PRD 0, BP 2, TD 3).
- AWS region ap-south-1 (Mumbai) only (PRD 0, ADR-11 in TD 1).
- Every commit must be dated after 8 AM on 17 December 2026 (BP 1 item 5, BP 12).

## The problem

In dense fog drivers hit vehicles that have already stopped, because they see them too late; one stop becomes a chain of crashes (PRD 1). At 80 km/h a car needs about 83 m to stop, while fog visibility can be 10 to 15 m (PRD 1, PRD 13). India recorded 34,262 fog-weather road accidents in 2022 (PRD 1). The gap: "India warns drivers about dangerous places; nobody warns them about vehicles that just stopped" (PRD 1). Early warnings cut rear-end collisions substantially in published studies (PRD 1).

Vision: a phone on the dashboard is both a beacon and a lookout; every KOHRA vehicle behind a hard-braking or unexpectedly stopped vehicle, on the same road and direction, hears a warning within about 2 seconds (PRD 2). Three verbs: sense, relay, warn (PRD 2). KOHRA is advisory only: not navigation, dashcam, driver scoring or an emergency service (PRD 2, PRD 12).

## The one core loop

1. **Sense.** A phone watches only its own vehicle and detects an unexpected stop (STOPPED), a hard brake (HARD_BRAKE), or a crash the driver reports with two taps (CRASH) (PRD 6.3, TD 8.3 to 8.6). Expected stops (signals, tolls, junctions, bus stops, fuel, parking, low-speed roads) never raise a hazard (FR-CTX-04, TD 8.5).
2. **Publish once.** The event is stored in the outbox, then published once over MQTT QoS 1 to `kohra/v1/evt/{gh5}` within 200 ms (FR-RLY-01, FR-RES-04, TD 5, TD 12.4).
3. **Fast path.** The IoT rule `kohra_evt_fast` adds server time `sts` and republishes the event, without any device ID, to `kohra/v1/hz/{gh5}`. Every phone subscribed to that tile receives it in about a second, with no Lambda in the way (FR-RLY-03, ADR-03, TD 5). Budget: 1,100 ms p95 of a 2,000 ms target (PRD 8).
4. **Follower decides.** Each follower phone subscribes to `hz` and `state` on its own tile plus 8 neighbours (FR-RLY-02). It merges the hazard into a known place, computes the level with the shared `levelOf` (FR-RLY-04, TD 10.3), and tests relevance against its own look-ahead path: within 30 m, same way and direction, same layer, ahead, follower at 15 km/h or more, not a low-speed road unless Red+ (FR-RLY-06 to 10, TD 9.3).
5. **Warn.** When the distance falls inside the warning distance (speed x lead time, with a minimum, at most 3 km), the phone plays a tone, a Polly voice line with a bucketed distance and speeding-up beeps, and turns the screen one colour with one number and one word (FR-RLY-07, PRD 6.6, PRD 7.2, TD 9.4). Audio starts within 150 ms (FR-ALR-09). It then sends an anonymous acknowledgement, which measures latency and counts warned vehicles (FR-ALR-10, TD 5).
6. **State path.** The same publish also goes through `kohra_evt_stream` (adds `did` from `clientid()`) into Kinesis `kohra-events`, partitioned by the cluster's home tile; queue, heartbeat, SOS answers and acks arrive by Basic Ingest rules (TD 5, ADR-05, ADR-06). The Hazard Service Lambda validates, rate-limits and folds the events into clusters (one per place, 150 m), tracks the queue tail, levels, clearing and expiry, and publishes a retained TileState on `kohra/v1/state/{home}` at most once per second per tile (TD 4 S2, TD 10.1 to 10.5, FR-QUE-02). It emits domain events for incidents (TD 10.6). The Sweeper expires stale clusters (TD 10.7).
7. **Followers track the tail.** Retained state gives late arrivals the picture at once; followers measure distance to the queue tail and are re-alerted when it moves back 100 m or more (FR-RLY-03, FR-QUE-03). Braking followers join the queue (QUEUE_JOIN) instead of opening new hazards, so a pileup stays one cluster (FR-DET-04, FR-TRU-04).
8. **Clear.** RESUMED drops a lone fast-path hazard at once; when every beacon has resumed and no queue member below 15 km/h has been heard for 60 s, the cluster clears and is listed in `cleared` for 60 s, so phones that alerted say "road clear" (FR-QUE-05, FR-ALR-08, FR-TRU-03, TD 11).

Hazard alerts play in every weather; visibility and Fog Mode only change safe-speed advice, the get-out advice and pileup incidents (PRD 0 glossary, FR-SPD-04).

## Never cut (BP 9)

The fast path, the one severity rule, relevance on the look-ahead path (including opposite-direction silence), the spoken alert with countdown, queue-tail tracking, the Report crash and SOS flow, spoken fault messages, and the Replay Nuh simulation with honest labels.

## Supporting features

Owners: S = Shreyas, M = Muhir (BP 2, BP 4).

| Feature | Requirements | Tier | Owner |
| --- | --- | --- | --- |
| Onboarding, consent, one-tap Start, mount check, zero touch above 10 km/h | FR-ONB-01 to 07 | P0 | M |
| Road tiles, greedy map matching, look-ahead path, stop context, stacked roads, OSM attribution | FR-CTX-01 to 06 | P0 | M (S for relevance on layers) |
| Speed estimation (Kalman filter, stillness test), detectors, heartbeat, resume, Report crash, event fields, offline detection | FR-DET-01 to 09 | P0 | M (S for the schema) |
| Fast and state paths, one severity rule, one alert per place, path test, distance window, approaching only, two-way roads, low-speed roads | FR-RLY-01 to 10 | P0 | S |
| Queue-tail tracking, slow-traffic stage, no spoken counts, console queue lines | FR-QUE-01 to 06 | P0 | S (M for the console line) |
| Five alert levels, Polly clips, distance buckets, beeps, priority, road clear, acknowledgements | FR-ALR-01 to 10 | P0 | S (M for the alert screen, FR-ALR-06) |
| Visibility source, safe speed, Fog Mode with hysteresis, speed advice | FR-SPD-01 to 06 | P0 | S (M for the speed display) |
| You're-the-hazard coach and warned count | FR-SLF-01 to 04 | P0 | M (S supplies warned count and audio) |
| Crash flow, Are you OK, SOS links, automatic incidents | FR-SOS-01 to 08 | P0 | M (S emits domain events) |
| Responder Console: sign-in, live map, incidents, emergency-team marker, metrics, simulator controls | FR-CON-01 to 06 | P0 | M (S for identity, revt rule, simulator side) |
| Validation, rate limit, lifecycle and expiry, no cascades, phone-side expiry | FR-TRU-01 to 05 | P0 | S |
| GPS gaps, held hazards, offline alerts, outbox, reconnect, spoken faults | FR-RES-01 to 06 | P0 | S (M for GPS fault lines) |
| Car and Heavy profiles | FR-PRF-01 to 03 | P0 | M (S for config) |
| Settings, consent, privacy screen | FR-SET-01 to 04 | P0 | M |
| Mobile web app: one-tap Start, stay-open rule, offline, Resume, fallbacks | FR-WEB-01 to 06 | P0 | M (S for hosting) |
| Simulator (Replay Nuh, City red lights, Two-way road), batch and live modes, metrics | FR-SIM-01 to 08 | P0 | S |
| Trace recorder, route replay, debug overlay, test areas | FR-SIM-09, 10 | P0 | M |
| HMM matcher; auto crash detection; pass-through, quarantine, false-alert rate, Prankster; fog outlook; dead reckoning; two-wheeler; incident actions, email, Emergency team scenario; people-on-road; test alerts and history; reset ID and delete data | PRD 10 P1 list | P1 (after Gate 4 only) | see REQUIREMENTS_INDEX |
| Native iPhone shell and Bluetooth mesh, in-app Responder Mode and fleet view, ERSS 112 and NHAI 1033, reputation and attestation, learned stops and dead-zone layer, learned detectors, route planner, remote config, crowd fog estimate, Android and more languages | PRD 10 P2 list | P2: designed, not built | none |

Cut items (drowsiness, tailgating, ghost tail light, convoys, wrong-way warnings, LLM features, SMS alerts to drivers, maps in Drive Mode, battery handling, evacuation cards and similar) are out of the product (PRD 10).

## Key constraints

- Web app limits: runs only while open and visible, screen kept on, not behind navigation (PRD 5, FR-WEB-03, ADR-09).
- Privacy: no accounts, anonymous Cognito IDs, no trips, event data deleted within 24 hours, incidents kept 90 days (PRD 12, NFR-08).
- Deterministic rules only, no confidence scores, no ML (PRD 2 principle 11, ADR-16).
- Honest numbers: simulated elements labelled SIMULATED; simulator results labelled "simulation estimate" (PRD 2 principle 9, FR-SIM-07).
- Cost: hackathon under US$10 by the TD estimate, under US$25 by NFR-13, with budget alarms at US$10 and US$25 (TD 19.2, NFR-13, TD 17.3).

## Schedule anchors (BP 5 to 7)

| Gate | When (IST) | Must be true (short) |
| --- | --- | --- |
| 0 Foundations | Fri 18 Dec 11 AM | Contracts merged; `pnpm mock` works; Identity, Messaging, Edge on `dev`; `stages/dev.json`; Muhir's iPhone platform test; Muhir deployed an empty stack to `sbx-muhir` |
| 1 Loop on a desk | Fri 11 PM | Simulate stop on one iPhone gives a spoken red alert with the right distance on the other; opposite carriageway silent; severity vectors in CI; latency in CloudWatch |
| 2 State path | Sat 11 AM | Retained state within 2 s; tail moves back; one alert per place; batch replay idempotent |
| 3 Field test 1 | Sat 6 PM | F1 to F4 in both cities; matcher at least 95%; crash and SOS in Safari |
| 4 P0 complete | Sun noon | Every P0 criterion tested; traceability list empty; F1 to F11 passed |
| 5 Demo ready | Sun 3 PM | `demo` from main; smoke green; field results in `tests/field/` |
| 6 Submitted | Sun 9 PM | Video, public repo, writeup |
