# KOHRA: configuration reference

Every key in TD 22 (`@kohra/core/contracts/config.ts`), one row per key. The phone, the services and the simulator import the same file; a threshold changes only in config, with `tools/replay-report` evidence (TD 22, AGENTS.md). Remote configuration is P2 (TD 22). Units inside code are metres, seconds and m/s; km/h only for people (AGENTS.md), so km/h keys are converted at the point of use.

## P0 keys

| Group | Key | Default | Unit | Used by (requirement / section) |
| --- | --- | --- | --- | --- |
| Sensors | `gps.intervalMs` | 1000 | ms | TD 8.1 |
| Sensors | `motion.hz` | 50 | Hz | TD 8.1 |
| Sensors | `gps.degradedAccuracyM` | 50 | m | FR-RES-01, TD 14.1 |
| Sensors | `gps.degradedGapS` | 3 | s | FR-RES-01, TD 14.1 |
| Sensors | `gps.lostAfterS` | 10 | s | FR-RES-01, TD 14.1 |
| Estimation | `still.windowS` | 1 | s | FR-DET-01, TD 8.2 |
| Estimation | `still.accStdMs2` | 0.25 | m/s² | FR-DET-01, TD 8.2 |
| Estimation | `still.gyroDegS` | 3 | °/s | FR-DET-01, TD 8.2 |
| Estimation | `still.maxGpsSpeedMs` | 2 | m/s | FR-DET-01, TD 8.2, TD 21 invariant 11 |
| Estimation | `kf.accelSigma` | 0.5 | m/s² | FR-DET-01, TD 8.2 |
| Estimation | `kf.accelSigmaNoMount` | 2.0 | m/s² | FR-DET-01, TD 8.2 |
| Estimation | `kf.gpsSpeedSigma` | 0.5 | m/s | FR-DET-01, TD 8.2 |
| Estimation | `kf.derivedSpeedSigma` | 1.5 | m/s | FR-DET-01, TD 8.2 |
| Estimation | `kf.gateNis` | 9 | none | FR-DET-01, TD 8.2 |
| Estimation | `kf.zuptSigma` | 0.05 | m/s | FR-DET-01, TD 8.2 |
| Estimation | `mount.checkS` | 5 | s | FR-ONB-05 |
| Estimation | `cal.minR2` | 0.6 | none | FR-ONB-05, TD 8.2 |
| Estimation | `cal.minSamples` | 10 | count | FR-ONB-05, TD 8.2 |
| Estimation | `cal.minAbsAccel` | 0.5 | m/s² | FR-ONB-05, TD 8.2 |
| Estimation | `cal.resetDeg` | 20 | ° | FR-ONB-05, TD 8.2 |
| Detection | `brake.decel` | 3.5 | m/s² | FR-DET-03, TD 8.3 |
| Detection | `brake.holdS` | 0.5 | s | FR-DET-03, TD 8.3 |
| Detection | `brake.minSpeedKmh` | 30 | km/h | FR-DET-03, TD 8.3 |
| Detection | `brake.speedDropKmh` | 12 | km/h | FR-DET-03, TD 8.3 |
| Detection | `brake.windowS` | 3 | s | FR-DET-03, TD 8.3 |
| Detection | `brake.cooldownS` | 20 | s | FR-DET-03, TD 8.3 |
| Detection | `brake.noMountMinKmh` | 40 | km/h | FR-DET-03, TD 8.3 |
| Detection | `brake.noMountDropKmh` | 20 | km/h | FR-DET-03, TD 8.3 |
| Detection | `stop.enterKmh` | 8 | km/h | FR-DET-02, TD 8.4 |
| Detection | `stop.stillKmh` | 3 | km/h | FR-DET-02, TD 8.4 |
| Detection | `stop.stillHoldS` | 1 | s | FR-DET-02, TD 8.4 |
| Detection | `stop.exitKmh` | 10 | km/h | FR-DET-02, TD 8.4 |
| Detection | `stop.exitHoldS` | 3 | s | FR-DET-02, TD 8.4 |
| Detection | `stop.priorSpeedKmh` | 25 | km/h | FR-DET-02, FR-TRU-01 (cloud check of `spdBefore`), TD 8.4, TD 10.5 |
| Detection | `stop.priorWindowS` | 60 | s | FR-DET-02, TD 8.4 |
| Detection | `stop.peakWindowS` | 10 | s | FR-DET-02, TD 8.4 |
| Detection | `stop.dwellEmergencyS` | 0 | s | FR-DET-02, TD 8.4 |
| Detection | `stop.dwellMotorwayS` | 3 | s | FR-DET-02, TD 8.4 |
| Detection | `stop.dwellPrimaryS` | 6 | s | FR-DET-02, TD 8.4 |
| Detection | `stop.dwellTertiaryS` | 10 | s | FR-DET-02, TD 8.4 |
| Detection | `stop.emergencyDecel` | 4.5 | m/s² | FR-DET-02, TD 8.4 |
| Detection | `stop.gradualDecel` | 2 | m/s² | FR-DET-02, PRD 6.4, TD 8.4 |
| Detection | `queue.speedKmh` | 15 | km/h | FR-DET-04, FR-QUE-01, FR-QUE-05, TD 10.2, TD 10.3 (tail and slow-traffic threshold) |
| Detection | `queue.aheadM` | 300 | m | FR-DET-04, TD 8.4 |
| Detection | `queue.alertWindowS` | 60 | s | FR-DET-04, TD 8.4 |
| Detection | `queue.alertDistFactor` | 1.5 | times | FR-DET-04, TD 8.4 |
| Detection | `queue.posMoveM` | 25 | m | FR-DET-04, TD 8.4 |
| Detection | `queue.posMaxS` | 30 | s | FR-DET-04, TD 8.4 |
| Detection | `queue.exitKmh` | 30 | km/h | FR-DET-04, TD 8.4 |
| Detection | `queue.exitHoldS` | 15 | s | FR-DET-04, TD 8.4 |
| Detection | `beacon.heartbeatS` | 20 | s | FR-DET-05, TD 8.4 |
| Detection | `resume.speedKmh` | 20 | km/h | FR-DET-06, TD 8.4 |
| Detection | `resume.holdS` | 15 | s | FR-DET-06, TD 8.4 |
| Stop context | `ctx.signalAheadM` | 80 | m | FR-CTX-04, TD 8.5 |
| Stop context | `ctx.signalBehindM` | 15 | m | FR-CTX-04, TD 8.5 |
| Stop context | `ctx.junctionM` | 40 | m | FR-CTX-04, TD 8.5 |
| Stop context | `ctx.roundaboutM` | 40 | m | FR-CTX-04, TD 8.5 |
| Stop context | `ctx.tollAheadM` | 400 | m | FR-CTX-04, TD 8.5 |
| Stop context | `ctx.crossingAheadM` | 200 | m | FR-CTX-04, TD 8.5 |
| Stop context | `ctx.busStopM` | 30 | m | FR-CTX-04, TD 8.5 |
| Stop context | `ctx.fuelParkingM` | 50 | m | FR-CTX-04, TD 8.5 |
| Stop context | `ctx.offRoadM` | 30 | m | FR-CTX-04, TD 8.5 |
| Matching | `match.radiusM` | 25 (or 2 × accuracy, whichever is larger) | m | TD 9.1 |
| Matching | `match.maxCandidates` | 8 | count | TD 9.1 |
| Matching | `match.headingSigmaDeg` | 30 | ° | TD 9.1 |
| Matching | `match.costHop` | 2.0 | cost | TD 9.1 |
| Matching | `match.costUnlinked` | 8.0 | cost | TD 9.1 |
| Matching | `match.switchMargin` | 1.0 | cost | TD 9.1 |
| Matching | `match.switchFixes` | 2 | fixes | TD 9.1 |
| Path | `path.lengthM` | 3000 | m | FR-CTX-03, TD 9.2 |
| Path | `path.recomputeBelowM` | 1500 | m | FR-CTX-03, TD 9.2 |
| Path | `path.maxTurnDeg` | 60 | ° | FR-CTX-03, TD 9.2 |
| Relevance | `rel.lateralM` | 30 | m | FR-RLY-06, TD 9.3 |
| Relevance | `rel.minFollowerKmh` | 15 | km/h | FR-RLY-08, TD 9.3 |
| Relevance | `rel.headingTwoWayDeg` | 90 | ° | FR-RLY-09 (see OPEN_QUESTIONS: TD 9.3 uses 45°) |
| Relevance | `rel.placeMergeM` | 150 | m | FR-RLY-05, TD 8.4, TD 9.3, TD 10.2 |
| Relevance | `rel.maxDistM` | 3000 | m | FR-RLY-07, TD 9.3, PRD 13 |
| Relevance | `rel.leadS` Car | Amber 12, Red 25, Red+ 35 | s | FR-RLY-07, PRD 6.13 |
| Relevance | `rel.leadS` Heavy | Amber 15, Red 30, Red+ 40 | s | FR-RLY-07, PRD 6.13 |
| Relevance | `rel.minDistM` | Amber 120, Red 200, Red+ 400 | m | FR-RLY-07, FR-CON-04 (team 400 m) |
| Alerts | `alert.bucketsM` | 1000, 500, 300, 200, 100 | m | FR-ALR-03, TD 9.4 |
| Alerts | `alert.minVoiceGapS` | 5 | s | FR-ALR-03, TD 9.4 |
| Alerts | `alert.tailJumpM` | 100 | m | FR-QUE-03, TD 9.4 |
| Alerts | `alert.dismissBehindM` | 20 | m | FR-RLY-08, TD 9.4 |
| Alerts | `alert.beepMsAt500` | 1000 | ms | FR-ALR-04, TD 9.4 |
| Alerts | `alert.beepMsAt100` | 250 | ms | FR-ALR-04, TD 9.4 |
| Alerts | `alert.amberBeepFromM` | 200 | m | FR-ALR-04, PRD 7.2, TD 9.4 |
| Physics | `phys.reactionS` | Car 1.5, Heavy 2.0, Two-wheeler 1.5 | s | FR-SPD-02, FR-PRF-02, PRD 13 (Two-wheeler value used only by P1 FR-PRF-04) |
| Physics | `phys.brakeMs2` | Car 5.0, Heavy 3.5, Two-wheeler 4.0 | m/s² | FR-SPD-02, FR-PRF-02, PRD 13 |
| Fog Mode | `fog.onM` | 1000 | m | FR-SPD-04 |
| Fog Mode | `fog.offM` | 1500 | m | FR-SPD-04 |
| Fog Mode | `fog.offHoldMin` | 15 | min | FR-SPD-04 |
| Fog Mode | `advice.overKmh` | 10 | km/h | FR-SPD-05, TD 9.5 |
| Fog Mode | `advice.holdS` | 10 | s | FR-SPD-05, TD 9.5 |
| Fog Mode | `advice.repeatS` | 180 | s | FR-SPD-05, TD 9.5 |
| Fog Mode | `coach.getOutAfterS` | 30 | s | FR-SLF-02 |
| Visibility | `vis.refreshMin` | 15 | min | FR-SPD-01 |
| Visibility | `vis.refreshKm` | 10 | km | FR-SPD-01 |
| Visibility | `vis.defaultM` | 1000 | m | FR-SPD-01 |
| Visibility | `vis.cellDeg` | 0.1 | ° | FR-SPD-01, TD 4 S5 |
| Lifecycle | `ttl.amberS` | 90 | s | FR-TRU-03, TD 10.3 (HARD_BRAKE beacon expiry) |
| Lifecycle | `ttl.redS` | 600 | s | FR-TRU-03, FR-DET-05, TD 10.3 (STOPPED beacon expiry after last heartbeat) |
| Lifecycle | `ttl.crashS` | 1800 | s | FR-TRU-03, TD 10.3 |
| Lifecycle | `ttl.teamDefaultMin` | 120 | min | FR-CON-04, FR-TRU-03 |
| Lifecycle | `ttl.queueMemberS` | 60 | s | FR-QUE-01, FR-QUE-05, FR-TRU-03, TD 10.3 |
| Lifecycle | `clear.listedS` | 60 | s | FR-TRU-03, TD 5 (`cleared`) |
| Validation | `val.maxClockSkewS` | 60 | s | FR-TRU-01, TD 10.5 |
| Validation | `late.brakeMaxS` | 60 | s | FR-RES-04, TD 10.5 |
| Validation | `late.stopMaxS` | 600 | s | FR-RES-04, TD 10.5 |
| Validation | `rate.maxHazards` | 6 | count | FR-TRU-02, TD 10.5 |
| Validation | `rate.windowS` | 600 | s | FR-TRU-02, TD 10.5 |
| Incidents | `inc.pileupDevices` | 3 | count | FR-SOS-06, TD 10.6 |
| Incidents | `inc.pileupQueueM` | 300 | m | FR-SOS-06, TD 10.6 |
| Incidents | `sos.countdownS` | 15 | s | FR-SOS-02, FR-SOS-04 |
| Resilience | `cache.oldS` | 300 | s | FR-RES-03, TD 14.1 |
| Resilience | `cache.dropS` | 600 | s | FR-RES-02, FR-RES-03, TD 14.1 |
| Resilience | `outbox.max` | 200 | count | FR-RES-04, TD 7 |
| Resilience | `net.faultAfterS` | 10 | s | FR-RES-06 |
| Resilience | `net.repeatS` | 300 | s | FR-RES-06 |
| Resilience | `reconnect.backoffS` | 1, 2, 4, 8, 15 | s | FR-RES-05, TD 12.4 |
| Resilience | `resume.windowMin` | 5 | min | FR-WEB-05 |
| Resilience | `paused.afterS` | 10 | s | FR-WEB-03 |
| Test areas | `test.roadClass` | secondary | class | FR-SIM-10, TD 8.5 |
| Test areas | `test.brakeMinSpeedKmh` | 20 | km/h | FR-SIM-10, TD 8.5 |
| Test areas | `test.stopPriorSpeedKmh` | 15 | km/h | FR-SIM-10, FR-TRU-01, TD 8.5, TD 10.5 |
| Tiles | `tiles.cacheMax` | 200 | count | TD 7 |
| Tiles | `tiles.freshDays` | 7 | days | TD 7, NFR-06 |

## P1 keys (TD 22 rows marked P1; defined in config, used only by P1 features)

| Group | Key | Default | Unit | Used by |
| --- | --- | --- | --- | --- |
| Matching (P1) | `hmm.betaM` | 5 | m | FR-CTX-07, TD 9.1 |
| Matching (P1) | `hmm.switchRatio` | 3 | ratio | FR-CTX-07, TD 9.1 |
| Matching (P1) | `hmm.switchFixes` | 2 | fixes | FR-CTX-07, TD 9.1 |
| Matching (P1) | `hmm.lagFixes` | 5 | fixes | FR-CTX-07, TD 9.1 |
| Crash (P1) | `crash.g` | 4 | g | FR-DET-10, TD 8.6 |
| Crash (P1) | `crash.windowS` | 5 | s | FR-DET-10, TD 8.6 |
| Crash (P1) | `crash.priorSpeedKmh` | 25 | km/h | FR-DET-10, TD 8.6 |
| Crash (P1) | `crash.freeFallG` | 0.3 | g | FR-DET-10, TD 8.6 |
| Crash (P1) | `crash.freeFallS` | 0.2 | s | FR-DET-10, TD 8.6 |
| Trust (P1) | `pass.minSpeedKmh` | 30 | km/h | FR-DET-11, TD 8.7 |
| Trust (P1) | `clear.passes` | 2 | count | FR-TRU-06 |
| Trust (P1) | `clear.passWindowS` | 60 | s | FR-TRU-06 |
| Trust (P1) | `quarantine.refutes` | 3 | count | FR-TRU-06 |
| Trust (P1) | `quarantine.windowH` | 24 | h | FR-TRU-06 |
| Trust (P1) | `quarantine.durationH` | 24 | h | FR-TRU-06 |
| Resilience (P1) | `dr.maxS` | 30 | s | FR-RES-07 |

## Added from prose

Decided Q3: each value below goes into `config.ts` with a clear key, the prose value and a comment citing its section. The key names are chosen in S-02 and this section becomes a table of `key | value | unit | section`, which Shreyas copies into TD 22. Until then this is the candidate list. Acceptance-criterion time bounds (for example "within 2 s" in an AC) are test bounds, not thresholds, unless a component acts on them.

Not in the docs at all but needed (provisional, OPEN_QUESTIONS Q16): `reconnect.jitter` 0.2. The 45° value is from TD 9.3 and gets key `rel.headingUnknownRoadDeg` (provisional naming, Q10).

| Value | Where it appears | Used by |
| --- | --- | --- |
| 10 km/h input lock, Report crash button, Settings, profile change | FR-ONB-06, FR-ONB-07, FR-DET-07, FR-SET-01, FR-PRF-01, TD 8.6 | M (screens) |
| 2 s press-and-hold to end Drive Mode | FR-ONB-06 | M |
| 45° heading tolerance when the place's road is unknown | TD 9.3 pseudo-code | S (relevance) |
| 2 s minimum before a tail-jump re-announcement | TD 9.4 | S (alert scheduler) |
| 90 s window in which a STOPPED reuses its HARD_BRAKE's `hz` | TD 5 | M (detect) |
| 150 m merge for `ref` on beacon events | TD 5, TD 8.4 (equals `rel.placeMergeM`) | M, S |
| 1.5 km search for a queue event's cluster ahead | TD 10.2 | S (cluster) |
| 1 retained publish per second per tile | TD 4 S2, FR-QUE-02, TD 18.2 (an AWS IoT limit) | S (Hazard, Sweeper) |
| `warnedBy` cap 10,000 | TD 10.2 | S (cluster) |
| Sweeper loop: 4 checks, 15 s apart | TD 10.7 | S |
| Alert latency sample only if audio started within 1 s of receipt | TD 17.1 | S (Hazard metrics) |
| Clock offset: 5 calls, refresh every 10 min, nudge at 500 ms difference | TD 8.8 | S (messaging) |
| Credentials refresh 5 min before expiry | TD 12.4 | S (iot-client) |
| MQTT keep-alive 30 s | TD 12.4 | S (iot-client) |
| 8 filters per SUBSCRIBE (an AWS IoT limit) | TD 5, TD 12.4 | S |
| Beacon line within 2 s; Are you OK within 1 s | FR-SLF-01, FR-SOS-02 (acceptance criteria) | M |
| Calibration: down axis refreshed after 2 s still; reset after 20° for 2 s (the 2 s) | TD 8.2 | M |
| Crash detection `vEst < 5 km/h` (P1) | TD 8.6 | M (P1) |
| Red flash 1 Hz | FR-ALR-06 | M |
| Smoke test deadline 3 s | TD 15.3, BP 7 | S (tools/smoke) |
| Visibility cache: CloudFront 15 min, DynamoDB 30 min, refresh cells requested in the last hour, 50 cells per upstream call, 12 h horizon | TD 4 S5, TD 6 | S (visibility) |
| API throttles: visibility 100 rps (burst 200), console 20 rps per user | TD 6 | S, M |
| Log retention 14 days | TD 16.1, TD 17.2 | S |
| Alarm thresholds (2,000 ms p95 in 3 of 5 min; 1% errors; 5,000 ms iterator age; budgets US$10, US$25) | TD 17.3 | S |
| Kinesis consumer: batch 100, window 0, parallelisation 1, 2 retries | TD 4 S2 | S |
| Reconnect jitter spread (up to 60 s) | TD 18.2 | S |
| Safe-speed clip range 10 to 80 km/h in steps of 5 | PRD 7.3 | S (audio) |
