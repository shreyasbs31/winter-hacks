# KOHRA: glossary

Exact meanings from the docs. (PRD x.y) = `docs/PRD.md`, (TD x.y) = `docs/TECHNICAL_DESIGN.md`, (BP x) = `docs/BUILD_PLAN.md`. The PRD glossary is in PRD 0.

## Core domain terms

| Term | Meaning | Source |
| --- | --- | --- |
| Hazard | Something on the road that following traffic may hit: a vehicle braking hard, a vehicle stopped where stopping is unexpected, a crash, or an emergency team on the road | PRD 0 |
| Beacon | The phone in a hazard vehicle that announces it. In the cloud, a cluster member with role BEACON (STOPPED, CRASH, emergency team; HARD_BRAKE beacons also exist and expire after 90 s) | PRD 0, TD 7, TD 10.2, TD 10.3 |
| Follower | Any KOHRA vehicle behind a hazard, travelling toward it on the same road and direction | PRD 0 |
| Place | All hazards on one road, in one direction and on one layer within 150 m of each other; KOHRA gives one alert per place | PRD 0, FR-RLY-05 |
| Cluster | The cloud's record of a place: its members, head, tail and level. ID `C-` plus the `hz` that opened it | PRD 0, TD 5, TD 10.2 |
| Home tile | The tile where a cluster was first opened; every event about that cluster is processed under it (Kinesis partition key) | PRD 0, ADR-06 |
| Tile | A geohash-5 cell, about 4.9 km north to south and 4.3 km east to west in north India; the unit of message fan-out | PRD 0 |
| `gh5` | A geohash-5 tile ID; in an Event, the phone's current tile (the `evt` topic suffix) | TD 5 |
| `home` | In an event: the tile of the cluster that `ref` names; for an `hz` ref, the tile that hazard was published on; the phone's current tile when `ref` is null. Kinesis partitions by it | TD 5 |
| `hz` | Hazard ID: a ULID a phone creates when its vehicle starts a hazard (HARD_BRAKE, STOPPED or CRASH), never derived from the device. At most one own hazard at a time; a STOPPED within 90 s of its HARD_BRAKE reuses it; CRASH upgrades it; HEARTBEAT and RESUMED carry it; after RESUMED or expiry the next hazard gets a new one. Queue events and acks carry no `hz` of their own; SOS_OK and SOS_HELP carry the crash's `hz` with the next `seq` | TD 5, ADR-17 |
| `seq` | Counter of a beacon's events within one hazard, from 0. The cloud ignores a beacon event whose `seq` is not higher than the stored one | TD 5, TD 10.2 |
| `ref` | What a queue event or ack refers to: a cluster ID (`C-...`) when known from tile state, else the `hz` of the fast-path hazard it reacted to. A beacon event sets `ref` to a known cluster whose head or tail lies within 150 m along the phone's look-ahead path, or null (TD 8.4 still says "same way and direction"; TD 5 wins, Q40) | TD 5, TD 9.3 |
| `t` | Event time: device time corrected by the server clock offset, in ms | TD 5, TD 8.8 |
| `sts` | Server timestamp added by the IoT rules | TD 5 |
| `did` | Device ID = the Cognito identity ID = the MQTT client ID; added only by the stream rules from `clientid()`, never in a payload a follower receives | TD 4 S1, TD 5 |
| `s` (road) | Metres along the matched way in the direction of travel; larger `s` is further ahead | TD 5, TD 10.3 |
| `dir` (road) | +1 or -1 against the way's drawing order | TD 5 |
| `layer` | OSM layer value; with bridge and tunnel flags keeps stacked roads apart | TD 7, FR-CTX-05 |
| `cls` / road class | motorway, trunk, primary, secondary, tertiary, unclassified, residential, service, living street, track (tile codes 0 to 9) | TD 7 |
| Low-speed roads | residential, service, living street, track: only Red+ alerts; stops there are expected | FR-RLY-10, FR-CTX-04 |
| Eligible road classes (for STOPPED) | motorway, trunk, primary, secondary, tertiary, unclassified | FR-DET-02, TD 8.4 |
| `decel` | Peak filtered deceleration in the previous 10 s, m/s² | TD 5 |
| Head | The live beacon with the largest `s` on the cluster's way (the opening beacon's way); a beacon on another way only when none is live on the cluster's way (nearest the previous head); with no live beacon, the queue member nearest the previous head. Carries `lat, lon, way, dir, layer, s`. PRD: the frontmost beacon | FR-QUE-01, TD 10.3 |
| Queue tail | The rearmost stopped or crawling KOHRA vehicle behind a hazard: the member farthest behind the head among those below 15 km/h heard within 60 s; same way by `s` (larger `s` than the head never counts), other ways by straight-line distance from the head; with none, the tail equals the head. Carries `lat, lon, way, dir, layer, s`. `qlen` along the road on one way, else straight-line. Where the next crash happens; followers measure distance to it | PRD 0, FR-QUE-01, TD 10.3 |
| `qlen` | Queue length: distance from head to tail along the road (straight line when members span ways) | TD 10.3, FR-QUE-02 |
| Queue member | A device that sent QUEUE_JOIN behind a known hazard; role QUEUE; expires 60 s after its last update | FR-DET-04, TD 10.2, TD 10.3 |
| `queueAhead` | Phone-side condition: a known hazard or cluster of Amber or higher on the look-ahead path within 300 m ahead, or an alert played in the last 60 s for a target still within 1.5 times its warning distance | TD 8.4 |
| Look-ahead path | The road a vehicle will most likely travel in the next 3 km from its matched road and direction: same road name, then same or higher class, then the smallest turn under 60°; recomputed when the match leaves it or under 1.5 km remains | PRD 0, FR-CTX-03, TD 9.2 |
| Road context | What the map says about where a vehicle is: road, direction, class, layer, nearby signals, junctions, tolls, bus stops, fuel stations, parking | PRD 0 |
| Stop context | The classification of a stop as expected or not, from the features within their windows along the matched road | FR-CTX-04, TD 8.5 |
| Expected stop | A stop the road context explains (signal, stop or give-way sign 80 m ahead or 15 m behind; junction or roundabout 40 m; toll 400 m ahead; level crossing 200 m ahead; bus stop 30 m; fuel or parking 50 m; low-speed road class; no road within 30 m). Never a hazard on its own | PRD 0, FR-CTX-04, TD 8.5 |
| Level | Alert severity: Amber, Red or Red+ | PRD 0, PRD 6.4 |
| Amber | HARD_BRAKE; a gradual STOPPED; a place with queue members but no live beacon ("slow traffic ahead"); a held hazard older than 5 minutes ("earlier report") | PRD 6.4, FR-RES-03, PRD 7.2 |
| Red | A non-gradual STOPPED, or a gradual one once 2 or more distinct devices are in the place | PRD 6.4, TD 10.3 |
| Red+ (`RED_PLUS`) | CRASH, or an emergency team marked on the console | PRD 6.4, TD 9.3, TD 10.3 |
| Clear, Fault | The two non-hazard alert levels: road clear; KOHRA cannot fully protect you right now | FR-ALR-01, PRD 7.2 |
| `levelOf` | The one severity function in `@kohra/core/severity`, used unchanged by phone, cloud and simulator, for a beacon and for a cluster (returns level and kind) | TD 10.3, FR-RLY-04, ADR-16 |
| `kind` | Picks the voice line: CRASH, TEAM, STOPPED, HARD_BRAKE or SLOW; kind of the highest-level live beacon (CRASH before TEAM before STOPPED before HARD_BRAKE) | TD 5, TD 10.3 |
| Gradual stop | A stop whose peak filtered deceleration in the previous 10 s was below 2 m/s²; STOPPED with `flags.gradual`; Amber until a second device stops or queues there | FR-DET-02, PRD 6.4, TD 8.4 |
| Emergency stop | Filtered deceleration of 4.5 m/s² or more in the previous 10 s; STOPPED is sent with 0 s wait | FR-DET-02, TD 8.4 |
| Dwell (wait) | How long a vehicle must stay still before STOPPED: 0 s emergency, 3 s motorway or trunk, 6 s primary or secondary, 10 s tertiary or unclassified | FR-DET-02, TD 8.4 |
| Warning distance | `min(3000, max(Dmin, v × T))` with lead time T by profile and level | FR-RLY-07, PRD 13 |
| Lead time | Car Amber 12 s, Red 25 s, Red+ 35 s; Heavy 15, 30, 40 s; minimums 120, 200, 400 m | FR-RLY-07, PRD 6.13 |
| Closing time | `d / v` to the hazard or tail | PRD 13 |
| Safe speed | The highest speed at which a vehicle can stop within the current visibility, with the profile's reaction time and braking, rounded down to 5 km/h, capped at the speed limit | PRD 0, FR-SPD-02, PRD 13 |
| Visibility | Distance in metres at which a driver can see an obstacle; from the driver's setting, else the forecast, else 1,000 m | PRD 0, FR-SPD-01 |
| Fog Mode | On when visibility is 1,000 m or less. The first reading of a drive sets it at once, and choosing Auto again sets it from the next forecast at once; after it has been on, it turns off only after above 1,500 m for 15 minutes. Turns on safe-speed advice, the get-out advice and pileup incidents; never changes which hazards alert | PRD 0, FR-SPD-04 |
| Drive Mode | The driving session started by the one Start tap (motion, audio, wake lock, location), ended only by a 2 s hold below 10 km/h | FR-ONB-03, FR-ONB-06 |
| Fast path | The broker rule `kohra_evt_fast` relays a hazard event to all phones on its tile without waiting for any service | FR-RLY-03, ADR-03 |
| State path | The stream to the Hazard Service, which publishes each tile's merged state (places, queue tails, levels, clears) retained | FR-RLY-03, ADR-03 |
| TileState | Retained per-tile snapshot on `kohra/v1/state/{gh5}` with clusters and `cleared`; `seq` increases per publish | TD 5 |
| `cleared` | IDs of clusters cleared or expired in the last 60 s, so phones that alerted say "road clear" | TD 5, FR-TRU-03 |
| `hzs` | The hazard IDs of a cluster's beacons, so a phone can merge a fast-path hazard into its cluster | TD 5 |
| `warned` / warned count | Number of distinct devices that acknowledged an alert for the cluster (`warnedBy` hashed set, capped at 10,000) | TD 5, TD 7, TD 10.2, FR-SLF-03 |
| Held hazard / hazard cache | Hazards the phone keeps from its 9 tiles' state and the fast path, up to 10 minutes, so they alert offline | FR-RES-02, TD 12.2 |
| Earlier report | Only while disconnected: a held hazard whose age (from the later of its last update and the moment the connection dropped) exceeds 5 minutes is announced as Amber `amber_old`; over 10 minutes it is dropped. While connected a hazard lasts until `cleared` or `expires` | FR-RES-02, FR-RES-03, TD 14.1 |
| Outbox | Events held on the phone (IndexedDB, up to 200) before publishing and sent in order with original time on reconnect | PRD 0, FR-RES-04, TD 12.4 |
| Late event | An event with `sts - t` over 60 s; kept only up to 60 s old (HARD_BRAKE, queue events) or 600 s old (STOPPED, CRASH, HEARTBEAT, RESUMED) | FR-RES-04, TD 10.5 |
| Distance bucket | The largest of 1,000, 500, 300, 200, 100 m at most the distance; a new voice line only when a lower bucket is reached, at least 5 s apart | FR-ALR-03, TD 9.4 |
| Tail jump | Distance shrinking by 100 m or more between updates; triggers a re-announcement | FR-QUE-03, TD 9.4 |
| `src` | Ack source: `fast`, `state` or `cache` | TD 5 |
| Incident | A crash or a forming pileup shown to responders: CRASH or PILEUP; UNCONFIRMED, CONFIRMED, CANCELLED, RESOLVED | PRD 0, FR-SOS-06, TD 5 |
| Responder | Police, highway patrol, ambulance or tow crew using the Responder Console | PRD 0 |
| Emergency team / TEAM marker | A responder's marker on a road with a protected direction; Red+ for followers; removed by a responder or after 2 hours (`until`) | FR-CON-04, TD 5, TD 13.1 |
| Coach (you're-the-hazard) | Voice lines for the beacon's own driver: the beacon line, then the get-out advice after 30 s in Fog Mode on motorway, trunk or primary | FR-SLF-01, FR-SLF-02 |
| Get-out advice | "If it is safe, get out and stand away from the road, behind the barrier." | FR-SLF-02, PRD 7.3 |
| Advice | Spoken safe-speed advice in Fog Mode when more than 10 km/h above safe speed for 10 s, at most every 3 minutes | FR-SPD-05, PRD 7.2 |
| Pileup incident | In Fog Mode, a cluster with 3 or more devices or a 300 m queue opens a CONFIRMED pileup incident | FR-SOS-06, TD 10.6 |
| Test area | A configured box (Manipal campus test road, one road in Muhir's city) where every road counts as secondary, hard brake counts from 20 km/h and a stop after 15 km/h; TEST AREA shown and `flags.test` set; dev and demo only | FR-SIM-10, TD 8.5 |

## Event types (PRD 6.3, TD 5)

| Type | Meaning | Topic | Level |
| --- | --- | --- | --- |
| HARD_BRAKE | Sudden strong deceleration from speed | `evt` (fast and state) | Amber |
| STOPPED | Stopped where the road context does not explain a stop | `evt` | Red (Amber when gradual) |
| CRASH | Crash reported by the driver (automatic detection is P1) | `evt` | Red+ |
| RESUMED | A beacon is moving normally again (above 20 km/h for 15 s) | `evt` | Ends its hazard |
| HEARTBEAT | A beacon is still stopped (every 20 s), carries the stop point | `kohra_evt_state` | Keeps its hazard alive |
| QUEUE_JOIN | Slowed or stopped behind a known hazard | `kohra_evt_state` | Extends the queue tail |
| QUEUE_POS | A queue member's new position or speed (25 m or 30 s) | `kohra_evt_state` | Moves the queue tail |
| SOS_OK, SOS_HELP | The driver's answer after a crash | `kohra_evt_state` | Updates the incident |
| PASS_THROUGH (P1) | Drove through a hazard's position at speed | `kohra_evt_state` | Evidence the hazard is gone |
| TEAM_ON, TEAM_OFF | Responder marker placed or removed (ResponderEvent) | `kohra_revt` | Red+ / removes |

## Flags (FR-DET-08, TD 5)

| Flag | Meaning | Source |
| --- | --- | --- |
| `noMotion` | The phone has no motion data (motion permission denied or broken): Drive Mode runs on GPS alone, hard braking uses the speed-only rule, no stillness test or zero-velocity update | FR-ONB-04, TD 8.2, BP 9 |
| `noMount` | No calibrated mount (mount check skipped or failed, or calibration reset): hard braking uses the speed-only rule (40 km/h, 20 km/h drop in 3 s) | FR-ONB-05, FR-DET-03, TD 8.3, EC-08 |
| `gradual` | Peak deceleration in the previous 10 s below 2 m/s² | FR-DET-02 |
| `fog` | Fog Mode was on; drives the cluster fog flag and PileupForming | TD 10.3 |
| `sim` | Simulated (simulator, route replay); dev and demo only | FR-SIM-03, TD 10.5, TD 12.7 |
| `test` | Sent inside a test area; dev and demo only | FR-SIM-10, TD 10.5 |

## Sensing and matching (Muhir's area, needed to read interfaces)

| Term | Meaning | Source |
| --- | --- | --- |
| Stillness test | Over 1 s, std of acceleration magnitude below 0.25 m/s² and mean rotation below 3 °/s; feeds the speed filter only | TD 8.2 |
| Zero-velocity update | Filter update with v = 0 while still and GPS speed below 2 m/s | TD 8.2, FR-DET-01 |
| `uz`, `ux` | Learned down and forward axes of the mounted phone | TD 8.2 |
| Mount check | 5 s still in the mount to learn down; forward learned while driving | FR-ONB-05, TD 8.2 |
| `vEst`, `aEst` | Filtered speed and longitudinal acceleration from the Kalman filter; the only speed inputs detectors and relevance use | TD 8.2, BP 2 interfaces |
| Greedy matcher | Per-fix candidate cost (distance, heading, link) with hysteresis; HMM matcher is P1 | TD 9.1, ADR-18 |
| Match result | `{ way, dir, s, lateral, cls, layer, name }` | TD 9.1 |

## Product, stages and process

| Term | Meaning | Source |
| --- | --- | --- |
| Stage | `dev` (shared, CI), `demo` (gates and judging), `sbx-<name>` sandboxes | TD 15.2 |
| Gate | Joint checkpoint 0 to 6 with a checklist | BP 7 |
| Brief | One unit of P0 work for an AI agent, S-01 to S-15 (Shreyas), M-01 to M-10 (Muhir) | BP 4 |
| P0, P1, P2, Cut | Core loop by Gate 4; after Gate 4 in order; designed not built; out of product | PRD 0, PRD 10 |
| Field scripts F1 to F11 | Low-speed real-road tests in their remote form | BP 8 |
| Desk tests | Route-replay and simulator tests at highway speeds | BP 8 |
| Route replay | Drives a virtual position along a tile road at a set speed with synthetic motion; publishes with `flags.sim` | FR-SIM-09, TD 12.7 |
| Trace recorder | Records raw GPS and motion on the phone for replay | FR-SIM-09 |
| Debug overlay | Shows match, path and why each hazard was or was not alerted (`?debug=1`) | FR-SIM-09, TD 12.7 |
| Simulate stop / Simulate resume | Developer buttons that emit a canned STOPPED / RESUMED | BP 2, BP 7 |
| `pnpm mock` | Local aedes MQTT broker over WebSocket plus `tools/fake-hazards` | BP 1, BP 7 |
| IDM | Intelligent Driver Model, the simulator's car-following model | FR-SIM-01, TD 13.2 |
| Replay Nuh | Simulator scenario: expressway, 30 vehicles, 15 m visibility, a heavy vehicle stops suddenly | FR-SIM-04, TD 13.2 |
| Adoption | Share of simulated vehicles equipped with KOHRA (0, 10, 30, 60, 100%) | FR-SIM-05 |
| SIMULATED badge | Label on every simulated element | FR-SIM-03, FR-SIM-06 |
| Basic Ingest | IoT Core feature: publishing to `$aws/rules/<rule>` sends straight to one rule with no messaging charge | ADR-05, TD 5 |
| Retained message | IoT Core keeps the last message on a topic and delivers it to new subscribers; at most 1 retained publish per second per topic | TD 4 S2, TD 18.2 |
| ULID | Sortable random ID used for `hz` and marker `id` | TD 5 |
| `ver` | Optimistic-concurrency counter on cluster items | TD 7 |
| META item | Per-tile item holding the TileState `seq` and `lastPublishedAt` | TD 7 |
| Sweeper | Lambda that expires clusters every 15 s within a 1-minute schedule | TD 10.7 |
| Domain events | ClusterOpened, ClusterEnded, CrashReported, CrashConfirmed, CrashCancelled, PileupForming on `kohra-bus` | TD 10.6 |
| AlertLatencyMs | `play - et` from fast-path acks whose audio started within 1 s of receipt | TD 17.1 |
| LeadTimeS | Distance / speed at alert | TD 17.1 |
| Rate limit | At most 6 new hazards per device per 10 minutes on the state path | FR-TRU-02, TD 10.5 |
| Quarantine (P1) | Device refuted 3 times in 24 h has events dropped on both paths for 24 h | FR-TRU-06 |
| Pass-through (P1) | Follower passing a hazard's head above 30 km/h | FR-DET-11 |
| ADR | Architecture decision record, ADR-01 to ADR-19 | TD 1 |
