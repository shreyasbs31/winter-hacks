/**
 * Threshold defaults (TD 22). The phone, the services and the simulator import this object only;
 * a value changes only here, with `tools/replay-report` evidence in the pull request.
 *
 * Keys without a comment are TD 22 rows. "prose" keys come from the doc text (decided Q3) and are
 * listed in docs/context/CONFIG_REFERENCE.md "Added from prose" until TD 22 includes them.
 * Units are in the key name or the TD 22 row; km/h keys are converted at the point of use.
 * Per-profile and per-level values are keyed by the contract enums (`CAR`, `HEAVY`; `AMBER`,
 * `RED`, `RED_PLUS`) so code indexes them with `event.prof` and `lvl` directly.
 */
export const config = {
  gps: {
    intervalMs: 1000,
    degradedAccuracyM: 50,
    degradedGapS: 3,
    lostAfterS: 10,
    /** prose FR-RES-01: speak gps_lost / gps_back only after this long of continuous degradation */
    announceAfterS: 30,
    /** prose TD 8.1: watchPosition timeout */
    timeoutMs: 10_000,
  },
  motion: {
    hz: 50,
  },
  still: {
    windowS: 1,
    accStdMs2: 0.25,
    gyroDegS: 3,
    maxGpsSpeedMs: 2,
  },
  kf: {
    accelSigma: 0.5,
    accelSigmaNoMount: 2.0,
    gpsSpeedSigma: 0.5,
    derivedSpeedSigma: 1.5,
    gateNis: 9,
    zuptSigma: 0.05,
  },
  mount: {
    checkS: 5,
  },
  cal: {
    minR2: 0.6,
    minSamples: 10,
    minAbsAccel: 0.5,
    resetDeg: 20,
    /** prose TD 8.2: the down axis is refreshed after this long still */
    stillRefreshS: 2,
    /** prose TD 8.2: calibration resets after `resetDeg` held this long */
    resetHoldS: 2,
  },
  ui: {
    /** prose FR-ONB-06: press-and-hold to end Drive Mode */
    driveEndHoldS: 2,
    /** prose FR-ONB-06, FR-ONB-07, FR-DET-07, FR-SET-01, FR-PRF-01, TD 8.6: input lock above this speed */
    inputLockKmh: 10,
    /** prose FR-ALR-06 */
    redFlashHz: 1,
  },
  brake: {
    decel: 3.5,
    holdS: 0.5,
    minSpeedKmh: 30,
    speedDropKmh: 12,
    windowS: 3,
    cooldownS: 20,
    noMountMinKmh: 40,
    noMountDropKmh: 20,
  },
  stop: {
    enterKmh: 8,
    stillKmh: 3,
    stillHoldS: 1,
    exitKmh: 10,
    exitHoldS: 3,
    priorSpeedKmh: 25,
    priorWindowS: 60,
    peakWindowS: 10,
    dwellEmergencyS: 0,
    dwellMotorwayS: 3,
    dwellPrimaryS: 6,
    dwellTertiaryS: 10,
    emergencyDecel: 4.5,
    gradualDecel: 2,
  },
  queue: {
    speedKmh: 15,
    aheadM: 300,
    alertWindowS: 60,
    alertDistFactor: 1.5,
    posMoveM: 25,
    posMaxS: 30,
    exitKmh: 30,
    exitHoldS: 15,
  },
  beacon: {
    heartbeatS: 20,
  },
  resume: {
    speedKmh: 20,
    holdS: 15,
    /** FR-WEB-05: one-tap Resume offered for this long after a reload */
    windowMin: 5,
  },
  ctx: {
    signalAheadM: 80,
    signalBehindM: 15,
    junctionM: 40,
    roundaboutM: 40,
    tollAheadM: 400,
    crossingAheadM: 200,
    busStopM: 30,
    fuelParkingM: 50,
    offRoadM: 30,
  },
  match: {
    /** Search radius is max(radiusM, radiusAccFactor × accuracy) (TD 9.1) */
    radiusM: 25,
    /** prose TD 22 "or 2 × accuracy", TD 9.1 */
    radiusAccFactor: 2,
    maxCandidates: 8,
    headingSigmaDeg: 30,
    /** prose TD 9.1: σ = max(accuracy, minSigmaM) in the distance term */
    minSigmaM: 5,
    /** prose TD 9.1: the heading term applies above this speed */
    headingMinSpeedMs: 2,
    costHop: 2.0,
    costUnlinked: 8.0,
    switchMargin: 1.0,
    switchFixes: 2,
  },
  /** P1 (FR-CTX-07) */
  hmm: {
    betaM: 5,
    switchRatio: 3,
    switchFixes: 2,
    lagFixes: 5,
  },
  path: {
    lengthM: 3000,
    recomputeBelowM: 1500,
    maxTurnDeg: 60,
  },
  rel: {
    lateralM: 30,
    minFollowerKmh: 15,
    /** Same-direction test against a beacon's heading on an undivided road (FR-RLY-09, Q10) */
    headingTwoWayDeg: 90,
    /** prose TD 9.3: heading tolerance when the follower's road is unknown (provisional Q10) */
    headingUnknownRoadDeg: 45,
    placeMergeM: 150,
    maxDistM: 3000,
    leadS: {
      CAR: { AMBER: 12, RED: 25, RED_PLUS: 35 },
      HEAVY: { AMBER: 15, RED: 30, RED_PLUS: 40 },
    },
    minDistM: { AMBER: 120, RED: 200, RED_PLUS: 400 },
  },
  alert: {
    bucketsM: [1000, 500, 300, 200, 100],
    minVoiceGapS: 5,
    tailJumpM: 100,
    /** prose TD 9.4: minimum wait before a tail-jump re-announcement (with minVoiceGapS, Q11) */
    tailJumpMinGapS: 2,
    dismissBehindM: 20,
    beepMsAt500: 1000,
    beepMsAt100: 250,
    amberBeepFromM: 200,
  },
  phys: {
    /** TWO_WHEELER is used only by P1 FR-PRF-04 */
    reactionS: { CAR: 1.5, HEAVY: 2.0, TWO_WHEELER: 1.5 },
    brakeMs2: { CAR: 5.0, HEAVY: 3.5, TWO_WHEELER: 4.0 },
  },
  fog: {
    onM: 1000,
    offM: 1500,
    offHoldMin: 15,
  },
  advice: {
    overKmh: 10,
    holdS: 10,
    repeatS: 180,
    /** prose TD 9.5, PRD 7.3: safe speed is rounded down to this step; clips exist for each step */
    stepKmh: 5,
    /** prose PRD 7.3: spoken safe-speed clip range (Q15) */
    clipMinKmh: 10,
    clipMaxKmh: 80,
  },
  coach: {
    getOutAfterS: 30,
  },
  audio: {
    /** prose TD 12.3: silent buffer played in the Start handler to unlock audio */
    unlockSilenceMs: 50,
  },
  vis: {
    refreshMin: 15,
    refreshKm: 10,
    defaultM: 1000,
    cellDeg: 0.1,
    /** prose TD 4 S5, TD 6 */
    cacheCfMin: 15,
    cacheDdbMin: 30,
    /** prose TD 4 S5: cells requested within this window are refreshed */
    refreshRequestedWithinMin: 60,
    refreshBatchCells: 50,
    outlookHours: 12,
    /** prose TD 6: stage throttling of the visibility route */
    throttleRps: 100,
    throttleBurst: 200,
    /** prose FR-SPD-07 / Q31: IMD bands in metres; CLEAR is over fog.onM */
    shallowM: 500,
    moderateM: 200,
    denseM: 50,
  },
  sim: {
    /** prose TD 13.2 */
    carDesiredMs: 25,
    heavyDesiredMs: 20,
    headwayS: 1.2,
    accelMs2: 1.5,
    comfortBrakeMs2: 3,
    minGapM: 2,
    carMaxBrakeMs2: 6,
    heavyMaxBrakeMs2: 4.5,
    kohraBrakeMs2: 3,
    triggerS: 10,
    triggerBrakeMs2: 7,
    vehicles: 30,
    heavyShare: 0.3,
    startSpeedMinKmh: 70,
    startSpeedMaxKmh: 90,
    headwayMinS: 1.0,
    headwayMaxS: 1.5,
    gpsNoiseM: 3,
    frameHz: 2,
    replayVisM: 15,
    adoptionLevels: [0, 10, 30, 60, 100],
    batchSeeds: 20,
    latencyP50Ms: 800,
    latencyP95Ms: 1800,
  },
  ttl: {
    amberS: 90,
    redS: 600,
    crashS: 1800,
    teamDefaultMin: 120,
    queueMemberS: 60,
  },
  clear: {
    listedS: 60,
    /** P1 (FR-TRU-06) */
    passes: 2,
    /** P1 (FR-TRU-06) */
    passWindowS: 60,
  },
  val: {
    maxClockSkewS: 60,
  },
  late: {
    brakeMaxS: 60,
    stopMaxS: 600,
    /** provisional Q22: SOS_OK, SOS_HELP, TEAM_ON, TEAM_OFF */
    routineMaxS: 600,
    /** provisional Q22 */
    ackMaxS: 60,
  },
  rate: {
    maxHazards: 6,
    windowS: 600,
  },
  inc: {
    pileupDevices: 3,
    pileupQueueM: 300,
  },
  sos: {
    countdownS: 15,
  },
  cache: {
    oldS: 300,
    dropS: 600,
  },
  outbox: {
    max: 200,
  },
  net: {
    faultAfterS: 10,
    repeatS: 300,
  },
  reconnect: {
    backoffS: [1, 2, 4, 8, 15],
    /** provisional Q16: each backoff step varies by ± this share */
    jitter: 0.2,
    /** prose TD 12.4 */
    keepAliveS: 30,
    /** prose TD 12.4 */
    credRefreshBeforeExpiryMin: 5,
    /** prose TD 18.2: launch setting, not used in P0 (Q16) */
    jitterSpreadMaxS: 60,
  },
  paused: {
    afterS: 10,
  },
  clock: {
    /** prose TD 8.8 */
    offsetCalls: 5,
    offsetRefreshMin: 10,
    offsetNudgeMs: 500,
  },
  mqtt: {
    /** prose TD 5, TD 12.4: an AWS IoT limit */
    maxFiltersPerSubscribe: 8,
  },
  hazard: {
    /** prose TD 5: a STOPPED within this long of its HARD_BRAKE reuses the hz */
    hzReuseS: 90,
    /** prose TD 10.2: search ahead for a queue event's cluster */
    queueClusterSearchM: 1500,
    /** prose TD 4 S2, TD 18.2: retained publishes per second per tile (an AWS IoT limit) */
    retainedPerTilePerS: 1,
    /** prose TD 10.2 */
    warnedByCap: 10_000,
    /** provisional Q35 */
    warnedByHashHexLen: 24,
    /** prose TD 10.7 */
    sweeperLoops: 4,
    sweeperLoopGapS: 15,
    /** prose TD 17.1: latency is sampled only when audio started within this of receipt */
    latencySampleMaxReceiptMs: 1000,
  },
  smoke: {
    /** prose TD 15.3, BP 7 */
    deadlineS: 3,
  },
  ops: {
    /** prose TD 16.1, TD 17.2, Q17 */
    logRetentionDays: 14,
    /** prose TD 4 S2, Q17 */
    dlqRetentionDays: 1,
  },
  kinesis: {
    /** prose TD 4 S2 */
    batchSize: 100,
    batchWindowS: 0,
    parallelisation: 1,
    retries: 2,
  },
  alarm: {
    /** prose TD 17.3 */
    latencyP95Ms: 2000,
    latencyBreachesIn5: 3,
    errorPct: 1,
    iteratorAgeMs: 5000,
    budgetUsd: [10, 25],
  },
  console: {
    /** prose TD 6: per-user is not available on HTTP APIs; route throttling instead (Q30) */
    routeThrottleRps: 20,
  },
  test: {
    roadClass: 'secondary',
    brakeMinSpeedKmh: 20,
    stopPriorSpeedKmh: 15,
  },
  tiles: {
    cacheMax: 200,
    freshDays: 7,
  },
  map: {
    brakeZoneMinM: 50,
  },
  /** P1 (FR-DET-10) */
  crash: {
    g: 4,
    windowS: 5,
    priorSpeedKmh: 25,
    freeFallG: 0.3,
    freeFallS: 0.2,
    /** prose TD 8.6: speed after the impact below this */
    stillKmh: 5,
  },
  /** P1 (FR-DET-11) */
  pass: {
    minSpeedKmh: 30,
  },
  /** P1 (FR-TRU-06) */
  quarantine: {
    refutes: 3,
    windowH: 24,
    durationH: 24,
  },
  /** P1 (FR-RES-07) */
  dr: {
    maxS: 30,
  },
} as const;

export type KohraConfig = typeof config;
