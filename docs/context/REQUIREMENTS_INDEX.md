# KOHRA: requirements index

Every P0 requirement from PRD 6 to 9, with owner (BP 2 split), brief (BP 4) and how its acceptance criterion is proven. Field scripts F1 to F11 and desk tests are in BP 8; property invariants are numbered as in TD 21.

Owner: **S** = Shreyas, **M** = Muhir, **S+M** = both own a part (the first-named brief carries the criterion).

Test methods: **unit** (Vitest), **property** (fast-check, TD 21 invariant number), **contract** (shared zod schemas or shared test vectors), **replay** (recorded traces through estimator, detector, matcher), **simulator** (batch scenario assertions), **desk** (route-replay desk test, BP 8), **device** (manual check on an iPhone or Android), **console** (visible on the Responder Console), **smoke** (`tools/smoke` against a deployed stage), **load**, **review** (document or payload review), **F1 to F11** (field scripts, BP 8), **blind** (5-person sound test, TD 21).

## P0 functional requirements

### Onboarding and Drive Mode (PRD 6.1)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-ONB-01 | One welcome screen: what KOHRA does, disclaimer, consent, Agree; no account | M | M-06 | device (Drive Mode in under 60 s) |
| FR-ONB-02 | Pick language (Hindi, English) and profile (Car, Heavy); changeable when stopped | M | M-06 | unit / device (persists across reload) |
| FR-ONB-03 | One Start tap: motion, audio unlock, wake lock, location; connect, load tiles, say "KOHRA is on" | M (S: connect, `on` clip) | M-05 (S-13, S-12) | device (tap to "on" line within 5 s) |
| FR-ONB-04 | Location denied blocks Drive Mode with help; motion denied runs on GPS alone | M | M-05 | device (both paths on iPhone) |
| FR-ONB-05 | Mount check 5 s still; skippable; speed-only hard brake if skipped or failed | M | M-02, M-06 | unit (calibration) + device (within 10 s) |
| FR-ONB-06 | End Drive Mode only by a 2 s hold below 10 km/h | M | M-06 | unit / device |
| FR-ONB-07 | No screen input above 10 km/h except "I'm OK" | M | M-06 | unit / desk (taps ignored with route replay) |

### Road context and map matching (PRD 6.2)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-CTX-01 | Download geohash-5 tiles (own + 8 neighbours); tile content; four areas; overrides file | M | M-01, M-05 | unit (schema, at most 512 KB compressed) + device (loads within 2 s on 4G) |
| FR-CTX-02 | On-device greedy matching with hysteresis | M | M-03 | replay (at least 95% on the 20-minute Manipal drive) + desk (correct carriageway on Yamuna) ; Gate 3 |
| FR-CTX-03 | Look-ahead path 3 km by name, class, smallest turn | M | M-03 | unit (recomputed within 1 s) |
| FR-CTX-04 | Stop context windows for expected stops | M | M-03 | unit per feature type + F4 + F9 |
| FR-CTX-05 | Stacked roads stay apart in matching and relevance | M+S | M-03, S-14 | desk (flyover tile, zero alerts) + property 3 |
| FR-CTX-06 | OpenStreetMap attribution in About and console | M | M-06, M-10 | device + console |

### Hazard detection (PRD 6.3)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-DET-01 | Kalman speed filter, GPS jump rejection, stillness test pins speed to 0 | M | M-02 | replay (parked car below 3 km/h; 30 km/h jump rejected) + property 11 + desk |
| FR-DET-02 | Unexpected-stop state machine with dwell by road class; gradual flag | M | M-04 | replay + desk (stop timing) + F1, F4, F9 |
| FR-DET-03 | Hard brake (mount rule and speed-only rule), 20 s cooldown, QUEUE_JOIN if hazard ahead | M | M-04 | replay (9 of 10 hard stops; none on 20 speed breakers, 10 potholes) + F6 |
| FR-DET-04 | Queue join and queue position; never a new hazard behind a known one | M | M-04 | simulator (every braking follower sends QUEUE_JOIN, no new cluster) + F5 + property 10 |
| FR-DET-05 | Heartbeat every 20 s with the stop point | M (S: expiry) | M-04, S-07, S-08 | unit + S-08 test (expiry 10 minutes after last heartbeat) |
| FR-DET-06 | RESUMED after above 20 km/h for 15 s | M | M-04 | F3 (road clear within 30 s) |
| FR-DET-07 | Report crash button while stopped; 2 taps; upgrades own hazard | M | M-07, M-04 | F7 + device (hidden above 10 km/h) |
| FR-DET-08 | Every event carries the listed fields (`hz`/`seq` null on queue events; `flags.manual` on a crash report); per-type rules in the TD 5 table; no device ID in payload | M+S | S-02 (schema), M-04 | contract (schema rejects a missing field on both ends) |
| FR-DET-09 | Detection never waits for the network; outbox offline | M+S | M-04, S-13 | device (airplane mode) |

### Relay, relevance and severity (PRD 6.4)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-RLY-01 | Event leaves the phone within 200 ms (MQTT QoS 1) | S | S-13, S-05 | F10 / field (publish delay p95 at most 200 ms) |
| FR-RLY-02 | Subscribe `hz` and `state` on own tile + 8 neighbours; resubscribe on tile change | S | S-13 | unit (filters) + simulator (hazard 3 km ahead reaches follower in every direction) |
| FR-RLY-03 | Fast path relay without services; state path retained tile state | S | S-04, S-07 | smoke + F10 (fast p95 at most 1.0 s) + Gate 2 (retained within 2 s) |
| FR-RLY-04 | One severity function on phone and cloud | S | S-06 | contract (shared severity vectors) + property 12 + F6 |
| FR-RLY-05 | One alert per place: cloud cluster merge and phone merge (hzs or 150 m) | S | S-06, S-07, S-14 | unit + simulator (5 stopped beacons, one alert sequence) + Gate 2 |
| FR-RLY-06 | Path test: within 30 m, same way and direction, same layer, ahead | S | S-14 | property 1, 2, 3 + F2 + simulator + desk |
| FR-RLY-07 | Warning distance = speed x lead time, min and max 3 km, per profile | S | S-14 | desk (80 km/h Red starts at 556 m) + property 4 + unit |
| FR-RLY-08 | Approaching only: not below 15 km/h, moving away or past | S | S-14 | unit + simulator (queued traffic silent; passed hazard dismissed within 2 s) + property 2 |
| FR-RLY-09 | Two-way roads: beacon's last heading sets direction | S (M: heading in match) | S-14, M-03 | simulator (two-way-road scenario) + F2 |
| FR-RLY-10 | Low-speed roads alert only for Red+ | S | S-14 | unit (stopped car in a residential lane alerts nobody) |

### Queue-tail tracking (PRD 6.5)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-QUE-01 | Members ordered along road; head frontmost beacon; tail rearmost member below 15 km/h within 60 s | S | S-06 | unit (synthetic members) + property 8 + F5 |
| FR-QUE-02 | Tile state cluster fields; published within 1 s of change, at most 1 per second per tile | S | S-07 | simulator (tail moves back within 3 s; at most 1/s under a 30-vehicle pileup) |
| FR-QUE-03 | Followers measure to the tail; re-alert when tail moves 100 m or more toward them | S | S-14 | simulator (announced distance within one 100 m bucket) + F5 |
| FR-QUE-04 | Never state a vehicle count; "vehicles stopped" | S | S-12 | review / unit (no spoken counts in any clip) |
| FR-QUE-05 | All beacons resumed but queue still slow: Amber "slow traffic ahead"; clears after 60 s | S | S-06, S-07 | simulator (Red to Amber to clear as queue drains) |
| FR-QUE-06 | Console draws each queue as a line with length and age | M | M-10 | console during a simulator run |

### Alerts and audio (PRD 6.6)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-ALR-01 | Five levels with own tone, voice and colour | S | S-12 | blind (5 people tell levels apart by sound) |
| FR-ALR-02 | Polly neural clips (hi-IN, en-IN) cached; speech synthesis fallback only | S | S-12 | device (alerts play in airplane mode) |
| FR-ALR-03 | Distance buckets 1000/500/300/200/100; lower bucket only; at least 5 s apart | S | S-14 | unit + desk (Yamuna 80 km/h sequence) |
| FR-ALR-04 | Beeps 1/s at 500 m to 4/s at 100 m and below | S | S-14, S-12 | unit + desk (beep rate follows distance) |
| FR-ALR-05 | Plays with silent switch on; routes to Bluetooth or earphones | S (M: Start sequence) | S-12, M-05 | device (silent switch on, car Bluetooth) |
| FR-ALR-06 | Full-screen colour, big number, one word; Red flashes 1 Hz unless reduce motion; vibration where supported | M | M-06 | device (readable from 1 m; no flashing with reduce motion) |
| FR-ALR-07 | Priority Red+ > Red > Amber > advice > status; no overlapping voices | S | S-12, S-14 | unit (overlapping simulated hazards) |
| FR-ALR-08 | "Road clear" once, only if an alert was spoken | S | S-14 | unit + F3 |
| FR-ALR-09 | Audio starts within 150 ms of the relevance decision | S | S-12 | device (measured) |
| FR-ALR-10 | Anonymous ack after audio starts; latency and warned counts | S (M: console metrics) | S-14, S-07, S-11 | F10 + console + CloudWatch (p50, p95 visible) |

### Visibility, Fog Mode and safe speed (PRD 6.7)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-SPD-01 | Visibility: driver setting, else forecast (15 min or 10 km), else 1,000 m; source labelled | S | S-14, S-09 | unit + desk (10 km triggers refresh; offline keeps last value with age) |
| FR-SPD-02 | Safe speed from physics, rounded down to 5, capped at limit | S | S-06 | unit (15 m Car gives 20 km/h; each profile) |
| FR-SPD-03 | Speed dominant, safe speed beneath; amber when over by more than 5 km/h | M (S: values) | M-06 | device |
| FR-SPD-04 | Fog Mode on at 1,000 m or less; first reading sets it at once; choosing Auto again sets it from the next forecast at once; off after above 1,500 m for 15 min; announced; never gates alerts | S | S-14 | unit (first clear forecast; return to Auto; hysteresis on a fog-edge replay) + desk (alerts same in and out of Fog Mode) |
| FR-SPD-05 | Advice line when over safe speed by more than 10 km/h for 10 s; at most every 3 min; never during an alert | S | S-14 | desk (at most one per 3 minutes) |
| FR-SPD-06 | Visibility in every ack | S | S-02, S-14 | contract (field present) |

### You're-the-hazard coach (PRD 6.8)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-SLF-01 | Beacon line on STOPPED or CRASH | M (S: audio engine) | M-06 | F1 + unit (once within 2 s) |
| FR-SLF-02 | Get-out line after 30 s in Fog Mode on motorway, trunk or primary | M | M-06 | desk (timed; not on other classes or outside Fog Mode) |
| FR-SLF-03 | "You are a beacon" with live warned count | M (S: `warned` in TileState) | M-06, S-07 | simulator (count rises as followers ack) |
| FR-SLF-04 | No speech on resume | M | M-06 | unit |

### Crash, SOS and incidents (PRD 6.9)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-SOS-01 | CRASH publishes Red+ at once; followers never wait | M | M-07, M-04 | F7 (followers alerted within 2 s) |
| FR-SOS-02 | Full-screen "Are you OK?" with tone, voice, countdown | M | M-07 | F7 / device (within 1 s) |
| FR-SOS-03 | I'm OK and Get help; I'm OK cancels the incident | M | M-07 | F7 + console (cancelled within 2 s) |
| FR-SOS-04 | SOS screen: Call 112, SMS to family, Share | M | M-07 | F7 / device on iPhone |
| FR-SOS-05 | Up to 3 contacts stored only on the phone | M | M-07, M-06 | review / device |
| FR-SOS-06 | Automatic incident lifecycle; pileup incidents in Fog Mode | M (S: domain events) | M-09, S-07 | F7 + console + simulator (Replay Nuh opens one pileup incident within 2 s of the third device) |
| FR-SOS-07 | Incident content without personal data | M | M-09 | review (against PRD 12 data inventory) |
| FR-SOS-08 | Coexists with iPhone Crash Detection | M | M-07, M-06 | review (disclaimer) |

### Responder Console (PRD 6.10)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-CON-01 | Cognito user pool sign-in; admin-created accounts; groups responders, admins; drivers locked out | M (S: user pool, create-responder) | M-09, M-10, S-03 | unit / smoke (driver identity cannot call the API or subscribe to console topics) |
| FR-CON-02 | Live map: clusters, queue lines, incidents, team markers, SIMULATED vehicles; 2 s updates | M | M-10 | console (Replay Nuh queue grows) |
| FR-CON-03 | Incident list sorted by level then time, with timeline | M | M-10 | console (new incident within 2 s) |
| FR-CON-04 | Emergency-team marker: Red+ for that road and direction; 2 h expiry | M (S: revt rule, Hazard TEAM handling, phone relevance) | M-10, S-04, S-07, S-14 | F11 (within 2 s; opposite direction silent) |
| FR-CON-05 | Metrics panel: latency p50 and p95, acks, clusters, incidents; 60 s refresh | M (S: metrics) | M-10, M-09, S-11 | console vs CloudWatch dashboard |
| FR-CON-06 | Simulator controls on dev and demo | M (S: simulator handles SimCommand) | M-10, S-15 | console (hidden on a stage without simulation) |

### Validation and lifecycle (PRD 6.11)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-TRU-01 | State-path validation: schema, time, STOPPED speed, matched road; invalid dropped and counted | S | S-07 | unit (synthetic invalid events rejected) |
| FR-TRU-02 | Rate limit 6 new hazards per device per 10 min | S | S-07 | load + unit |
| FR-TRU-03 | Lifecycle Active to Cleared or Expired; expiry times; listed 60 s | S | S-06, S-07, S-08 | unit (every path) + F3 |
| FR-TRU-04 | No cascades: alert-caused braking becomes a queue member | S+M | S-06, S-07, M-04 | simulator (30-vehicle pileup, one cluster) + property 10 |
| FR-TRU-05 | Phones apply the same expiry to held hazards | S | S-14, S-13 | property 9 |

### Resilience (PRD 6.12)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-RES-01 | GPS degraded: alerts without distance for 10 s, warnings pause, Fault line after 30 s; recovery line only if Fault played; late or cached timestamps do not toggle the Fault | M+S (M: GPS fault lines; S: no-distance speech) | M-05, S-14 | desk (40 s GPS gap) |
| FR-RES-02 | Hold 9 tiles' state and fast-path hazards until cleared or expired; ageing (FR-RES-03) only while offline | S | S-13 | F8 |
| FR-RES-03 | Offline alerts; older than 5 min Amber "earlier report"; older than 10 min dropped | S | S-13, S-14 | device (airplane mode, 6-minute-old hazard plays Amber) |
| FR-RES-04 | Outbox of 200 surviving reload; cloud late-event windows | S | S-13, S-07 | unit (3-minute-old STOPPED kept; 90-second-old HARD_BRAKE dropped) |
| FR-RES-05 | Reconnect backoff 1, 2, 4, 8 then 15 s with jitter; resubscribe; flush | S | S-05, S-13 | unit / device (reconnect within 20 s) |
| FR-RES-06 | Network lost more than 10 s while moving: fault line, every 5 min; "KOHRA is back" | S | S-13 | unit / F8 |

### Vehicle profiles (PRD 6.13)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-PRF-01 | Car and Heavy; change only while stopped | M | M-06 | unit (blocked above 10 km/h) |
| FR-PRF-02 | Every profile value from shared config | S | S-02 | unit (config test checks one source) |
| FR-PRF-03 | Profile in every event; console shows vehicle type | M | M-04, M-10 | console |

### Settings and privacy (PRD 6.14)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-SET-01 | Settings below 10 km/h: language, profile, visibility, contacts, privacy, about | M | M-06 | device (2 taps from Start) |
| FR-SET-02 | Language switch changes every line and word | M (S: clip sets) | M-06, S-12 | device |
| FR-SET-03 | Consent with version and time | M | M-06 | unit / device |
| FR-SET-04 | Privacy screen matches data inventory | M | M-06 | review (PRD 12) |

### Web app (PRD 6.15)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-WEB-01 | Drive Mode served over HTTPS from CloudFront | M (S: hosting) | M-05, S-10 | device (Safari iOS 17+, Chrome Android) + F1 to F4 |
| FR-WEB-02 | Start tap: motion, audio session playback, wake lock, location | M (S: audio unlock) | M-05, S-12 | device (fresh iPhone) |
| FR-WEB-03 | Stay open; wake lock retaken on return; paused line after 10 s hidden | M | M-05 | device |
| FR-WEB-04 | Offline after first load: app, clips, visited tiles | M (S: clips, held hazard) | M-05, S-12, S-13 | desk (offline reload) |
| FR-WEB-05 | Resume within 5 min; one driving tab | M | M-05 | device |
| FR-WEB-06 | Missing features degrade (vibration, sms:, Web Share, HTML audio) | M (S: HTML audio fallback) | M-05, M-07, S-12 | device on iPhone Safari |

### Simulator and test tools (PRD 6.16)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-SIM-01 | IDM traffic; fog perception; KOHRA drivers react to alerts | S | S-15 | simulator (chain collision at 15 m, 0% adoption) |
| FR-SIM-02 | Collision at zero gap; crashed vehicles become obstacles; impact speed | S | S-15 | unit |
| FR-SIM-03 | Equipped vehicles run `@kohra/core`; live mode as virtual devices with `flags.sim` | S | S-15 | console (simulated beacons, queues, incidents from the real services) |
| FR-SIM-04 | Scenarios Replay Nuh, City red lights, Two-way road | S | S-15 | simulator (each from console or CLI) |
| FR-SIM-05 | Batch mode, 5 adoption levels x 20 seeds, results table | S | S-15 | simulator (reproducible from seed) |
| FR-SIM-06 | Live mode on console, with and without KOHRA side by side | S+M | S-15, M-10 | console (full Replay Nuh) |
| FR-SIM-07 | Results labelled "simulation estimate"; parameters in README | S (M: console label) | S-15, M-10 | review |
| FR-SIM-08 | Live metrics: acks feed latency into CloudWatch and console | S (M: panel) | S-07, S-11, M-10 | console vs CloudWatch |
| FR-SIM-09 | Trace recorder, route replay, debug overlay | M | M-08 | replay (deterministic) + desk (Red at about 556 m) |
| FR-SIM-10 | Test areas with lowered thresholds, TEST AREA, `flags.test`, dev and demo only | M (S: Hazard accepts `flags.test` per stage) | M-04, S-07 | desk (overlay shows override; flag present) |

### Map view (PRD 6.17, added 19 Dec, Q54)

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| FR-MAP-01 | Map button opens a full-screen map; Back returns; both at any speed; speed stays visible | S | Map view | unit (engine open and close while moving) + device |
| FR-MAP-02 | Roads from loaded tiles, own position and heading, follow, pan, Recenter; Amazon Location style underneath when `mapKey` is set | S | Map view | unit (road collection from tiles) + device (offline) |
| FR-MAP-03 | Held hazards drawn at their place by level with their word | S | Map view | unit (scene from held hazards) + desk (`pnpm mock`) |
| FR-MAP-04 | Queue line along the road from head back to tail; smallest turn at joins, stops past `path.maxTurnDeg` | S | Map view | unit (trace across joined ways, stay on the main road at a side road) |
| FR-MAP-05 | Braking zone behind each tail: stopping distance at current speed, at least `map.brakeZoneMinM` | S | Map view | unit (83 m at 80 km/h Car; minimum when parked) |
| FR-MAP-06 | Any alert replaces the map at once; the map returns after | S | Map view | unit (screen choice) + desk |
| FR-MAP-07 | No other users on the map; nothing new leaves the phone | S | Map view | review (no new topic, event or field) |

## Non-functional requirements (PRD 8)

The PRD gives NFRs no tier; they are listed here because Gate 4 and the submission depend on them.

| ID | Summary | Owner | Brief | How tested |
| --- | --- | --- | --- | --- |
| NFR-01 | Latency p50 at most 1.0 s, p95 at most 2.0 s (fast); state path p95 at most 2.0 s | S | S-04, S-05, S-07, S-13, S-14 | F10 + CloudWatch alarm |
| NFR-02 | Designed for 100,000 sessions, 2,000-subscriber tile | S | S-04, S-13 (design), S-15 | review (design and simulator only) |
| NFR-03 | No position stream; at most 100 messages per driver-hour outside hazards | S+M | S-13, M-04 | measured |
| NFR-04 | Managed multi-AZ services; phone keeps working offline | S+M | all | review + F8 |
| NFR-05 | Battery measured and reported | M+S | field | measured |
| NFR-06 | Mobile data measured; tiles cached 7 days | M+S | M-05, S-13 | measured |
| NFR-07 | TLS 1.2+, short-lived credentials, own identity only, least privilege | S | S-03, S-04, S-10 | smoke (connecting as another client ID fails) + review |
| NFR-08 | No personal data; anonymous IDs; event data deleted within 24 h; incidents 90 days | S+M | S-07, M-09 | review (TTL settings) |
| NFR-09 | Accessibility: audio first, flashing alert, screen-reader labels, colour never the only signal | M | M-06 | device |
| NFR-10 | Localisation: text and audio externalised; Hindi and English | M+S | M-06, S-12 | review |
| NFR-11 | One TS monorepo; core coverage at least 80%; versioned contracts; IaC; one command per stage | S | S-01, S-02 | CI (coverage report) |
| NFR-12 | Hazard ID in every log and metric path; dashboard; latency alarm | S | S-07, S-11 | console / CloudWatch |
| NFR-13 | Under US$0.001 per driver-hour at scale; hackathon under US$25 with budget alarms | S | S-11 (budgets), all infra | review + AWS Budgets |
| NFR-14 | Core has no platform dependency | S+M | all core briefs | lint rule / review |
| NFR-15 | ODbL attribution; Open-Meteo non-commercial | M+S | M-06, M-10, S-09 | review |

## Edge cases (PRD 9)

All P0 except EC-27, which is P0 for validation and rate limits and P1 for quarantine.

| ID | Situation | Owning rule | Owner | How tested |
| --- | --- | --- | --- | --- |
| EC-01 | Red light or signal queue | FR-CTX-04, FR-RLY-08 | M, S | F4, F9, unit |
| EC-02 | Signal missing from OSM | FR-CTX-01 | M | overrides file; F9 |
| EC-03 | Toll plaza queue | FR-CTX-04 | M | unit |
| EC-04 | Highway traffic jam is Red "vehicles stopped" | FR-DET-02 | M | replay / review of wording |
| EC-05 | Gentle pull-over is Amber until a second device | FR-RLY-04 | S | contract vectors + property 13 |
| EC-06 | Bus at unofficial stop Amber; at mapped stop nothing | FR-RLY-04, FR-CTX-04 | S, M | unit |
| EC-07 | Two phones in one vehicle: one alert | FR-RLY-05 | S | unit |
| EC-08 | Phone in pocket: speed-only hard brake | FR-DET-03 | M | replay |
| EC-09 | Potholes, speed breakers | FR-DET-03 | M | replay |
| EC-10 | Dual carriageway | FR-CTX-02 | M | desk (Yamuna) |
| EC-11 | Flyover, parallel service road | FR-CTX-05, FR-RLY-06 | M, S | desk + property 1, 3 |
| EC-12 | Two-way undivided road | FR-RLY-09 | S | simulator two-way-road |
| EC-13 | GPS loss in tunnel | FR-RES-01 | M, S | desk (GPS gap) |
| EC-14 | City GPS multipath | FR-RES-01, FR-RLY-10 | M, S | unit |
| EC-15 | Network dead zone | FR-RES-02 to 06 | S | F8 |
| EC-16 | Beacon phone dies | FR-TRU-03 | S | unit (S-08 expiry) |
| EC-17 | Driver walks away with phone | FR-DET-05 | M | unit |
| EC-18 | Follower turns off before the hazard | FR-CTX-03 | M, S | desk (dismissed within 2 s) |
| EC-19 | Stopped vehicle in another lane | FR-RLY-06 | S | unit |
| EC-20 | Unequipped vehicles in queue | FR-QUE-04 | S | review |
| EC-21 | Warned driver brakes hard | FR-DET-04 | M | simulator |
| EC-22 | Several hazards ahead: highest level, then nearest | FR-ALR-07 | S | unit |
| EC-23 | Crash and team at one place: one place, Red+ | FR-RLY-05 | S | unit |
| EC-24 | Phone clock wrong | FR-DET-08 | S (clock offset in iot/messaging) | unit |
| EC-25 | KOHRA hidden | FR-WEB-03 | M | device |
| EC-26 | Forecast clear but fog dense | FR-SPD-01, FR-SPD-04 | S | unit |
| EC-27 | Prankster or GPS spoofing | FR-TRU-01, 02 (P0); FR-TRU-06 (P1) | S | unit, load |
| EC-28 | Simulated vehicles near real ones | FR-SIM-03 | S | review (flag, stages) |
| EC-29 | Level crossing closed | FR-CTX-04 | M | unit |
| EC-30 | Hazard near a tile edge | FR-RLY-02, TD 10.1 | S | simulator / unit |
| EC-31 | Very dense tile | FR-QUE-02, FR-TRU-02 | S | simulator |
| EC-32 | Wrong way on a one-way road | FR-CTX-02 | M | unit |
| EC-33 | Outside built map areas | FR-CTX-01 | M | device / unit |

## P1, after Gate 4 only, in PRD 10 order (owners from BP 2)

1. Hidden Markov model map matcher (FR-CTX-07): M. Exception: built before Gate 4 if the greedy matcher misses FR-CTX-02 at Gate 3 (BP 9).
2. Automatic crash detection (FR-DET-10): M.
3. Pass-through clearing, quarantine, false-alert rate and the Prankster scenario (FR-DET-11, FR-TRU-06, FR-TRU-07, FR-SIM-04): S, with M adding the PASS_THROUGH detector.
4. Fog outlook banner and line (FR-SPD-07): S.
5. Dead reckoning in GPS gaps (FR-RES-07): M.
6. Two-wheeler profile (FR-PRF-04): M.
7. Incident actions, responder email and the Emergency team scenario (FR-CON-07, FR-SOS-09, FR-SIM-04): M, with S adding the Emergency team scenario.
8. People-on-road button (FR-SLF-05): M.
9. Test alerts and alert history (FR-ONB-08, FR-ALR-11): S.
10. Reset ID and delete my data (FR-SET-05): S for reset ID; M for the delete-my-data endpoint.

## P2

Designed, not built: FR-WEB-07, FR-RES-08, FR-CON-08, FR-SOS-10, FR-TRU-08 and the rest of the PRD 10 P2 list.
