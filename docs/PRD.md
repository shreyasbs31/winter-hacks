# KOHRA: Product Requirements Document

Dec 17, 2026 · @Shreyas

## 0. Document control

This document set is the single source of truth for KOHRA v1.1: what we build for WeMakeDevs x AWS Winter Hacks (submission due Dec 20, 2026, 23:59 IST) and the product design that continues after it.

| Field | Value |
| --- | --- |
| Product | KOHRA (Hindi for fog): phones that stop fog pileups |
| Version | 1.1 |
| Status | Baseline for build |
| Team | 2 engineers, fully remote in different cities. Work is split 50-50 and each owns a path from phone to cloud. Shreyas owns relay and warn: the AWS account and its credits, messaging, the Hazard and Visibility Services, the phone’s relevance, alerts and audio, and the simulator. Muhir owns sense and respond: sensing, detection, map matching, road tiles, the driver app’s shell and screens, SOS, the Incident Service and the Responder Console. |
| Platforms | Mobile web app opened from a link and hosted on AWS: iPhone Safari on iOS 17 or later first, Android Chrome also works. Web Responder Console. |
| Cloud | AWS, region ap-south-1 (Mumbai) |

**How the set fits together**

| Tab | Answers | Wins on conflict about |
| --- | --- | --- |
| PRD (this tab) | What KOHRA does, for whom, and how we know it works | Behaviour, priorities, acceptance criteria |
| Technical Design | How it is built: architecture, contracts, data, algorithms, cost | Implementation |
| Build and Demo Plan | Who builds what and when, tests, the video | Schedule and ownership |

A requirement changes here first, then in the other tabs, and the change is logged below.

**Requirement IDs and priorities**

- FR-\<area>-\<nn> is a functional requirement (areas in section 6), NFR-\<nn> a non-functional one, EC-\<nn> an edge case.
- **P0** is the core product loop. Every P0 acceptance criterion must pass by Gate 4 of the Build and Demo Plan.
- **P1** is built only after Gate 4, in the order of section 10.
- **P2** is designed and described in the Technical Design but not built for the hackathon.
- **Cut** items are out of this product.

**Glossary**

| Term | Meaning |
| --- | --- |
| Hazard | Something on the road that following traffic may hit: a vehicle braking hard, a vehicle stopped where stopping is unexpected, a crash, or an emergency team on the road |
| Beacon | The phone in a hazard vehicle that announces it |
| Follower | Any KOHRA vehicle behind a hazard, travelling toward it on the same road and direction |
| Place | All hazards on one road, in one direction and on one layer within 150 m of each other; KOHRA gives one alert per place |
| Cluster | The cloud’s record of a place: its members, head, tail and level |
| Home tile | The tile where a cluster was first opened; every event about that cluster is processed under it |
| Queue tail | The rearmost stopped or crawling KOHRA vehicle behind a hazard; the place the next crash happens |
| Level | The alert severity: Amber, Red or Red+ (section 6.4) |
| Visibility | Distance in metres at which a driver can see an obstacle; from the forecast or the driver’s setting |
| Safe speed | The highest speed at which a vehicle can stop within the current visibility |
| Fog Mode | On when visibility is 1,000 m or less. The first forecast or driver setting sets it at once, and choosing Auto again sets it from the next forecast at once. After it has been on, it turns off only after visibility stays above 1,500 m for 15 minutes. It turns on safe-speed advice, the get-out advice and pileup incidents. Hazard alerts play in every weather |
| Road context | What the map says about where a vehicle is: road, direction, road class, layer, and nearby signals, junctions, tolls, bus stops, fuel stations and parking |
| Expected stop | A stop the road context explains (signal, toll, junction, bus stop, fuel, parking, a low-speed road); never a hazard on its own |
| Look-ahead path | The road a vehicle will most likely travel in the next 3 km, from its matched road and direction |
| Tile | A geohash-5 cell, about 4.9 km north to south and about 4.3 km east to west in north India; the unit of message fan-out |
| Incident | A crash or a forming pileup, shown to responders on the console |
| Responder | Police, highway patrol, ambulance or tow crew using the Responder Console |
| Outbox | Events held on the phone while offline and sent in order when the network returns |

**Change log**

| Date | Version | Change |
| --- | --- | --- |
| 19 Dec 2026 | 1.1 (amended) | Map view (section 6.17, FR-MAP-01 to 07): a street map of the hazards the phone holds, queue lines and braking zones, opened from the Drive screen at any speed and replaced by every alert; maps removed from the non-goals and the cut list (Shreyas and Muhir) |
| 18 Dec 2026 | 1.1 | Scope split into P0 core, P1 extras and P2 roadmap; one severity rule shared by phone and cloud; hazard alerts no longer depend on the fog forecast; clusters processed by home tile; native iPhone shell, Bluetooth mesh and in-app Responder Mode moved to P2 |
| 17 Dec 2026 | 1.0 | Baseline |

## 1. Problem

In dense fog, drivers crash into vehicles that have already stopped, because they see them too late; one stop then becomes a chain of crashes that runs for several minutes.

**Problem statement.** A driver in low visibility has no information about stopped or suddenly braking vehicles beyond their sight distance. KOHRA closes that information gap, on every road, in time to slow down.

**The physics.** At 80 km/h a car needs about 83 m to stop (1.5 s reaction, 5 m/s² braking). In dense fog a driver may see 10 to 15 m. For about 70 m the driver is moving toward something they cannot see.

**The scale.** India recorded [34,262 road accidents in misty or foggy weather in 2022](https://deccanherald.com/india/fog-ahead-experts-say-refrain-from-speeding-use-blinkers-be-attentive-2834194), up from 28,934 in 2021 (MoRTH, Road Accidents in India 2022). On 16 December 2025 alone, [26 people died in fog-linked crashes across Uttar Pradesh](https://www.magzter.com/en/stories/newspaper/Hindustan-Times-Noida/UP-26-DIE-IN-FOGRELATED-ACCIDENTS).

**A pileup is a chain, not one crash.** At Nuh an NHAI official said nearly 18 vehicles collided within 15 minutes at 10 to 15 m visibility. Only the first impact was unavoidable; every later vehicle was a driver who did not know what was ahead.

| Date | Road | What happened | Deaths |
| --- | --- | --- | --- |
| 16 Dec 2025, about 4:30 AM | [Yamuna Expressway, Mathura, milestone 127](https://thefederal.com/category/news/severe-fog-sparks-deadly-chain-collision-on-yamuna-expressway-several-feared-dead-220906) | 8 buses and 3 smaller vehicles collided; buses caught fire | 13 |
| 15 Dec 2025, about 7:30 AM | [Delhi-Mumbai Expressway, Nuh](https://www.magzter.com/nb/stories/newspaper/Hindustan-Times-Gurugram/LOW-VISIBILITY-TRIGGERS-PILEUPS-IN-NCR-4-DIE) | About 18 vehicles collided within 15 minutes | At least 2 (reports differ, 2 to 4) |
| 14 Dec 2025 | [Agra-Lucknow Expressway, Unnao](https://www.drivespark.com/off-beat/agra-lucknow-expressway-fog-pileup-tips-to-drive-in-the-fog-011-080059.html) | A truck braked sharply, a bus hit it, about 10 vehicles followed | 1 |
| 14 Dec 2025 | [Meham, Rohtak (Haryana)](https://www.newsbytesapp.com/news/india/4-killed-in-crash-on-mumbai-delhi-expressway-due-to-fog/story) | 35 to 40 vehicles collided in low visibility | Not reported |

**Why today’s measures leave the gap open**

| Measure | What it does | Why it misses this problem |
| --- | --- | --- |
| Fog-season speed caps and reflective tape | Lower limits (Yamuna Expressway: 75 km/h light, 60 km/h heavy) | Static; says nothing about what is happening ahead right now |
| [NHAI and Reliance Jio alerts](https://www.deccanherald.com/amp/story/business%2Fnhai-reliance-jio-sign-mou-for-mobile-safety-alert-system-for-road-users-3817669) | SMS, WhatsApp and calls to Jio users entering known risk zones (fog stretches, accident-prone spots, cattle, diversions) | Zone-based, not vehicle-generated; minutes, not seconds; reading SMS while driving is unsafe |
| Road fog warning systems | [IMD has no plans to deploy one on roads](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424) (PIB, Dec 2024) | Does not exist in India; fixed systems abroad cost millions per corridor |
| Navigation apps | Crowd-reported incidents and traffic | Manual reports, moderated, minutes old |
| Connected-car hazard sharing (Volvo, EU C-ITS) | Car-to-car hazard and brake warnings | Needs new connected cars; absent from Indian trucks, buses and two-wheelers |

**The gap in one line:** India warns drivers about dangerous places; nobody warns them about vehicles that just stopped.

**Why a warning works.** In a driving-simulator study, an early rear-end warning [cut collisions by 80.7%, against 50.0% for a warning about one second later](https://pubmed.ncbi.nlm.nih.gov/12452276/) (Lee et al., 2002). In a fog simulator, audio plus visual warnings [cut time to release the accelerator by 1.44 s](http://safersim.nads-sc.uiowa.edu/final_reports/UCF%201%20Y1_report.pdf) (UCF, 2018). On real roads, forward collision warning [reduces rear-end crashes by 27%](https://www.iihs.org/research-areas/advanced-driver-assistance) (IIHS). KOHRA is a longer-range, cooperative version of the same idea.

## 2. Vision and design principles

KOHRA turns a phone on a dashboard into both a beacon and a lookout: when a vehicle ahead brakes hard or stops where it should not, every KOHRA vehicle behind it on the same road and direction hears a warning within about 2 seconds, early enough to slow down.

**Pitch line.** “Kohra mein aankhein 15 metre dekhti hain. KOHRA 2 kilometre.” (In fog your eyes see 15 metres. KOHRA sees 2 kilometres.)

**Positioning.** India warns drivers about dangerous places. KOHRA warns them about vehicles that just stopped.

**What KOHRA does, in three verbs**

1. **Sense.** Each phone watches its own vehicle: hard braking and unexpected stops; the driver can report a crash with two taps.
2. **Relay.** The event reaches exactly the vehicles that could hit it: behind it, same road, same direction, approaching.
3. **Warn.** A spoken warning and a full-screen distance countdown, understood without a glance or a touch.

**What KOHRA is not:** navigation, a dashcam, a driver-scoring tool, or an emergency service. It is an advisory safety aid.

**Design principles** (each one decides real trade-offs later in this document)

| # | Principle | What it forces |
| --- | --- | --- |
| 1 | One problem. Do not hit what has stopped ahead when you cannot see it. | Every feature must tell a moving driver sooner that vehicles ahead have stopped, make that warning more trustworthy, or protect the people in the stopped vehicle. Anything else is cut. |
| 2 | Zero touch while moving. | All setup happens before driving. Above 10 km/h the screen takes no input except the post-crash “I’m OK” button. |
| 3 | Audio first, screen second. | Every warning is complete as sound. The screen repeats it as one colour, one number and one word. |
| 4 | Silence is a feature. | No alert unless the hazard is fresh, on your road and direction, ahead of you, and you are approaching it. A red light in town produces nothing. |
| 5 | Never fail silently. | The driver hears when KOHRA cannot protect them (no network, no GPS, the app was hidden) and when protection returns. |
| 6 | Useful to the first user. | Safe-speed advice and the stopped-vehicle coach work with zero other KOHRA users. |
| 7 | The network is not the only path. | Hazards ahead are held on the phone and still announced offline; the phone’s own events wait in an outbox and are sent later. |
| 8 | Private by default. | No driver accounts, no trip history; only hazard events and alert acknowledgements leave the phone. |
| 9 | Honest numbers. | Every metric shown is measured; every simulated element is labelled SIMULATED. |
| 10 | One brain everywhere. | The same core library runs on the phone, in the cloud and in the simulator, so the demo exercises the real algorithms. |
| 11 | Simple rules first. | Every decision rule is deterministic and identical on phone and cloud. A learned model may only be added later, after it beats the rule on labelled data. |

## 3. Goals, non-goals and success metrics

KOHRA succeeds when every equipped vehicle behind a hazard hears a correct warning at least 15 seconds before it would reach it, and almost never hears a wrong one.

**Goals**

| ID | Goal |
| --- | --- |
| G1 | Prevent secondary collisions: warn every equipped follower of a hazard ahead early enough to stop within visibility. |
| G2 | Earn trust: wrong, stale or irrelevant alerts are rare enough that drivers keep the app running. |
| G3 | Work on every road where traffic moves fast enough to pile up (expressways, national and state highways, main and rural roads) without hand-made corridors. Residential and service lanes get only crash and emergency-team warnings. |
| G4 | Keep protecting under bad conditions: short GPS gaps, weak network, no network, and say so when protection is reduced. |
| G5 | Protect the people in the stopped vehicle and show responders crashes and forming pileups as they happen. |
| G6 | Hackathon: one loop that runs end to end on AWS with measured latency, plus an honest simulator estimate of pileups prevented. |

**Non-goals (v1)**

- Navigation or turn-by-turn directions; the only map is the map view the driver opens (FR-MAP-01), and every alert replaces it
- Any vehicle control (automatic braking, speed limiting)
- Enforcement, driver scoring, insurance pricing
- Replacing 112 or any emergency service
- Storing trips or building movement histories
- A native iPhone or Android app during the hackathon (designed as P2)
- Monetisation

**Success metrics**

| Metric | Definition | Hackathon target (measured in tests) | Product target |
| --- | --- | --- | --- |
| Alert latency | Beacon event time to follower audio start | p50 ≤ 1.0 s, p95 ≤ 2.0 s on 4G | Same, at 100,000 concurrent drivers |
| Warning lead time | Follower’s seconds to reach the hazard when the alert starts | ≥ 15 s at 80 km/h in route replay | ≥ 15 s at any speed above 30 km/h |
| Relevance | Alerts whose follower was truly on the hazard’s road and direction | Zero opposite-direction or stacked-road alerts in the test scripts and simulator | ≥ 98% precision |
| Expected-stop silence | Alerts caused by signals, tolls, junctions, bus stops, fuel stations | 0 in a 30-minute signal-heavy drive in Manipal | < 1 per 1,000 expected stops |
| Clear time | Beacon driving away to “road clear” on the follower | ≤ 30 s | ≤ 30 s |
| Offline protection | A cached hazard is announced after the network is cut | Works in test F8 | Works for hazards up to 3 km ahead |
| Pileup reduction (simulated) | Collisions in the Replay Nuh scenario with and without KOHRA, by adoption level | Table for 0, 10, 30, 60 and 100% adoption, 20 seeds each | Validated in a fleet pilot |
| Battery | Drain with the screen on and GPS on | Measured and reported | ≤ 15% per hour without a charger |
| Mobile data | Data used while driving | Measured and reported | ≤ 5 MB per hour |
| Cloud cost | AWS cost per driver-hour | Measured for the demo | < US$0.001 per driver-hour at scale |

## 4. Users and usage context

KOHRA has one user on the road, the driver, and one user at a screen, the responder; everyone else is a distribution channel.

| User | How they use KOHRA | What they need most |
| --- | --- | --- |
| Driver, car or SUV | Phone in a dashboard mount, KOHRA open on screen, mostly silent | Early, correct warnings; no touching; no false alarms |
| Driver, heavy vehicle (truck, bus) | Same; noisier cab; longer stopping distance | Earlier warnings (Heavy profile) |
| Rider, two-wheeler (P1) | Phone in a handlebar mount or pocket, audio through an earphone | Audio-only warnings; no reliance on the screen or a mount |
| Passenger (optional) | Sets visibility before the drive, answers the post-crash prompt, opens SOS | Simple, large controls |
| Responder at a screen (police, highway patrol, ambulance, tow control room, or a tablet in a patrol car) | Responder Console: live incidents and queues; marks an emergency team on the road | See incidents forming; protect crews on the road |
| Fleet or bus operator (P2) | Mandates KOHRA across vehicles | Adoption at scale; a fleet view later |

**When and where KOHRA is used**

- Season: dense fog, mainly December to February across north and east India. Hazard alerts also help year-round with night stops and crashes.
- Time: peak risk between 3 AM and 9 AM, when fog is densest and drivers are tired.
- Roads: expressways, national and state highways, main city roads and rural roads.
- Speeds: 20 to 100 km/h.
- Connectivity: mostly 4G, with gaps on some highway stretches, under flyovers and in tunnels.
- Language: Hindi and English in v1.
- Device: in v1 KOHRA must stay open on screen, so it runs on a mounted phone that is not also running a navigation app (section 5).

**The moments KOHRA covers**

1. Before driving: pick visibility, tap Start.
2. Driving: silence, a speed and a safe speed on screen.
3. Hazard ahead: spoken warning and countdown.
4. My own vehicle stops: I become the beacon; the coach tells me how to stay safe.
5. A crash: I report it with two taps; vehicles behind are warned, responders see it, and SOS opens.
6. Hazard over: “road clear”.

## 5. Scope: components and phases

KOHRA is one mobile web app, a message broker with four small cloud services behind it, a web console and a simulator, all sharing one core library; P0 builds every component in the table below except the native iPhone shell.

*Diagram: Phones sense and warn; the cloud relays and remembers (KOHRA components · phone, cloud, other clients, external data)*

Hazards go up from phones as events and come back down to other phones within about a second; road tiles and forecasts flow down on their own schedule; the console and the simulator use the same broker and message contracts as phones.

| Component | Job | Built with | Owner |
| --- | --- | --- | --- |
| Shared core library | Contracts, estimation, detection, map matching, relevance, severity, clustering, physics | TypeScript, no platform dependencies | Muhir (estimation, detection, matching); Shreyas (contracts, severity, clustering, relevance) |
| Driver web app | Sensing, alerts, offline cache, SOS, settings | React, Vite, service worker, the browser’s location, motion, audio and wake-lock APIs; served from S3 and CloudFront | Muhir (shell, screens, SOS, debug tools); Shreyas (messaging, cache, alerts, audio) |
| Road tiles pipeline | OpenStreetMap extract to compact road tiles | Node script, S3, CloudFront | Muhir |
| Message broker and identity | Relay events, hazards and state; anonymous device identities | AWS IoT Core, Amazon Cognito | Shreyas |
| Hazard Service and Sweeper | Clusters, queue tails, levels, lifecycle, retained tile state | AWS Lambda, Kinesis Data Streams, DynamoDB, EventBridge Scheduler | Shreyas |
| Incident Service | Incidents from crashes and forming pileups; console API | AWS Lambda, EventBridge, DynamoDB, API Gateway | Muhir |
| Visibility Service | Visibility forecast per place and quarter hour | AWS Lambda, EventBridge Scheduler, DynamoDB, API Gateway | Shreyas |
| Metrics | Alert latency, events, errors | Amazon CloudWatch | Shreyas |
| Responder Console | Live map, queues, incidents, metrics, manual hazards, simulator controls | React, MapLibre, Amazon Location Service, Cognito sign-in, S3 and CloudFront | Muhir |
| Simulator | Traffic model with virtual KOHRA devices | Node.js, shared core library | Shreyas |
| Native iPhone shell (P2) | Alerts with the screen locked, haptics, Bluetooth mesh | Capacitor wrapping the driver web app, a Swift plugin | Not built for the hackathon |

**Phases.** P0 must pass every acceptance criterion by Gate 4 of the Build and Demo Plan. P1 starts after Gate 4. P2 is designed for now and built after the hackathon. Section 10 lists each.

**Platform limit of the web app.** A web page runs only while it is open and visible. KOHRA therefore keeps the screen on, says so on the Start screen, and cannot run behind a navigation app or with the screen locked on the same phone. The recommended setup is a mounted phone on a charger with KOHRA open; navigation, if needed, runs on another device. The native shell (P2) removes this limit.

## 6. Functional requirements

Every requirement has an ID, a priority and acceptance criteria (AC) that a test can pass or fail; every threshold named here is a default kept in the configuration table of the Technical Design (TD section 22), so phone, cloud and simulator use the same value.

Areas: ONB onboarding and Drive Mode, CTX road context, DET detection, RLY relay, relevance and severity, QUE queue tail, ALR alerts, SPD visibility, Fog Mode and safe speed, SLF beacon coach, SOS crash, SOS and incidents, CON Responder Console, TRU validation and lifecycle, RES resilience, PRF vehicle profiles, SET settings and privacy, WEB web app, SIM simulator and test tools, MAP map view.

### 6.1 Onboarding and Drive Mode (ONB)

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-ONB-01 | First launch shows one screen: what KOHRA does, the safety disclaimer (section 12) and the consent to share hazard events with nearby KOHRA users, with one Agree button. No account, email or phone number is asked. | P0 | A new user reaches Drive Mode in under 60 s. |
| FR-ONB-02 | The user picks a language (Hindi or English) and a vehicle profile (Car or Heavy). Both can be changed later in Settings while stopped. | P0 | Choices persist across reloads. |
| FR-ONB-03 | One large Start button begins Drive Mode. Its tap asks for motion access, unlocks audio so it plays with the silent switch on, takes a screen wake lock and starts location (FR-WEB-02); then KOHRA connects, loads road tiles and says “KOHRA chalu hai” / “KOHRA is on”. Each permission is explained in one line before the system prompt. | P0 | From tap to the “on” line in ≤ 5 s with network. |
| FR-ONB-04 | Denied permissions. Location denied: Drive Mode does not start and the screen says how to allow it. Motion denied: Drive Mode runs on GPS alone and says so once. | P0 | Both paths verified on an iPhone. |
| FR-ONB-05 | Mount check: the app asks the driver to place the phone in its mount and keep the vehicle still for 5 s, to learn which way is down; the forward direction is learned while driving (TD 8.2). The check can be skipped. | P0 | Completes in ≤ 10 s. If skipped or failed, hard braking uses the speed-only rule (FR-DET-03) and the app says so once. |
| FR-ONB-06 | Drive Mode ends only with a 2 s press-and-hold while below 10 km/h. | P0 | A tap does nothing; a 2 s hold below 10 km/h ends the session. |
| FR-ONB-07 | Above 10 km/h the screen takes no input, except “I’m OK” on the post-crash screen (FR-SOS-03) and the map view’s Map and Back buttons (FR-MAP-01). | P0 | Taps above 10 km/h are ignored in tests. |
| FR-ONB-08 | A “test the alerts” option, available while stopped, plays every alert level once so the driver knows each sound. | P1 | All levels play in order in both languages. |

### 6.2 Road context and map matching (CTX)

KOHRA works on any mapped road because each phone knows which road it is on, which way it is going, and what on that road explains a stop.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-CTX-01 | The app downloads road tiles (geohash-5) for its current tile and the 8 neighbours, refreshing as it moves. A tile holds road segments (OpenStreetMap way ID, geometry, road class, one-way flag, layer, bridge or tunnel flag, speed limit and name when mapped, and the links between segments) and stop-explaining features: traffic signals, stop and give-way signs, junctions, roundabouts, toll booths, level crossings, bus stops, fuel stations and parking. For the hackathon, tiles are built for four areas: Manipal and Udupi, the Delhi-Mumbai Expressway near Nuh, the Yamuna Expressway near Mathura, and Muhir’s city. A small overrides file adds signals that OpenStreetMap is missing on the test routes. | P0 | A tile is ≤ 512 KB compressed and loads in ≤ 2 s on 4G. |
| FR-CTX-02 | On-device map matching: each GPS fix is matched to the most likely road segment and direction of travel from its distance to the segment, the heading and the road links from the previous match, with hysteresis so the match does not flicker (TD 9.1). | P0 | ≥ 95% of fixes matched to the right segment on a recorded 20-minute drive in Manipal (labelled on the debug overlay); the correct carriageway of a divided road on every fix while moving in route replay on the Yamuna Expressway tile. |
| FR-CTX-03 | The app keeps a look-ahead path: the roads it will most likely travel in the next 3 km, following its matched segment through junctions by the same road name, then the same or a higher road class, then the smallest turn. | P0 | The path is recomputed within 1 s of the match moving to a segment not on it. |
| FR-CTX-04 | Each stop gets a stop context. It is expected when a signal, stop or give-way sign lies within 80 m ahead or 15 m behind, a junction or roundabout within 40 m, a toll booth within 400 m ahead, a level crossing within 200 m ahead, a bus stop within 30 m, a fuel station or parking within 50 m, when the road is residential, service, living street or track, or when no road lies within 30 m. | P0 | Unit tests for each feature type; a stop at any of them is classified expected. |
| FR-CTX-05 | Stacked roads stay apart: the layer, bridge and tunnel values keep a flyover and the road beneath it separate in matching and relevance. | P0 | Zero alerts across stacked roads in route replay on a flyover tile. |
| FR-CTX-06 | Map data is OpenStreetMap (ODbL); the app’s About screen and the console show the attribution. | P0 | Attribution visible in both. |
| FR-CTX-07 | A hidden Markov model matcher (TD 9.1) behind the same interface as the greedy matcher, for complex junctions. If the greedy matcher misses FR-CTX-02 at Gate 3, this is built before Gate 4 (Build and Demo Plan, section 9). | P1 | Passes FR-CTX-02 on the same recorded drive. |

### 6.3 Hazard detection (DET)

Each phone detects events about its own vehicle only, on the device, and publishes them; it never guesses about other vehicles.

| Event | Meaning | Delivery | Level |
| --- | --- | --- | --- |
| HARD\_BRAKE | Sudden strong deceleration from speed | Fast and state paths | Amber |
| STOPPED | Stopped where the road context does not explain a stop | Fast and state paths | Red (Amber when the stop was gradual) |
| CRASH | Crash reported by the driver (automatic detection is P1) | Fast and state paths | Red+ |
| RESUMED | A beacon is moving normally again | Fast and state paths | Ends its hazard |
| HEARTBEAT | A beacon is still stopped (every 20 s) | State path | Keeps its hazard alive |
| QUEUE\_JOIN | Slowed or stopped behind a known hazard | State path | Extends the queue tail |
| QUEUE\_POS | A queue member’s new position or speed | State path | Moves the queue tail |
| SOS\_OK, SOS\_HELP | The driver’s answer after a crash | State path | Updates the incident |
| PASS\_THROUGH (P1) | Drove through a hazard’s position at speed | State path | Evidence the hazard is gone |

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-DET-01 | State estimation. Speed and longitudinal acceleration come from a small Kalman filter that fuses GPS speed with the motion sensor once the mount is calibrated, and from GPS alone otherwise. A GPS speed that jumps far from the estimate is rejected. A stillness test (low variance of acceleration and rotation over 1 s) pins the speed to zero while the phone is still and GPS speed is below 2 m/s, so GPS drift cannot fake motion (TD 8.2). | P0 | In replay, the filtered speed stays below 3 km/h for a parked car whose GPS speed drifts up to 5 km/h, and a one-fix GPS jump of 30 km/h is rejected. |
| FR-DET-02 | Unexpected stop. A stop state machine on the filtered speed: stopping below 8 km/h, still after 1 s below 3 km/h, moving again above 10 km/h for 3 s. When the vehicle becomes still, STOPPED is sent only if: its highest speed in the previous 60 s was at least 25 km/h; the stop context (FR-CTX-04) is not expected; the road class is motorway, trunk, primary, secondary, tertiary or unclassified; no known hazard lies on its path within 300 m ahead (otherwise QUEUE\_JOIN, FR-DET-04); and the vehicle stays still through a wait set by risk: 0 s after an emergency stop (filtered deceleration of 4.5 m/s² or more in the previous 10 s), 3 s on a motorway or trunk, 6 s on a primary or secondary road, 10 s on a tertiary or unclassified road. A stop whose peak deceleration in the previous 10 s was below 2 m/s² is marked gradual. | P0 | Sent at a roadside stop on an open road; not sent at 10 red lights, a toll queue, a fuel stop, a bus stop or in a parking lot; in route replay, sent within 5 s of the speed falling below 3 km/h on a motorway. |
| FR-DET-03 | Hard brake. With a calibrated mount: filtered deceleration of 3.5 m/s² or more for at least 0.5 s from 30 km/h or more, confirmed by a filtered speed drop of at least 12 km/h within 3 s. Without a calibrated mount or motion data: a filtered speed drop of at least 20 km/h within 3 s from 40 km/h or more. One event per 20 s at most. If a known hazard lies on the path within 300 m ahead, QUEUE\_JOIN is sent instead. | P0 | Detected in at least 9 of 10 recorded hard stops; no detection across 20 speed breakers and 10 potholes at 20 to 40 km/h. |
| FR-DET-04 | Queue join. A vehicle sends QUEUE\_JOIN, never HARD\_BRAKE or STOPPED, when it falls below 15 km/h and either a known hazard lies on its path within 300 m ahead, or it played an alert in the last 60 s for a hazard still within 1.5 times its warning distance. While below 15 km/h it sends QUEUE\_POS after moving 25 m or every 30 s; after moving above 30 km/h for 15 s it sends a last QUEUE\_POS with its speed and leaves the queue. | P0 | In the simulator, every braking follower produces QUEUE\_JOIN and no follower opens a new cluster. |
| FR-DET-05 | Heartbeat. A stopped beacon sends HEARTBEAT every 20 s. The heartbeat carries the stop point, not the phone’s current position, so a driver who walks away with the phone does not move the hazard. | P0 | A beacon with no heartbeat for 10 minutes expires (FR-TRU-03). |
| FR-DET-06 | Resume. A beacon that moves above 20 km/h for 15 s sends RESUMED. | P0 | The follower hears “road clear” ≤ 30 s after the beacon drives away (field test F3). |
| FR-DET-07 | Report crash. A large “Report crash” button shows whenever the vehicle is stopped; a tap and a confirm send CRASH and start the post-crash flow (FR-SOS-02). If the phone is already a beacon, its hazard is upgraded to CRASH. | P0 | Works in 2 taps while stopped; the button is hidden above 10 km/h. |
| FR-DET-08 | Every event carries: hazard ID and sequence number (null on queue events, which name their hazard through the cluster reference instead), the cluster it refers to (when known), its home tile, type, time (server-corrected), position and accuracy, speed now and before, heading, matched road (way, direction, class, layer, distance along the way), vehicle profile, flags (no motion, no mount, gradual, Fog Mode, simulated, test area, and manual on a crash report) and app version. The device ID is never in the payload; the cloud adds it from the connection. | P0 | Schema validation on both ends rejects an event missing a required field. |
| FR-DET-09 | Detection runs fully on the phone and never waits for the network; events made offline wait in the outbox (FR-RES-04). | P0 | Detection works in airplane mode in tests. |
| FR-DET-10 | Automatic crash detection: acceleration of 4 g or more followed by the filtered speed falling from 25 km/h or more to below 5 km/h within 5 s; ignored when the spike follows a free fall (below 0.3 g for 0.2 s, a dropped phone). | P1 | No crash event across 20 phone drops onto a car seat and floor. |
| FR-DET-11 | Pass-through. A follower that passes a hazard’s head above 30 km/h sends PASS\_THROUGH for it. | P1 | Used by FR-TRU-06. |

### 6.4 Relay, relevance and severity (RLY)

The cloud delivers every hazard to every phone nearby; each phone then decides, with its own road context, whether that hazard is in its path. Wide delivery plus precise local filtering keeps the cloud simple and the decision correct on any road.

**One severity rule.** Phone and cloud compute the level with the same function from the shared core library, so a hazard never changes level just because it arrived by a different path.

| Input | Level |
| --- | --- |
| HARD\_BRAKE | Amber |
| STOPPED | Red; Amber when gradual |
| CRASH, or an emergency team marked on the console | Red+ |
| A place: several hazards within 150 m on one road and direction | The highest level among its live hazards; a gradual stop becomes Red once a second device stops or queues in the same place |
| A place with queue members but no live beacon | Amber, spoken as “slow traffic ahead” |

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-RLY-01 | An event leaves the phone within 200 ms when online (MQTT, QoS 1). | P0 | Publish delay p95 ≤ 200 ms in field tests. |
| FR-RLY-02 | In Drive Mode the phone subscribes to the hazard and state topics of its own tile and the 8 neighbouring tiles, and re-subscribes when its tile changes, so it receives every hazard at least 4 km away in any direction. | P0 | A hazard 3 km ahead reaches a follower in every direction of travel in the simulator. |
| FR-RLY-03 | Fast path: the broker relays a hazard event to all phones on its tile without waiting for any service. State path: the Hazard Service then publishes each tile’s merged state (places, queue tails, levels, clears), retained so a phone arriving later receives it at once. | P0 | Fast path beacon to follower p95 ≤ 1.0 s; retained state received ≤ 2 s after subscribing. |
| FR-RLY-04 | The level of every hazard and place follows the severity rule above, on the phone and in the cloud. | P0 | One set of test cases runs against the shared function; phone and Hazard Service give the same level for the same events. |
| FR-RLY-05 | One alert per place. The Hazard Service merges hazards on the same way, direction and layer within 150 m into one cluster. The phone does the same for hazards that arrive by the fast path before the cluster state: it merges a hazard into a known cluster when the cluster lists its hazard ID or lies within 150 m on the same way and direction. | P0 | Five stopped beacons within 150 m produce one alert sequence, not five. |
| FR-RLY-06 | Path test. A hazard is relevant only if it lies on the follower’s look-ahead path: within 30 m of the path, on a segment travelled in the same direction, on the same layer, and ahead of the follower. | P0 | Zero alerts to opposite carriageways, parallel service roads and stacked roads in the test scripts and the simulator. |
| FR-RLY-07 | Distance window. Warning distance = follower speed × lead time, at least a minimum and at most 3 km. Car: Amber 12 s (minimum 120 m), Red 25 s (minimum 200 m), Red+ 35 s (minimum 400 m). Heavy: 15 s, 30 s and 40 s with the same minimums. At 80 km/h a car’s Red alert starts 556 m before the target. | P0 | Alerts start at the computed distance within one GPS fix. |
| FR-RLY-08 | Approaching only. No alert while the follower is below 15 km/h, moving away from the hazard, or past it. | P0 | Queued traffic produces no alerts; a passed hazard is dismissed within 2 s. |
| FR-RLY-09 | Two-way roads. On an undivided road, a stopped beacon’s last heading while moving sets its direction; followers going the other way ignore it. | P0 | Simulator two-way case: only same-direction followers alert. |
| FR-RLY-10 | Low-speed roads. On residential, service, living street and track roads, only Red+ hazards alert. | P0 | A stopped car in a residential lane alerts nobody. |

### 6.5 Queue-tail tracking (QUE)

The next crash in a pileup happens at the back of the queue, and the back moves toward oncoming traffic; KOHRA warns about the distance to the tail, not to the first vehicle that stopped.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-QUE-01 | The Hazard Service keeps, per cluster, its members ordered along the road: beacons (STOPPED, CRASH, emergency team) and queue members (QUEUE\_JOIN). The head is the frontmost beacon. The tail is the rearmost member below 15 km/h heard from in the last 60 s; with no such member the tail equals the head. | P0 | Unit tests with synthetic members return the correct head and tail. |
| FR-QUE-02 | The tile state carries, per cluster: ID, level, road, head, tail, queue length (head to tail along the road), member count, warned count, member hazard IDs, start time and expiry. It is published within 1 s of a change and at most once per second per tile. | P0 | In the simulator the tail moves back within 3 s of a new joiner’s event; state updates stay at ≤ 1 per second per tile under a 30-vehicle pileup. |
| FR-QUE-03 | Followers measure the warning distance to the tail. If the tail moves toward a follower by 100 m or more, the follower is re-alerted with the new distance. | P0 | Simulator: the announced distance tracks the tail within one 100 m bucket. |
| FR-QUE-04 | KOHRA never states a vehicle count: unequipped vehicles in a queue are invisible to it. Speech says “vehicles stopped”. | P0 | No spoken counts in any clip. |
| FR-QUE-05 | When every beacon of a cluster has resumed but queue members are still below 15 km/h, the cluster becomes Amber “slow traffic ahead”; it clears when no member below 15 km/h has been heard for 60 s. | P0 | Simulator: Red becomes Amber, then clears, as the queue drains. |
| FR-QUE-06 | The Responder Console draws each queue as a line from head to tail with its length and age. | P0 | Visible during a simulator run. |

### 6.6 Alerts and audio (ALR)

A warning is a sound first: a distinct tone, then a short sentence, then beeps that speed up as the hazard gets closer; the screen repeats it as one colour, one number and one word. Wording and sounds are in section 7.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-ALR-01 | Five levels, each with its own tone, voice line and screen colour: Amber (sudden braking or slow traffic ahead), Red (vehicles stopped ahead), Red+ (crash or emergency team ahead), Clear (road clear), Fault (KOHRA cannot fully protect you right now). | P0 | Each level is told apart by sound alone in a blind test with 5 people. |
| FR-ALR-02 | Voice lines are generated in advance with Amazon Polly (neural voice, Hindi and Indian English) and cached on the phone with the app, so no network is needed to play an alert. The browser’s own speech is a fallback only. | P0 | Alerts play in airplane mode. |
| FR-ALR-03 | Distances are spoken in buckets: 1,000, 500, 300, 200 and 100 m. The first line uses the bucket at or below the current distance; later lines play only when a lower bucket is reached, at least 5 s apart. | P0 | No distance line repeats or plays less than 5 s after the previous one. |
| FR-ALR-04 | Between voice lines a beep repeats, faster as distance shrinks: 1 per second at 500 m rising to 4 per second at 100 m and below. | P0 | Beep rate follows distance in route replay. |
| FR-ALR-05 | Audio plays with the iPhone’s silent switch on and goes to the car’s Bluetooth or earphones when connected. iOS may pause music while KOHRA speaks and not resume it; the Start screen says so. | P0 | Verified on an iPhone with the silent switch on and over a car’s Bluetooth. |
| FR-ALR-06 | Screen: the whole screen takes the alert colour, with the distance as one large number and one word (STOPPED, BRAKING, SLOW, CRASH, TEAM). Red flashes at 1 Hz unless the phone’s reduce-motion setting is on. The phone vibrates with Red and Red+ where the browser supports it (Android Chrome; iPhone Safari has no vibration). | P0 | Number readable from 1 m; no flashing with reduce motion on. |
| FR-ALR-07 | Priority: Red+ > Red > Amber > safe-speed advice > status lines. A higher alert interrupts a lower one; two voices never overlap. | P0 | Tested with overlapping simulated hazards. |
| FR-ALR-08 | After a hazard is passed or cleared, “road clear” plays once, only if an alert was spoken for it. | P0 | No “clear” without a preceding alert. |
| FR-ALR-09 | Audio starts within 150 ms of the phone deciding a hazard is relevant. | P0 | Measured on device. |
| FR-ALR-10 | After audio starts, the phone sends an anonymous acknowledgement (hazard, cluster, event time, receive time, audio start time, source, distance, speed, visibility, level). It measures end-to-end latency and counts warned vehicles. | P0 | Latency p50 and p95 visible on the console and in CloudWatch. |
| FR-ALR-11 | The last 50 alerts are kept on the phone for the driver to review after the trip; they are never uploaded. | P1 | History screen lists time, level and distance. |

### 6.7 Visibility, Fog Mode and safe speed (SPD)

KOHRA always knows roughly how far the driver can see and uses it to advise a safe speed; this protects the very first user, before anyone else installs KOHRA. Visibility never silences a hazard alert.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-SPD-01 | Visibility source, in order: (1) the driver’s setting chosen before driving (Auto, 500, 200, 100, 50 or 25 m); (2) Auto = the forecast visibility for the current place and quarter hour from the Visibility Service, refreshed every 15 minutes or 10 km; (3) 1,000 m when neither is available. The screen labels the source (“Forecast” or “Set by you”). | P0 | Moving 10 km in route replay triggers a refresh; offline, the last value is kept with its age. |
| FR-SPD-02 | Safe speed = the speed at which the vehicle stops within the visibility distance, with the profile’s reaction time and braking (section 13), rounded down to 5 km/h and capped at the mapped speed limit. | P0 | 15 m visibility gives 20 km/h for Car (24.7 rounded down); unit tests for each profile. |
| FR-SPD-03 | Display: current speed is the dominant number with the safe speed beneath it; current speed turns amber when it exceeds safe speed by more than 5 km/h. | P0 | Verified on device. |
| FR-SPD-04 | Fog Mode is on when visibility is 1,000 m or less. The first forecast or driver setting of a drive sets Fog Mode at once, so a clear 11 km morning shows Clear weather. Choosing Auto again also sets Fog Mode from the next forecast at once. After Fog Mode has been on, it turns off only after visibility stays above 1,500 m for 15 minutes. Until Auto has a forecast or the 1,000 m fallback, the screen says it is checking the forecast. Fog Mode turns on spoken safe-speed advice (FR-SPD-05), the get-out advice (FR-SLF-02) and pileup incidents (FR-SOS-06). It does not change which hazards alert. Each change is announced once. | P0 | First clear forecast turns Fog Mode off at once; returning to Auto follows the forecast at once; hysteresis prevents flapping after Fog Mode has been on; hazard alerts behave the same in and out of Fog Mode. |
| FR-SPD-05 | In Fog Mode, when speed exceeds safe speed by more than 10 km/h for 10 s: “Is kohre mein surakshit gati 30 hai. Dheere chaliye.” At most once every 3 minutes, never during a hazard alert. | P0 | Route replay: at most one advice line per 3 minutes. |
| FR-SPD-06 | The visibility in use is recorded in every acknowledgement, for later analysis of forecast accuracy. | P0 | Field present in acknowledgements. |
| FR-SPD-07 | Fog outlook: the Start screen shows one line for the next 3 hours (the worst fog level expected and when, using the India Meteorological Department’s levels: shallow 500 to 1,000 m, moderate 200 to 500 m, dense 50 to 200 m, very dense under 50 m), and Drive Mode’s start line adds “Dense fog likely in the next hour” when that applies. The banner never blocks starting. | P1 | Banner text matches the Visibility Service response; Start works while the banner is loading or failed. |

### 6.8 You’re-the-hazard coach (SLF)

When your own vehicle stops unexpectedly, you become the hazard: KOHRA warns those behind you automatically and tells you, by voice, how to stay safe while you wait.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-SLF-01 | When the phone becomes a beacon (STOPPED or CRASH) it says: “Aap sadak par ruke hain. Peeche ki gaadiyon ko chetavani bhej di gayi hai. Hazard light jalaiye.” (You are stopped on the road. Vehicles behind have been warned. Turn on your hazard lights.) | P0 | Plays once within 2 s of the event in every test. |
| FR-SLF-02 | If still a beacon after 30 s, in Fog Mode, on a motorway, trunk or primary road: “Agar surakshit ho, to gaadi se utarkar sadak se door, railing ke peeche khade ho jaiye.” (If it is safe, get out and stand away from the road, behind the barrier.) Plays once. | P0 | Timed correctly in route replay; not played on other road classes or outside Fog Mode. |
| FR-SLF-03 | The screen shows “You are a beacon” and a live count of KOHRA vehicles warned about this place (from acknowledgements). | P0 | The count rises as simulated followers acknowledge. |
| FR-SLF-04 | When the beacon drives away (RESUMED), the phone says nothing; the hazard clears for followers automatically. | P0 | No speech on resume. |
| FR-SLF-05 | A large “People on road” button while stopped upgrades the hazard to Red+ so followers hear that people are on the road. | P1 | Followers receive Red+ within 1 s of the tap. |

### 6.9 Crash, SOS and incidents (SOS)

A reported crash triggers three things at once: vehicles behind are warned immediately, responders see an incident immediately, and the driver is asked if they are OK before the phone prepares a 112 call and an SMS to family. iOS requires the user to confirm a call or an SMS, so KOHRA prepares both and needs one tap for each.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-SOS-01 | On CRASH the Red+ hazard is published at once. Followers never wait for the driver’s answer. | P0 | Followers alerted ≤ 2 s after the crash is reported. |
| FR-SOS-02 | A full-screen “Are you OK?” with a repeating tone and the voice line “Kya aap theek hain? 15 second mein madad ka option khulega.” (Are you OK? Help options open in 15 seconds.) and a countdown. | P0 | Screen and audio start ≤ 1 s after CRASH. |
| FR-SOS-03 | Two large buttons: I’m OK and Get help. “I’m OK” works at any speed, closes the flow and cancels the incident; the crash hazard stays until the vehicle drives away or it expires. | P0 | “I’m OK” marks the incident cancelled on the console within 2 s. |
| FR-SOS-04 | On Get help, or no answer in 15 s, the SOS screen opens with: Call 112 (opens the dialler with 112, one tap to call), Send location to family (opens a pre-filled SMS to the saved contacts: “KOHRA: possible accident. My location: \<map link>. Time: \<time>.”, one tap to send) and Share location (the system share sheet). The voice reads the options once. | P0 | Each action opens correctly on an iPhone; the message holds a working map link. |
| FR-SOS-05 | Up to 3 emergency contacts, typed in Settings and stored only on the phone. | P0 | Contacts never leave the phone except inside an SMS the user sends. |
| FR-SOS-06 | Incidents open automatically. A CRASH opens an UNCONFIRMED crash incident; it becomes CONFIRMED on Get help, when the countdown expires, or when a second device stops or queues in the same cluster; CANCELLED on I’m OK; RESOLVED when its cluster clears or expires. In Fog Mode, a cluster with 3 or more devices or a queue of 300 m or more opens a CONFIRMED pileup incident, RESOLVED when the cluster clears or expires. | P0 | Every transition visible on the console in tests; Replay Nuh opens one pileup incident within 2 s of the third device. |
| FR-SOS-07 | Incident content: time, location, road name and direction, level, member count, queue length and SOS state. No names, phone numbers or device IDs. | P0 | Payload reviewed against the data inventory (section 12). |
| FR-SOS-08 | KOHRA coexists with iPhone Crash Detection: it never cancels or duplicates the system’s emergency call. | P0 | Stated in the disclaimer; nothing in KOHRA touches the system feature. |
| FR-SOS-09 | Responders are emailed about new confirmed incidents. | P1 | Email arrives ≤ 60 s after confirmation. |
| FR-SOS-10 | Integration with ERSS 112 and NHAI 1033 through government partnership. | P2 | Designed; not built. |

### 6.10 Responder Console (CON)

Responders get a live web console that shows crashes and queues as they form, and lets them protect a crew on the road by marking it on the map.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-CON-01 | Sign-in through a Cognito user pool. Accounts are created by an admin with a script (Cognito emails a temporary password); groups are responders and admins. Driver identities cannot use the console. | P0 | A driver identity cannot call the console API or subscribe to console topics. |
| FR-CON-02 | Live map (Amazon Location Service map style in MapLibre): clusters coloured by level, queue lines from head to tail with length, incidents with status, emergency-team markers, and simulated vehicles with a SIMULATED badge. Updates within 2 s of a change. | P0 | During Replay Nuh the map shows the queue growing back in real time. |
| FR-CON-03 | Incident list sorted by level, then time, with details and the timeline of automatic state changes. | P0 | A new incident appears for every signed-in responder within 2 s. |
| FR-CON-04 | Emergency team on road: a responder places a marker on a road on the map and picks the direction of travel it protects. Followers approaching on that road and direction hear “Emergency team on the road ahead” at Red+ (35 s lead, minimum 400 m). The marker is removed by a responder or after 2 hours. | P0 | Followers on that road and direction receive it within 2 s; the opposite direction stays silent. |
| FR-CON-05 | Metrics panel: alert latency p50 and p95 over the last 15 minutes, acknowledgements, active clusters and incidents by state, refreshed every 60 s. | P0 | Numbers match the CloudWatch dashboard. |
| FR-CON-06 | Simulator controls (dev and demo stages): start a scenario, set the adoption share, reset. Everything simulated carries the SIMULATED badge. | P0 | Controls hidden on a stage without simulation. |
| FR-CON-07 | Incident actions: acknowledge, add note, resolve; each records the responder and time. | P1 | Actions persist and appear for other responders within 2 s. |
| FR-CON-08 | In-app Responder Mode (a crew beacon from a responder’s phone) and a fleet and bus-operator view. | P2 | Designed; not built. |

### 6.11 Validation and lifecycle (TRU)

Drivers keep KOHRA running only if its alerts are right: every hazard must pass basic checks, stay alive only while it is confirmed, and disappear when it is gone.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-TRU-01 | Validation in the Hazard Service: the event matches its schema; its time is within 60 s of server time (older events follow FR-RES-04); a STOPPED came from at least 25 km/h (15 km/h in a test area); it carries a matched road. Invalid events are dropped from the state path and counted. The fast path relays events without these checks; FR-TRU-06 closes that gap in P1. | P0 | Synthetic invalid events are rejected in tests. |
| FR-TRU-02 | Rate limit: at most 6 new hazards per device per 10 minutes. Further new hazards from that device are dropped from the state path and counted; heartbeats and queue events are not limited. | P0 | Load test confirms dropping. |
| FR-TRU-03 | Lifecycle: each cluster is Active until it is Cleared or Expired. It clears when every beacon has resumed and no queue member below 15 km/h has been heard for 60 s (FR-QUE-05). It expires: a hard-brake-only cluster 90 s after its last event; a stopped cluster 10 minutes after its last heartbeat or queue update; a crash 30 minutes after its last event; an emergency-team marker at its end time. Cleared and expired clusters stay listed in the tile state for 60 s so followers that were alerted hear “road clear”. | P0 | Every path to Cleared and Expired covered by tests. |
| FR-TRU-04 | No cascades: braking caused by a KOHRA alert becomes a queue member, never a new hazard (FR-DET-04). | P0 | Simulator: a 30-vehicle pileup produces one cluster. |
| FR-TRU-05 | Phones apply the same expiry times to the hazards they hold, so a stale hazard never alerts even when the cloud is unreachable. | P0 | Property test: a hazard past its expiry is never alerted. |
| FR-TRU-06 | Clearing by evidence and quarantine: two PASS\_THROUGH events from different devices within 60 s, with no newer heartbeat or queue update, clear a cluster. A device whose stops are cleared this way 3 times in 24 hours is quarantined for 24 hours: its events are dropped on both paths. | P1 | A simulated prankster device is quarantined after 3 refuted stops. |
| FR-TRU-07 | False-alert rate (Red clusters cleared by pass-through within 30 s, over all Red clusters) on the console. | P1 | Shown on the metrics panel. |
| FR-TRU-08 | Reputation scoring per device and app attestation. | P2 | Designed; not built. |

### 6.12 Resilience (RES)

Fog does not block GPS; what fails is GPS under flyovers and in tunnels, and the mobile network on some stretches. KOHRA keeps protecting through short gaps, carries the hazards ahead with it, queues its own events, and says out loud whenever protection is reduced.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-RES-01 | GPS is degraded when no usable fix arrives for 3 s or accuracy is worse than 50 m. A usable fix is one the phone has just received whose GPS timestamp is no older than the 10 s watch timeout. The outage clock uses the time the phone received the fix, not a cached GPS timestamp. Until the first usable fix the status strip shows Finding GPS. For up to 10 s of degradation, alerts continue from the last match with the distance left out of speech. After 10 s hazard alerts pause and the status strip shows GPS lost. The Fault line “No GPS. Warnings are paused.” plays only after 30 s of continuous degradation; “GPS is back” plays only if that Fault line played. Brief accuracy flicker, a late GPS timestamp, and a cached fix stay silent and do not play GPS is back. | P0 | Replayed GPS gap: no spoken distance during the gap, warnings pause at 10 s, Fault after 30 s, recovery line only after a spoken Fault. Cached timestamps 60 s old for 12 s pause warnings without speaking. |
| FR-RES-02 | Hazards travel with you: the phone holds the current state of its 9 tiles and the fast-path hazards it received, refreshed on every tile change, and keeps each until it is cleared or expires; without network, the ageing in FR-RES-03 applies. | P0 | Cut the network: a hazard 2 km ahead is still announced on approach (field test F8). |
| FR-RES-03 | Offline alerts: without network, held hazards keep alerting. A hazard whose last update is older than 5 minutes is announced as Amber “earlier report”; older than 10 minutes it is dropped. | P0 | Airplane-mode test with a 6-minute-old hazard plays the Amber variant. |
| FR-RES-04 | Outbox: every event is stored on the phone before it is published (up to 200, surviving a reload) and sent in order with its original time on reconnect. The cloud keeps a late event only while it still matters: HARD\_BRAKE, QUEUE\_JOIN and QUEUE\_POS under 60 s old; STOPPED, CRASH, HEARTBEAT and RESUMED under 10 minutes old. | P0 | Reconnect test: a 3-minute-old STOPPED is kept; a 90-second-old HARD\_BRAKE is dropped. |
| FR-RES-05 | Reconnect with backoff (1, 2, 4, 8 s, then every 15 s, with jitter), re-subscribe, receive the retained tile state again and flush the outbox. | P0 | Reconnects ≤ 20 s after the network returns. |
| FR-RES-06 | Network lost for more than 10 s while moving: “No network. Live warnings off, earlier information still on.”, repeated every 5 minutes while it lasts. After an outage longer than 10 s: “KOHRA is back”. | P0 | Plays once per outage, then every 5 minutes. |
| FR-RES-07 | Dead reckoning: during a GPS gap, position advances along the look-ahead path at the last speed for up to 30 s, so alerts continue with the distance left out of speech. | P1 | Replayed tunnel trace: position error ≤ 50 m after 20 s. |
| FR-RES-08 | Bluetooth mesh relay between phones without network, and a known dead-zone layer in the tiles. | P2 | Designed; not built. |

### 6.13 Vehicle profiles (PRF)

The profile changes stopping physics and warning lead time, never the core logic.

| Parameter | Car | Heavy (truck, bus) | Two-wheeler (P1) |
| --- | --- | --- | --- |
| Reaction time (s) | 1.5 | 2.0 | 1.5 |
| Braking (m/s²) | 5.0 | 3.5 | 4.0 |
| Lead time Amber / Red / Red+ (s) | 12 / 25 / 35 | 15 / 30 / 40 | 12 / 25 / 35 |
| Mount check and motion-based hard brake | Yes | Yes | No (speed-only rule) |
| Screen | Full alert screen | Full alert screen | Status only, with a touch lock |

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-PRF-01 | Car and Heavy profiles; the profile can be changed only while stopped. | P0 | Profile switch blocked above 10 km/h. |
| FR-PRF-02 | Every profile value comes from the shared configuration, so phone, cloud and simulator agree. | P0 | A config test checks one source. |
| FR-PRF-03 | The profile is included in every event, so the console can tell a stopped bus from a stopped car. | P0 | Console shows the vehicle type. |
| FR-PRF-04 | Two-wheeler profile: no mount check, the speed-only hard-brake rule, a status-only screen with a press-and-hold touch lock against pocket taps. | P1 | Full alert sequence understood by audio alone on a test ride (passenger operating the phone). |

### 6.14 Settings, language and privacy (SET)

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-SET-01 | Settings, open only below 10 km/h: language, vehicle profile, visibility (Auto or a fixed value), emergency contacts (typed in, up to 3), privacy, about (version, OpenStreetMap attribution, disclaimer). | P0 | Every item reachable in ≤ 2 taps from the Start screen. |
| FR-SET-02 | Changing language switches every voice line and screen word at once. | P0 | No mixed-language screens or clips after a switch. |
| FR-SET-03 | Consent at first launch, in plain words: sharing hazard events with nearby KOHRA users is how the app works; Drive Mode needs this consent. | P0 | Consent stored on the phone with its version and time. |
| FR-SET-04 | The privacy screen lists what leaves the phone (hazard and queue events with position, speed and heading; alert acknowledgements; an anonymous ID) and what never does (trips, routes, contacts, alert history). | P0 | Matches the data inventory in section 12. |
| FR-SET-05 | Reset my KOHRA ID creates a new anonymous identity; Delete my data clears the phone and asks the cloud to delete events from the current ID (they also expire within 24 hours). | P1 | Deletion verified in DynamoDB. |

### 6.15 Web app (WEB)

KOHRA ships as a mobile web app that any phone opens from a link, hosted on AWS: no install, no app store, no Mac needed to build or test it.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-WEB-01 | Drive Mode runs as a mobile web app served over HTTPS from CloudFront, using the shared core library. | P0 | Opens from a link in Safari on iOS 17+ and Chrome on Android; field scripts F1 to F4 pass on an iPhone in Safari. |
| FR-WEB-02 | The Start tap (iOS allows these only inside a tap) asks for motion access, unlocks audio, sets the audio session to playback so alerts sound with the silent switch on, takes a screen wake lock and starts location. | P0 | After one tap on a fresh iPhone all four work and a test clip plays with the silent switch on. |
| FR-WEB-03 | KOHRA must stay open with the screen on, and not behind a navigation app; the Start screen says so. The wake lock is taken again whenever the page returns; if the page was hidden for more than 10 s, KOHRA says “KOHRA was paused. No warnings played meanwhile.” | P0 | Switching apps and back takes the wake lock again and plays the paused line. |
| FR-WEB-04 | Works offline after the first load: a service worker caches the app, the audio clips and visited road tiles. | P0 | With the network off, a reload still opens Drive Mode and a held hazard still alerts. |
| FR-WEB-05 | Reload or tab crash: reopening within 5 minutes shows one large Resume button (the browser needs a tap to restart motion, audio and the wake lock). Only one tab drives at a time. | P0 | Reload test shows Resume; a second tab says KOHRA is open elsewhere. |
| FR-WEB-06 | Missing browser features degrade without breaking: no vibration on iPhone (screen and sound carry the alert), emergency contacts typed in, SMS through an sms: link, sharing through the Web Share sheet, plain audio elements where the audio session API is missing. | P0 | Each fallback checked on iPhone Safari. |
| FR-WEB-07 | Native iPhone shell of the same build: alerts with the screen locked, haptics, Bluetooth mesh. | P2 | Designed; not built. |

### 6.16 Simulator and test tools (SIM)

The simulator answers the one question a demo cannot show on a real foggy road: how many crashes in a pileup KOHRA prevents at a given adoption level. Its equipped vehicles run the real core library, and in live mode they travel through the real AWS pipeline.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-SIM-01 | Traffic model: vehicles on a real road from the same tiles, following each other with the Intelligent Driver Model. A driver without KOHRA reacts to an obstacle only once it is within visibility; a driver with KOHRA also reacts to alerts after the reaction time, braking at 3 m/s² toward the lower of the safe speed and the speed that stops short of the announced tail. | P0 | Reproduces a chain collision at 15 m visibility with 0% adoption. |
| FR-SIM-02 | Collisions: a collision happens when a follower’s gap reaches zero; crashed vehicles become stopped obstacles, which is what makes chains. Impact speed is recorded. | P0 | Unit test for the collision rule. |
| FR-SIM-03 | Equipped vehicles run the shared core library for detection, relevance and alerts. In live mode each connects to AWS IoT Core as a virtual device, with every event flagged simulated, and publishes and receives exactly what a phone would. | P0 | The console shows simulated beacons, queues and incidents created by the real services. |
| FR-SIM-04 | Scenarios: Replay Nuh (expressway, 30 vehicles, 15 m visibility, a heavy vehicle stops suddenly), City red lights (proves silence) and Two-way road (P0); Prankster and Emergency team (P1). | P0 | Each P0 scenario runs from the console or the command line. |
| FR-SIM-05 | Batch mode: each adoption level (0, 10, 30, 60, 100%) runs 20 times with fixed seeds, in one process, producing collisions, impact speeds, safe stops and warning lead times as a results table. | P0 | Results reproducible from the seed. |
| FR-SIM-06 | Live mode: the console shows the scenario on the map in real time, with KOHRA and without side by side, every vehicle badged SIMULATED. | P0 | Renders a full Replay Nuh run. |
| FR-SIM-07 | Every simulator result is labelled “simulation estimate”, with its parameters in the repository README. | P0 | Labels present on the console and in the README. |
| FR-SIM-08 | Live metrics: acknowledgements feed alert latency into CloudWatch and the console metrics panel. | P0 | CloudWatch dashboard and console agree. |
| FR-SIM-09 | Trace recorder: a developer setting records raw GPS and motion on the phone (kept on the phone) so drives can be replayed through the detector in tests. Route replay drives a virtual position along any road in the loaded tiles at a chosen speed, with matching synthetic motion, so alerts and countdowns can be tested and filmed at a desk at highway speeds. A debug overlay shows the match, the path and why each hazard was or was not alerted. | P0 | A recorded drive replays the same way every time; route replay at 80 km/h on the Yamuna Expressway tile starts the Red alert at about 556 m. |
| FR-SIM-10 | Test areas: inside a configured test box (the Manipal campus test road and one road in Muhir’s city), the phone treats every road as secondary and lowers two thresholds (hard brake from 20 km/h, stop after at least 15 km/h) so field scripts run safely at 30 km/h or less. The screen shows TEST AREA, events carry the test flag, and footage filmed there is labelled. Test areas exist only on the dev and demo stages. | P0 | Debug overlay shows the override; events carry the flag. |

### 6.17 Map view (MAP)

The map view answers “where is it?” when the driver chooses to look: it draws what the phone already holds (hazards, queues and the road ahead) on a street map around the driver. It is one tap from the Drive screen, sends nothing new, and never hides an alert.

| ID | Requirement | Pri | Acceptance criteria |
| --- | --- | --- | --- |
| FR-MAP-01 | A Map button on the Drive screen opens a full-screen map view; a Back button returns to the Drive screen. Both work at any speed, an exception to FR-ONB-07. The current speed stays on the map view. | P0 | One tap opens and one tap closes, moving or stopped. |
| FR-MAP-02 | The map draws the roads of the loaded road tiles around the driver’s position and heading and follows the vehicle; the driver can pan and zoom, and Recenter resumes following. Where the stage has an Amazon Location Service map style, it is drawn beneath KOHRA’s layers; without one, or offline, the roads from the tiles alone are drawn. OpenStreetMap attribution is always visible. | P0 | With the network off, the map still shows the cached roads and the driver’s position. |
| FR-MAP-03 | Every hazard the phone holds (fast path and clusters, after place merging) is drawn at its place in its level’s colour (Amber, Red, Red+ with a white ring) with its alert word (section 7.4). | P0 | A hazard appears within 1 s of arriving and disappears when it is cleared or expires. |
| FR-MAP-04 | Queues: a cluster with a queue is drawn as a line along the road from its head back to its tail, in its level’s colour, labelled with its length in metres. Where ways join behind, the line follows the one with the smallest turn, as the look-ahead path does (FR-CTX-03), and stops where every way turns more than `path.maxTurnDeg`. | P0 | A queue whose head and tail lie on two joined ways is drawn along both ways, ending at the tail; at a right-angle side road it stays on the main road. |
| FR-MAP-05 | Braking zone: behind each hazard’s tail, the stretch of road in which a vehicle arriving at the driver’s current speed must already be braking is shaded in the hazard’s colour. Its length is the stopping distance (section 13) at the driver’s current speed for the vehicle profile, and at least `map.brakeZoneMinM` so it stays visible when parked. | P0 | At 80 km/h in a Car the zone is 83 m long; parked, it is `map.brakeZoneMinM`. |
| FR-MAP-06 | Any alert (Amber, Red, Red+ or Clear) replaces the map view with the full-screen alert at once; the map returns when the alert ends. | P0 | With the map open, a simulated hazard’s alert screen appears with its first tone. |
| FR-MAP-07 | The map shows no other KOHRA users: only hazard places, queues, braking zones and the driver’s own position. Opening it sends nothing new to KOHRA. With an Amazon Location style, the tile requests reveal the area shown to AWS, as any online map does. | P0 | Payload review: no new topic, event or field; the map’s data comes only from held hazards, road tiles and the driver’s own fix. |

## 7. UX specification

The driving experience is one screen that is quiet almost all the time and becomes a single colour, a single number and a single sentence when something has stopped ahead; every other screen is used only while parked.

### 7.1 Screens

| Screen | When | What it shows | Input allowed |
| --- | --- | --- | --- |
| Welcome | First launch | What KOHRA does, the disclaimer, the consent | Agree |
| Language and profile | First launch | Hindi or English; Car or Heavy | One tap each |
| Start | Every session | Large Start button; “keep KOHRA open, screen on, not behind navigation”; chips for profile and visibility (with its source); settings | Taps |
| Resume | Reload within 5 minutes of a drive | One large Resume button | One tap |
| Mount check | After Start (Car, Heavy) | “Place the phone in its mount and keep still” with a 5 s ring; Skip | Skip |
| Drive (idle) | Driving, no hazard | Current speed (dominant), safe speed beneath, status line (Fog Mode, visibility and its source, connection), TEST AREA badge in a test area; a Report crash button while stopped; a Map button (FR-MAP-01) | None above 10 km/h, except Map |
| Drive (alert) | Hazard relevant | Full-screen colour, distance in metres, one word | None |
| Map view | Opened from Drive with the Map button (section 6.17) | Street map around the driver: own position, hazards by level, queue lines, braking zones, current speed; every alert replaces it | Map and Back at any speed; pan, zoom, Recenter |
| Beacon | Own vehicle stopped as a hazard | “You are a beacon”, vehicles warned, Report crash | Large buttons |
| Are you OK? | After a crash report | Countdown, I’m OK, Get help | Two large buttons |
| SOS | After Get help or the countdown | Call 112, Send location to family, Share location | Large buttons |
| Status strip | Any degraded state | Thin bar on top: No network, GPS weak, Earlier information, No road map | None |
| Settings | Stopped only | Section 6.14 list | Taps |
| Debug overlay | Developer setting or ?debug=1 | Matched road, path, each held hazard and why it was or was not alerted, trace recorder, route replay | Taps (testing only) |
| Alert history (P1) | Stopped only | Last 50 alerts | Scroll |

### 7.2 Alert ladder

| Level | Triggered by | Tone | Voice (English shown; Hindi in 7.3) | Screen | Repeats |
| --- | --- | --- | --- | --- | --- |
| Amber | Sudden braking ahead; slow traffic; an earlier report | Two-note falling chime | “Caution, a vehicle ahead braked suddenly.” | Amber, distance, BRAKING or SLOW | Voice once; beeps from 200 m |
| Red | Vehicles stopped ahead (queue tail) | Rising two-tone, twice | “Caution! Vehicles stopped 300 metres ahead. Slow down.” | Red flashing, distance, STOPPED | Voice at each distance bucket; beeps |
| Red+ | Crash or emergency team ahead | Three rising pulses | “Caution! Crash 300 metres ahead. Go very slowly.” | Red with a thick white border, distance, CRASH or TEAM | Voice at each distance bucket; beeps |
| Clear | Hazard passed or cleared after an alert | Soft rising third | “Road ahead is clear.” | Green flash for 1 s | Once |
| Fault | No network, no GPS, no road map, app was paused | Low double beep | “No network. Live warnings off, earlier information still on.” | Grey status strip | Once; the network line every 5 minutes |
| Advice | Speed above safe speed in Fog Mode | Single soft tick | “Safe speed in this fog is 30. Slow down.” | Speed turns amber | At most every 3 minutes |

### 7.3 Voice script

Every line is generated once with Amazon Polly (neural voice Kajal, hi-IN and en-IN) at build time and cached on the phone as MP3 files. {d} lines exist once per distance bucket (1,000, 500, 300, 200, 100 m) and {v} lines once per safe speed from 10 to 80 km/h in steps of 5. Lines stay under 4 seconds.

| Clip ID | Hindi | English | Variants | Pri |
| --- | --- | --- | --- | --- |
| on | KOHRA चालू है। | KOHRA is on. | 1 | P0 |
| fog\_on | कोहरा मोड चालू। सावधानी से चलाइए। | Fog mode on. Drive carefully. | 1 | P0 |
| fog\_off | कोहरा छंट गया। | Fog has cleared. | 1 | P0 |
| amber\_brake | सावधान, आगे किसी गाड़ी ने अचानक ब्रेक लगाया है। | Caution, a vehicle ahead braked suddenly. | 1 | P0 |
| amber\_slow | आगे ट्रैफ़िक धीमा है। | Slow traffic ahead. | 1 | P0 |
| amber\_old | पहले की जानकारी: आगे गाड़ियाँ रुकी हो सकती हैं। | Earlier report: vehicles may be stopped ahead. | 1 | P0 |
| red\_stop\_{d} | सावधान! {d} मीटर आगे गाड़ियाँ रुकी हैं। धीरे कीजिए। | Caution! Vehicles stopped {d} metres ahead. Slow down. | 5 | P0 |
| red\_stop\_nodist | सावधान! आगे गाड़ियाँ रुकी हैं। धीरे कीजिए। | Caution! Vehicles stopped ahead. Slow down. | 1 | P0 |
| red\_crash\_{d} | सावधान! {d} मीटर आगे दुर्घटना हुई है। बहुत धीरे चलिए। | Caution! Crash {d} metres ahead. Go very slowly. | 5 | P0 |
| red\_crash\_nodist | सावधान! आगे दुर्घटना हुई है। बहुत धीरे चलिए। | Caution! Crash ahead. Go very slowly. | 1 | P0 |
| red\_responder | आगे सड़क पर इमरजेंसी टीम है। बहुत धीरे चलिए। | Emergency team on the road ahead. Go very slowly. | 1 | P0 |
| clear | आगे रास्ता साफ़ है। | Road ahead is clear. | 1 | P0 |
| speed\_{v} | इस कोहरे में सुरक्षित गति {v} है। धीरे चलिए। | Safe speed in this fog is {v}. Slow down. | 15 | P0 |
| beacon | आप सड़क पर रुके हैं। पीछे की गाड़ियों को चेतावनी भेज दी गई है। हैज़र्ड लाइट जलाइए। | You are stopped on the road. Vehicles behind have been warned. Turn on your hazard lights. | 1 | P0 |
| get\_out | अगर सुरक्षित हो, तो गाड़ी से उतरकर सड़क से दूर, रेलिंग के पीछे खड़े हो जाइए। | If it is safe, get out and stand away from the road, behind the barrier. | 1 | P0 |
| crash\_ok | क्या आप ठीक हैं? पंद्रह सेकंड में मदद का विकल्प खुलेगा। | Are you OK? Help options open in 15 seconds. | 1 | P0 |
| sos\_options | मदद के लिए 112 पर कॉल कीजिए, या परिवार को लोकेशन भेजिए। | For help, call 112 or send your location to family. | 1 | P0 |
| net\_lost | नेटवर्क नहीं है। लाइव चेतावनी बंद है, पहले की जानकारी चालू है। | No network. Live warnings off, earlier information still on. | 1 | P0 |
| net\_back | KOHRA वापस चालू है। | KOHRA is back. | 1 | P0 |
| gps\_lost | GPS नहीं मिल रहा। चेतावनी रुकी हुई है। | No GPS. Warnings are paused. | 1 | P0 |
| gps\_back | GPS वापस मिल गया। | GPS is back. | 1 | P0 |
| paused | KOHRA रुका हुआ था। इस बीच कोई चेतावनी नहीं चली। | KOHRA was paused. No warnings played meanwhile. | 1 | P0 |
| nomap | यहाँ का सड़क नक्शा नहीं है। चेतावनी बंद है। | No road map here. Warnings are off. | 1 | P0 |
| fog\_next\_hour | अगले घंटे घना कोहरा संभव है। | Dense fog likely in the next hour. | 1 | P1 |
| test\_intro | यह KOHRA की चेतावनियों का टेस्ट है। | This is a test of KOHRA’s warnings. | 1 | P1 |
| red\_people\_{d} | सावधान! {d} मीटर आगे सड़क पर लोग हैं। बहुत धीरे चलिए। | Caution! People on the road {d} metres ahead. Go very slowly. | 5 | P1 |
| red\_people\_nodist | सावधान! आगे सड़क पर लोग हैं। बहुत धीरे चलिए। | Caution! People on the road ahead. Go very slowly. | 1 | P1 |

Total per language: 45 P0 clips (20 single lines plus 25 distance and speed variants) and 8 P1 clips, about 2 MB for both languages (estimate).

### 7.4 Sound design and visual rules

**Sound**

- Every level opens with its own tone before the voice, so a driver knows the severity in under half a second even if the words are lost in cab noise.
- Tones are short and distinct in pitch direction: Amber falls (two notes, 300 ms), Red rises (two tones, played twice, 600 ms), Red+ is three rising pulses (900 ms), Clear is a soft rising third, Fault a low double beep.
- Proximity beeps are a 1 kHz click, 80 ms long, from 1 per second at 500 m to 4 per second at 100 m and below.
- All clips are normalised to the same loudness; the driver sets the phone’s volume before driving.

**Visual**

- One number dominates every driving screen: speed when idle, distance during an alert. At least 120 pt for the alert distance and 96 pt for speed.
- One word per alert, in capitals: STOPPED, BRAKING, SLOW, CRASH, TEAM, CLEAR.
- Colour carries severity, and the word and border repeat it for colour-blind drivers: green idle, amber, red, red with a thick white border for Red+, grey for faults.
- Dark background by default; contrast ratio of at least 7:1 for every number and word.
- No maps, lists or small text on the driving screens. The map view (FR-MAP-01) is a separate screen the driver opens, and any alert replaces it.
- Works in portrait and landscape so it fits any mount.
- Red flashes at 1 Hz unless reduce motion is on, in which case it stays solid with a pulsing border.
- Buttons used while stopped are at least 64 pt tall; the I’m OK button fills the top half of the screen.

**The 5 AM test.** Every screen and sound must pass this: a tired driver who has never seen the app understands a red alert with eyes on the road, in a noisy cab, without touching anything.

## 8. Non-functional requirements

KOHRA’s hardest non-functional promise is time: a hazard must reach the follower’s ears in under 2 seconds (p95), so latency gets a budget per step and every other requirement is sized so it never threatens that budget.

**Latency budget, beacon event to follower audio (fast path, 4G)**

| Step | Budget (p95) |
| --- | --- |
| Phone stores the event in its outbox and publishes it (MQTT, QoS 1) | 200 ms |
| Mobile uplink to AWS IoT Core in Mumbai | 300 ms |
| Broker rule republishes to the tile’s hazard topic | 100 ms |
| Broker to follower, mobile downlink | 300 ms |
| Follower relevance test | 50 ms |
| Audio playback starts | 150 ms |
| Total | 1,100 ms (the p95 target of 2,000 ms leaves 900 ms for network variance) |

Detection time is not in this budget: a hard brake is confirmed about 1 s after it starts, and an unexpected stop is sent between 1 s (emergency stop) and 11 s (tertiary road) after the vehicle comes to a halt (FR-DET-02).

| ID | Area | Requirement |
| --- | --- | --- |
| NFR-01 | Latency | Beacon event to follower audio p50 ≤ 1.0 s and p95 ≤ 2.0 s on 4G; state path (merged state, queue tail) p95 ≤ 2.0 s. |
| NFR-02 | Scale | Designed for 100,000 concurrent Drive Mode sessions in one region and a busy tile with 2,000 subscribers, after raising AWS IoT Core quotas and the scale-out steps in TD section 18. The hackathon runs within default quotas; scale is shown only by the design and the simulator. |
| NFR-03 | Message efficiency | Idle driving sends no position stream: only events and acknowledgements (MQTT keep-alive pings aside). Target ≤ 100 messages per driver-hour outside hazards. |
| NFR-04 | Availability | Managed, multi-AZ services only. When the cloud is unreachable, the phone keeps safe speed, held hazards and the coach working, and says so (FR-RES-06). |
| NFR-05 | Battery and heat | Measured and reported on a test iPhone with the screen on; a charger is the recommended setup. |
| NFR-06 | Mobile data | Measured and reported; product target ≤ 5 MB per hour including road tiles, which are cached on the phone for 7 days. |
| NFR-07 | Security | TLS 1.2 or later everywhere; short-lived credentials only (no keys in the app); each device connects only under its own identity and may publish only to its event topics; least-privilege IAM; responder accounts in a separate user pool group. |
| NFR-08 | Privacy | No personal data from drivers; anonymous IDs; no trip storage; event data deleted within 24 hours; incidents kept 90 days (section 12). |
| NFR-09 | Accessibility | Audio-first design; a flashing full-screen alert for drivers who cannot hear (plus vibration where supported); screen-reader labels and text that follows the phone’s text size on all non-driving screens; colour never the only signal. |
| NFR-10 | Localisation | All text and audio externalised; Hindi and English in v1; adding a language needs no code change. |
| NFR-11 | Maintainability | One TypeScript monorepo; the shared core library has ≥ 80% unit-test coverage; message contracts versioned (v1 in every topic); all infrastructure as code; one command deploys a stage. |
| NFR-12 | Observability | Every event and acknowledgement carries a hazard ID used across logs and metrics; a dashboard for latency, throughput and errors; an alarm on latency p95 above 2 s. |
| NFR-13 | Cost | Under US$0.001 per driver-hour at scale (cost model in TD section 19); hackathon spend under US$25 with budget alarms. |
| NFR-14 | Portability | The core library has no platform dependency, so a native shell or an Android app can reuse it. |
| NFR-15 | Licences | OpenStreetMap data under ODbL with attribution; the free Open-Meteo API is for non-commercial use, so a commercial licence or another weather source is needed before launch. |

## 9. Edge cases

Each edge case has one owning rule; when two rules conflict, KOHRA chooses the safer outcome for the follower, but never at the cost of a wrong-direction or stale alert, because those destroy trust.

| ID | Situation | What KOHRA does | Rule | Pri |
| --- | --- | --- | --- | --- |
| EC-01 | Red light or signal queue | Signal within 80 m ahead: expected stop, no event. Followers below 15 km/h never alert anyway. | FR-CTX-04, FR-RLY-08 | P0 |
| EC-02 | Signal missing from OpenStreetMap | Treated as an unexpected stop on main roads. The overrides file adds missing signals on the test routes; learned stops are P2. | FR-CTX-01 | P0 |
| EC-03 | Toll plaza queue | Toll within 400 m ahead: expected stop. | FR-CTX-04 | P0 |
| EC-04 | Traffic jam on a highway | A real hazard: Red “vehicles stopped”, never “accident”. | FR-DET-02 | P0 |
| EC-05 | Vehicle pulls onto the shoulder gently (dhaba, rest, breakdown) | Still a hazard (parked trucks are hit in fog), but Amber because the stop was gradual, until a second device stops there. | FR-RLY-04 | P0 |
| EC-06 | Bus at an unofficial highway stop | Gradual stop: Amber. At a mapped bus stop: no event. | FR-RLY-04, FR-CTX-04 | P0 |
| EC-07 | Two phones in one vehicle | Both hazards fall in one place: one alert. | FR-RLY-05 | P0 |
| EC-08 | Phone in a pocket or held by a passenger | No calibrated mount: the speed-only hard-brake rule; stops work as normal. | FR-DET-03 | P0 |
| EC-09 | Potholes, speed breakers | The hard-brake rule needs a sustained filtered deceleration and a speed drop, so a single spike never triggers it. | FR-DET-03 | P0 |
| EC-10 | Dual carriageway | Each side is a separate one-way road in the map; the matcher never mixes them while moving. | FR-CTX-02 | P0 |
| EC-11 | Flyover above a road, parallel service road | Layer and bridge values plus the path test keep them apart. | FR-CTX-05, FR-RLY-06 | P0 |
| EC-12 | Two-way undivided road | The beacon’s last heading while moving sets its direction. | FR-RLY-09 | P0 |
| EC-13 | GPS loss in a tunnel or under a flyover | Up to 10 s: alerts without spoken distance; then the GPS Fault line. Dead reckoning is P1. | FR-RES-01 | P0 |
| EC-14 | City GPS multipath | Fixes worse than 50 m count as degraded; low-speed roads alert only for Red+. | FR-RES-01, FR-RLY-10 | P0 |
| EC-15 | Network dead zone | Held hazards still alert, events wait in the outbox, the driver hears the network line. | FR-RES-02 to 06 | P0 |
| EC-16 | Beacon phone dies or the app closes | The hazard expires 10 minutes after the last heartbeat. | FR-TRU-03 | P0 |
| EC-17 | Driver walks away from the stopped car with the phone | Heartbeats keep the stop point, so the hazard stays at the car while Drive Mode runs. | FR-DET-05 | P0 |
| EC-18 | Follower turns off before reaching the hazard | The look-ahead path follows the new road; the alert is dismissed within 2 s of leaving the path. | FR-CTX-03 | P0 |
| EC-19 | Stopped vehicle in another lane of the same carriageway | Alert anyway: in fog every lane is affected. Lane-level detail is not claimed. | FR-RLY-06 | P0 |
| EC-20 | Unequipped vehicles in the queue | Invisible to KOHRA; speech never states counts; the tail is the rearmost equipped vehicle, so warnings may come late for queues of unequipped vehicles. | FR-QUE-04 | P0 |
| EC-21 | Warned driver brakes hard | Becomes a queue member, not a new hazard. | FR-DET-04 | P0 |
| EC-22 | Several hazards ahead | The highest level is announced first, then the nearest; the next is announced after the first is passed. | FR-ALR-07 | P0 |
| EC-23 | Crash and emergency team at the same place | One place, level Red+. | FR-RLY-05 | P0 |
| EC-24 | Phone clock wrong | Event times are corrected with the server clock offset. | FR-DET-08 | P0 |
| EC-25 | KOHRA hidden: app switch, screen lock, incoming call, navigation app in front | Alerts stop while hidden; on return KOHRA says it was paused. | FR-WEB-03 | P0 |
| EC-26 | Forecast says clear but fog is dense | Hazard alerts are unaffected; the driver sets visibility before driving to get safe-speed advice. | FR-SPD-01, FR-SPD-04 | P0 |
| EC-27 | Prankster or GPS spoofing | Validation and rate limits on the state path in P0; quarantine on both paths in P1; attestation in P2. | FR-TRU-01, 02, 06 | P0 / P1 |
| EC-28 | Simulated vehicles near real ones | Simulated events carry a flag and exist only on the dev and demo stages, where the console badges them. | FR-SIM-03 | P0 |
| EC-29 | Railway level crossing closed | Expected stop within 200 m ahead. | FR-CTX-04 | P0 |
| EC-30 | Hazard near a tile edge | The 9-tile subscription delivers it; events about a cluster carry its home tile, so the cloud processes them together. | FR-RLY-02, TD 10.1 | P0 |
| EC-31 | Festival or wedding traffic, very dense tile | Tile state coalesced to 1 update per second; rate limits per device. | FR-QUE-02, FR-TRU-02 | P0 |
| EC-32 | Vehicle driving the wrong way on a one-way road | The matcher allows only the legal direction on one-way roads, so it gets no path and no alerts. Warning others about it is cut. | FR-CTX-02 | P0 |
| EC-33 | Driver moves outside the built map areas | The road-map Fault line plays and hazard alerts stay off; safe speed still shows. | FR-CTX-01 | P0 |

## 10. Prioritisation

P0 is the core loop and must pass every acceptance criterion by Gate 4; P1 starts only after Gate 4, in the order listed; P2 is designed but not built; the cut list is closed.

**P0: must pass by Gate 4**

| Capability | Requirements |
| --- | --- |
| Onboarding and Drive Mode | FR-ONB-01 to 07 |
| Road tiles, map matching, look-ahead path, stop context, stacked roads | FR-CTX-01 to 06 |
| Speed estimation; unexpected stop, hard brake, queue join, heartbeat, resume, crash report | FR-DET-01 to 09 |
| Fast and state paths, one severity rule, one alert per place, relevance tests | FR-RLY-01 to 10 |
| Queue-tail tracking and slow-traffic stage | FR-QUE-01 to 06 |
| Alert ladder, voice clips, distance buckets, beeps, acknowledgements | FR-ALR-01 to 10 |
| Visibility, Fog Mode, safe speed and advice | FR-SPD-01 to 06 |
| You’re-the-hazard coach with warned count | FR-SLF-01 to 04 |
| Crash flow, SOS prompts, automatic incidents | FR-SOS-01 to 08 |
| Responder Console: map, incidents, emergency-team marker, metrics, simulator controls | FR-CON-01 to 06 |
| Validation, rate limit, lifecycle and expiry | FR-TRU-01 to 05 |
| Resilience: GPS gaps, held hazards, offline alerts, outbox, reconnect, spoken faults | FR-RES-01 to 06 |
| Car and Heavy profiles | FR-PRF-01 to 03 |
| Settings, consent and privacy screen | FR-SET-01 to 04 |
| Mobile web app: one-tap start, stay-open rule, offline, resume, fallbacks | FR-WEB-01 to 06 |
| Simulator (Replay Nuh, City red lights, Two-way road), metrics, trace recorder, route replay, debug overlay, test areas | FR-SIM-01 to 10 |
| Map view: street map with hazards, queue lines and braking zones | FR-MAP-01 to 07 |

**P1: in this order, after Gate 4**

1. Hidden Markov model map matcher (FR-CTX-07)
2. Automatic crash detection (FR-DET-10)
3. Pass-through clearing, quarantine, false-alert rate and the Prankster scenario (FR-DET-11, FR-TRU-06, FR-TRU-07, FR-SIM-04)
4. Fog outlook banner and line (FR-SPD-07)
5. Dead reckoning in GPS gaps (FR-RES-07)
6. Two-wheeler profile (FR-PRF-04)
7. Incident actions, responder email and the Emergency team scenario (FR-CON-07, FR-SOS-09, FR-SIM-04)
8. People-on-road button (FR-SLF-05)
9. Test alerts and alert history (FR-ONB-08, FR-ALR-11)
10. Reset ID and delete my data (FR-SET-05)

**P2: designed, not built**

1. Native iPhone shell: alerts with the screen locked, haptics, Bluetooth mesh relay (FR-WEB-07, FR-RES-08)
2. In-app Responder Mode and a fleet and bus-operator view (FR-CON-08)
3. ERSS 112 and NHAI 1033 integration (FR-SOS-10)
4. Device reputation scoring and app attestation (FR-TRU-08)
5. Learned stops (unmapped signals, check posts) and a network dead-zone layer
6. Learned detectors, run in shadow mode beside the rules and promoted only after beating them on labelled drives
7. Route planner with the least foggy departure time
8. Remote configuration of thresholds without a release
9. Crowd fog estimate from slow traffic
10. Native Android app, regional languages (Punjabi, Bhojpuri, Haryanvi), camera-based visibility, expressway signboard integration, a commercial weather source

**Cut (not this product)**

| Cut | Reason |
| --- | --- |
| Drowsiness detection | A different problem |
| Tailgating warning | Works only if the vehicle directly ahead also runs KOHRA |
| “Ghost tail light” picture of the car ahead | Pulls eyes to the screen |
| Fog convoys or platooning | Liability and coordination cost |
| Warning others about wrong-way vehicles | Phone heading is too noisy to accuse a vehicle |
| LLM or agent features (chatbot, AI summaries) | Nothing in the safety path needs them |
| SMS, WhatsApp or call alerts to drivers | Blocked without TRAI DLT registration; reading messages while driving is unsafe |
| Navigation in Drive Mode | Navigation apps already do it; the map view (section 6.17) shows hazards, not routes |
| Battery and temperature handling in the web app | iPhone Safari exposes neither battery level nor device temperature |
| Evacuation cards, vehicle checklists, trip sharing, insurance exports, hotspot analytics, driver scores | Each solves someone else’s problem |

## 11. Risks, assumptions, dependencies and open questions

The risks most likely to sink the build are iPhone Safari limits, map-matching and signal gaps on real Indian roads, and running out of time; each has a fallback decided now (Build and Demo Plan, section 9).

**Risks**

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| iPhone Safari limits: the silent switch mutes web audio, the screen sleeps, a hidden page stops | Medium | High | Audio session set to playback (plain audio elements as fallback); wake lock on Start and on every return (a muted looping video as fallback, Auto-Lock set to Never for tests); the stay-open rule shown and spoken; all checked on Muhir’s iPhone at Gate 0, before feature work |
| KOHRA cannot share a phone with a navigation app | Certain | Medium | Stated on the Start screen and in the pitch; the recommended setup is a dedicated mounted phone; the native shell (P2) removes the limit |
| Map matching wrong at complex junctions or flyovers | Medium | High | Conservative relevance (same direction, same layer, on path); recorded Manipal drives as tests; the debug overlay shows the match; the HMM matcher is the next step (P1) |
| OpenStreetMap gaps: missing signals, wrong one-way tags | High | Medium | Overrides file for the test routes; followers under 15 km/h never alert; field test F9 measures the silence |
| Alert fatigue in clear weather (alerts are not gated by fog) | Medium | Medium | Expected stops, low-speed roads, gradual stops as Amber, approaching-only; measured in field tests |
| GPS lag and noise give late or false detections | Medium | Medium | Speed filter with a stillness test; thresholds checked on recorded traces |
| AWS IoT Core quotas lower in Mumbai | Medium | Low for the demo, high at scale | Check Service Quotas on Day 1; the demo fits defaults |
| Two people, three and a half days, different cities | High | High | Contracts first, mocks on both sides, a small P0, gates on a video call, one build brief per component for AI coding tools |
| The team cannot drive together for field tests | Certain | Medium | One real phone on a real road with virtual cars on the same road from route replay or the simulator, all through the cloud; friends join as extra real cars by opening the link |
| No real fog in Manipal for filming | Certain | Medium | Set visibility manually; the simulator shows fog; both labelled |
| Field test safety | Medium | High | Closed campus road or empty lot, 30 km/h or less, the driver never touches the phone, a third person films |
| Fake hazards on the fast path before P1 quarantine | Low now | Medium | Rate limit and validation on the state path; quarantine on both paths in P1 |
| Forecast visibility wrong | High | Low | It only affects safe-speed advice; the driver can set visibility before driving |
| Polly mispronounces “KOHRA” or Hindi numbers | Medium | Low | Review every clip on Day 1; adjust text or pronunciation markup |
| Liability if an alert fails or misleads | Low | High | Advisory disclaimer, zero-touch design, legal review before public launch |

**Assumptions**

- Drivers mount the phone and keep KOHRA open on screen, ideally on a charger.
- Most target roads have 4G coverage most of the time.
- OpenStreetMap covers India’s main roads well enough for matching (to be measured in Manipal and on the Replay Nuh geometry).
- Test iPhones run iOS 17 or later (Safari’s audio session control); iOS 18.4 or later if KOHRA is added to the Home Screen, because the wake lock works there only from 18.4.
- The AWS account is in ap-south-1 with free-tier credits.

**Dependencies**

| Dependency | Used for |
| --- | --- |
| AWS IoT Core, Cognito, Lambda, Kinesis, DynamoDB, EventBridge, API Gateway | Messaging, identity, services, storage, APIs, schedules |
| S3, CloudFront, CloudWatch, AWS CDK | Hosting, tiles, metrics, infrastructure as code |
| Amazon Location Service | Console map; the driver’s map view when the stage has a map key |
| Amazon Polly | Voice clips at build time |
| OpenStreetMap (Overpass API for the hackathon areas) | Road tiles |
| Open-Meteo forecast API | Visibility forecasts |
| React, Vite, MapLibre GL JS, mqtt.js, AWS SDK for JavaScript v3 | Phone app and console |

**Open questions**

1. Do Mumbai’s AWS IoT Core default quotas match the standard or the lower “select regions” values? Check on Day 1.
2. How noisy is the stillness signal in a stopped car with the engine running? Measured at field test 1; the stillness thresholds are set from it.
3. Which commercial weather source replaces the free Open-Meteo API before public launch?
4. What do OpenStreetMap’s ODbL terms require for road tiles shipped inside the app?
5. Legal review of the disclaimer, the SOS wording and the advice to leave the vehicle before public launch.

## 12. Legal, privacy and safety requirements

KOHRA is an advisory, zero-touch safety aid that collects no personal data from drivers; this section fixes the wording, the data inventory and the limits that keep it that way. It is the team’s reading of the rules, not legal advice; a lawyer reviews it before public launch.

**Driving law.** Section 184 of the Motor Vehicles Act treats using a handheld device while driving as dangerous driving; the 2020 amendment to the Central Motor Vehicles Rules allows a device to be used for route navigation if it does not distract the driver. KOHRA therefore runs mounted, speaks instead of showing, and takes no input above 10 km/h (FR-ONB-07).

**Disclaimer (shown at onboarding and in About):** “KOHRA is an advisory aid. It cannot see every vehicle and its warnings may be late, missing or wrong. Always drive to the conditions, keep a safe distance and follow traffic law. Do not touch your phone while driving. KOHRA is not an emergency service; in an emergency call 112.”

**Data protection.** KOHRA is built to meet the Digital Personal Data Protection Act 2023 and its 2025 Rules now, ahead of their obligations taking full effect: plain-language notice and consent (FR-SET-03), a single purpose (road-safety warnings), data minimisation, short retention, event data that expires within 24 hours and deletion on request (FR-SET-05, P1), security safeguards (NFR-07) and a breach response plan with CERT-In reporting before launch.

**Data inventory**

| Data | Leaves the phone? | Stored in | Kept for | Purpose |
| --- | --- | --- | --- | --- |
| Anonymous device ID | Yes | Cognito identity pool; added to events by the cloud | Until the driver resets it (P1) or stops using KOHRA | Messaging identity, rate limit |
| Hazard and queue events (position, speed, heading, road, profile, time) | Yes | DynamoDB, inside cluster records | 24 hours after the cluster ends | Warnings, queue tails, incidents |
| Rate-limit record (hazard IDs a device started in the last 10 minutes) | Derived in the cloud | DynamoDB | 24 hours | Rate limit |
| Alert acknowledgements (hazard, times, distance, speed, visibility, level) | Yes | DynamoDB (warned count), CloudWatch metrics | 24 hours raw; aggregate metrics as long as CloudWatch keeps them (up to 15 months) | Latency and quality metrics |
| Incidents (location, time, counts, status) | Derived in the cloud | DynamoDB | 90 days | Responders, audit |
| Responder accounts (name, email) | Yes | Cognito user pool | While active | Console access |
| Continuous location track or trip history | Never collected | Nowhere | Not applicable | Not applicable |
| Emergency contacts, alert history, sensor traces | No | Phone only | Until the user deletes them | SOS prompts, review, testing |

**Safety wording rules**

- Never say “accident” unless a crash was detected or reported; otherwise “vehicles stopped”.
- Never state counts of vehicles, because unequipped vehicles are invisible.
- Advice to leave a vehicle is always conditional: “if it is safe”.
- SOS always needs the user’s tap to call or send; KOHRA never claims to have called anyone.
- Simulator numbers are always labelled as simulation estimates, never as real-world results.

**Other obligations**

- **Telecom:** no SMS is sent from the cloud (TRAI DLT registration is required for that); the phone’s own SMS composer is used, sent by the user.
- **Maps:** OpenStreetMap attribution in the app and console; ODbL obligations for tiles reviewed before launch.
- **Weather data:** free Open-Meteo use is non-commercial; replace or license before launch.
- **App Store (native shell, if published later):** background location and motion usage are justified in the permission texts; the app is rated for drivers (18+).
- **Responder data:** names and emails of responders are processed only for access and audit, with their consent at sign-up.

## 13. Appendix: formulas and sources

All physics in KOHRA reduces to four formulas, shared by the phone, the cloud and the simulator.

**Stopping distance** at speed v (m/s), reaction time t (s), braking a (m/s²):

```latex
d_{stop} = v \, t + \frac{v^2}{2a}
```

**Safe speed** for visibility D (m): the speed whose stopping distance equals D:

```latex
v_{safe} = a \left( -t + \sqrt{t^2 + \frac{2D}{a}} \right)
```

**Warning distance** for follower speed v and lead time T, with a minimum distance:

```latex
D_{warn} = \min\left(3000,\ \max\left(D_{min},\ v \, T\right)\right)
```

**Closing time** for path distance d to the hazard (or queue tail):

```latex
t_{close} = \frac{d}{v}
```

**Safe speed by visibility and profile** (km/h, rounded down to 5; Car t = 1.5 s, a = 5.0; Heavy t = 2.0 s, a = 3.5; Two-wheeler t = 1.5 s, a = 4.0)

| Visibility | Car | Heavy | Two-wheeler |
| --- | --- | --- | --- |
| 15 m | 20 | 15 | 20 |
| 25 m | 35 | 25 | 30 |
| 50 m | 55 | 45 | 50 |
| 100 m | 90 | 70 | 80 |

At 80 km/h a car needs about 83 m to stop, and its red warning starts 556 m (25 s) before the queue tail.

**Sources**

- [MoRTH fog accident figures 2021 and 2022, via Deccan Herald](https://deccanherald.com/india/fog-ahead-experts-say-refrain-from-speeding-use-blinkers-be-attentive-2834194)
- [Nuh pileup, Hindustan Times Gurugram, 16 Dec 2025](https://www.magzter.com/nb/stories/newspaper/Hindustan-Times-Gurugram/LOW-VISIBILITY-TRIGGERS-PILEUPS-IN-NCR-4-DIE)
- [Yamuna Expressway pileup, The Federal](https://thefederal.com/category/news/severe-fog-sparks-deadly-chain-collision-on-yamuna-expressway-several-feared-dead-220906)
- [26 fog-linked deaths in Uttar Pradesh, Hindustan Times Noida](https://www.magzter.com/en/stories/newspaper/Hindustan-Times-Noida/UP-26-DIE-IN-FOGRELATED-ACCIDENTS)
- [Agra-Lucknow Expressway pileup, DriveSpark](https://www.drivespark.com/off-beat/agra-lucknow-expressway-fog-pileup-tips-to-drive-in-the-fog-011-080059.html)
- [Meham and Delhi-Mumbai Expressway crashes, NewsBytes](https://www.newsbytesapp.com/news/india/4-killed-in-crash-on-mumbai-delhi-expressway-due-to-fog/story)
- [PIB: fog warning system on highways, Dec 2024](https://pib.gov.in/PressReleasePage.aspx?PRID=2083424)
- [NHAI and Reliance Jio safety alert MoU, Deccan Herald](https://www.deccanherald.com/amp/story/business%2Fnhai-reliance-jio-sign-mou-for-mobile-safety-alert-system-for-road-users-3817669)
- [Lee et al. 2002, collision warning timing, PubMed](https://pubmed.ncbi.nlm.nih.gov/12452276/)
- [UCF fog warning simulator study, SAFER-SIM](http://safersim.nads-sc.uiowa.edu/final_reports/UCF%201%20Y1_report.pdf)
- [IIHS: advanced driver assistance effectiveness](https://www.iihs.org/research-areas/advanced-driver-assistance)
- [MHA: Emergency Response Support System (112)](https://www.mha.gov.in/emergency-response-support-system-erss)
- [AWS IoT Core endpoints and quotas](https://docs.aws.amazon.com/general/latest/gr/iot-core.html)
- [AWS IoT Core pricing](https://aws.amazon.com/iot-core/pricing/)
- [AWS IoT Core: authorization with Amazon Cognito identities](https://docs.aws.amazon.com/iot/latest/developerguide/cog-iot-policies.html)
- [Amazon Location Service endpoints (ap-south-1)](https://docs.aws.amazon.com/general/latest/gr/location.html)
- [WebKit: setting the audio session to playback lets web audio ignore the silent switch](https://bugs.webkit.org/show_bug.cgi?id=237322)
- [Can I use: Screen Wake Lock on iOS Safari (full support from 18.4)](https://caniuse.com/mdn-api_wakelock)
- [Apple: setting up an iOS device as a Bluetooth peripheral](https://developer.apple.com/library/content/documentation/NetworkingInternetWeb/Conceptual/CoreBluetooth_concepts/BestPracticesForSettingUpYourIOSDeviceAsAPeripheral/BestPracticesForSettingUpYourIOSDeviceAsAPeripheral.html)
- [Open-Meteo forecast API (visibility variable)](https://open-meteo.com/en/docs)