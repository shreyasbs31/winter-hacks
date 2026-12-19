# Shreyas's work: briefs S-01 to S-15

> Shreyas's tracker, kept by Shreyas's agent. Muhir's briefs (M-xx) are not tracked here; for an agent working for Muhir, this file only shows what Shreyas is doing and what Muhir is waiting on.

Order follows BP 6 (day-by-day tasks). Brief text, "done when" and watch-outs are from BP 4; feeding sections are the ones BP 4 names. (TD x.y) = Technical Design, (PRD x.y) = PRD, (BP x) = Build and Demo Plan.

## Status (update after every brief or decision)

| Brief | Status | Notes |
| --- | --- | --- |
| Phase 0 (context, AGENTS.md, rules) | Done, 18 Dec early morning IST | "Go" received with decisions (message 2) |
| Docs update (03:48) | Done | PRD, TD, BP replaced on disk by Shreyas; context files updated to match |
| S-01 | Done (18 Dec) | CI and `deploy-dev` green on `main`; bootstrap + `KohraCi` + `KOHRA_DEPLOY_ROLE_ARN`; OIDC trust uses GitHub `sub` with owner/repo ids (`repo:shreyasbs31@*/winter-hacks@*:*`). Deferred: S3 sync + invalidation in deploy (S-10), smoke in deploy (S-04/S-07). |
| Muhir access | Done (18 Dec) | User `muhir` + `KohraDeveloper` assigned; onboarding sent; `Ci` deployed with termination protection; local CDK deploy fixed (`app.ts` env). Confirm GitHub invite + `main` protection if not already. |
| S-02 | Merged on `main` (`4b6cf54`, 18 Dec) | Choices in OPEN_QUESTIONS Q45. Muhir's **M** items were in that `contracts:` PR |
| S-03 | Merged on `main` (`ce5441c`, PR #3, 18 Dec); `Kohra-dev-Identity` deployed; ids in `stages/dev.json`; CI and `deploy-dev` green | User pool, identity pool, roles, two IoT policies, simulator role on dev and demo, `tools/create-responder`. Choices in Q46. The browser connect check stays with S-05 |
| S-04 | Merged on `main` (`82ccf21`, PR #4, 18 Dec); `Kohra-dev-Messaging` deployed; live check passed (STOPPED and TEAM_ON on `hz` with `sts` and no `did`; both in the stream); CI and `deploy-dev` green | Stream `kohra-events-<stage>` (2 provisioned shards, 24 h, AWS-managed encryption) and the five stage-suffixed rules with one role each. Choices in Q47. No `tools/smoke` package (deploy role cannot publish); the live check is manual in the IoT console |
| S-05 | Merged on `main` (`05807c9`, PR #5, 18 Dec); live checks passed (Chrome, iPhone Safari over `pnpm tunnel`, Node); the 2-hour soak was not run | AWS mode behind the S-02 API; local mode unchanged when `brokerUrl` is set. Choices in Q48. Closes the browser connect check S-03 left open. No stack change |
| S-06 | Merged on `main` (`1407329`, PR #6, 19 Dec) | `levelOf`, the pure cluster fold (`applyEvent`, `settle`, `applyBatch`) and safe speed, with the PRD 6.4 vectors and TD 21 invariants 5, 6, 7, 8, 12, 13 as tests (fast-check). Invariant 4 (warning distance) is S-14. No stack change, nothing on the phone. Choices in Q49 |
| S-07 | Merged on `main` (`77d0af9`, PR #7, 19 Dec); `Kohra-dev-Hazard` deployed; laptop smoke passed (STOPPED on `tdbmz` within 3 s, then RESUMED) | Kinesis to DynamoDB to retained `state/{tile}` and `kohra-bus-<stage>`. Choices in Q50. `tools/smoke` skips inside GitHub Actions (deploy role cannot use IoT) |
| S-08 | Merged on `main` (`97b3986`, PR #8, 19 Dec); `Kohra-dev-Hazard` deployed; hard-brake check passed | One-minute schedule, four passes, `settle`, one retained tile, `ClusterEnded`. Choices in Q51 |
| S-09 | Not started. Next after S-11 merges | Do not start it on the S-11 branch |
| S-10 | Parked on `s-10-edge` at `b1cbfe0`. Not merged. Not deployed | CloudFront verification is pending. The account must be verified before it can add a distribution. Leave that branch alone |
| S-11 | On branch `s-11-observability` (19 Dec). Not merged. Not deployed | Dashboard `KOHRA-<stage>`, alarms, one inbox topic, dev-only budget. Choices in Q52 |
| S-12 to S-15 | Not started | |

## TODO

- [ ] **Manipal test-road box**: Shreyas sends the coordinates separately; they go to Muhir for `data/test-areas.json` (BP 3 Muhir step 7). Does not block S-01 or S-02.
- [ ] Shreyas to fix the doc lags in OPEN_QUESTIONS Q40, Q41, Q42 (TD 8.4, TD 8.6, PRD FR-RLY-05, TD 15.3, TD 21, BP 3 step 6).
- [ ] Shreyas to update TD 5 (topics and rules tables) and TD 16.2 for decided Q44 (stage segment in topics and rule names).
- [x] S-01: repo, CI, bootstrap, KohraCi, GitHub deploy (18 Dec).
- [x] **Muhir onboarding (AWS):** permission set, user, assignment, onboarding doc sent, `cdk deploy Ci` (18 Dec).
- [ ] **Muhir onboarding (GitHub):** collaborator accepted, branch protection on `main`; Muhir confirms AWS MFA + `get-caller-identity`.
- [x] "Added from prose" config list with key names: CONFIG_REFERENCE.md (Shreyas copies it into TD 22 when convenient).
- [ ] Shreyas: TD 5 errata from Q45 items 1 and 2 (`cleared` example id has I/O; example `pos` is tile `tsyz8`, not `ttnfv`).
- [x] Muhir: confirm the **M** items of Q45 in the `contracts:` PR review (merged with S-02, `4b6cf54`).

## Parallel work: Shreyas and Muhir (keep current; checked before every brief)

**Ownership (TD 3, BP 2).** Muhir: `core/estimate`, `core/detect`, `core/match`, `tiles-builder`, `data/*`, the `apps/drive` shell, screens, SOS, route replay, trace recorder and debug overlay, `services/incident`, `services/iot-attach`, `apps/console`, `tools/replay-report`. Shreyas: `core/contracts` (changes need both), `core/severity`, `core/cluster`, `core/relevance`, `core/physics`, `packages/iot-client`, the messaging, hazard cache, alert scheduler and audio modules of `apps/drive`, `services/hazard`, `services/sweeper`, `services/visibility`, `infra` (except Muhir's own stacks), `stages`, `audio`, `apps/simulator`, the other tools, `.github`.

**The agent never edits Muhir's paths**, never adds stubs there, and before each brief checks GitHub (`gh api repos/shreyasbs31/winter-hacks/branches`, open PRs) for his new work. Files both touch: root `package.json`, `pnpm-lock.yaml` (on a conflict re-run `pnpm install`, never hand-merge), `eslint.config.js`, `turbo.json`, `tsconfig.base.json`, `apps/drive/package.json`, and `infra/bin/kohra.ts` once his stacks join. Always branch from a fresh `main`, keep PRs small, merge quickly.

**State on 19 Dec.** GitHub `main` = `97b3986` (S-08 merged, PR #8). S-10 is parked on `s-10-edge` at `b1cbfe0`, not merged and not deployed, while CloudFront verification is pending. S-11 is on `s-11-observability`, not merged and not deployed. Muhir's `muhir/p0-*` branches are still not merged.

| What | Owner | Status | Blocks |
| --- | --- | --- | --- |
| S-02 contracts, `pnpm mock`, iot-client local mode, sample domain events | S | Merged `4b6cf54` | All of Muhir's messaging code |
| Review and approve the `contracts:` PR (Q45 **M** items) | M | Merged with S-02 | — |
| Manipal test-road box coordinates | S (sends) | Not sent | Muhir's `data/test-areas.json` |
| S-03 Identity (user pool, identity pool, `tools/create-responder`) | S writes, S deploys | Merged (`ce5441c`); deployed on dev; ids in `stages/dev.json` | Muhir's console sign-in, iot-attach, S-05 |
| S-04 Messaging (Kinesis, 5 IoT rules with Q44 names) | S writes, S deploys | Merged (`82ccf21`); deployed on dev; live check passed | S-05, real `hz` on dev |
| S-10 Edge (S3, CloudFront) | S writes, S deploys | Parked on `s-10-edge` at `b1cbfe0`, not merged, not deployed. CloudFront verification pending | Muhir's app and console on a real URL; tiles served |
| `stages/dev.json` values | S (pastes after deploys) | Identity ids and `iotEndpoint` filled; `webOrigin` and API domains null | S-05, Muhir leaving the mock |
| S-05 iot-client AWS mode | S | Merged (`05807c9`, PR #5); Chrome, iPhone Safari and Node checks passed; 2-hour soak not run | Muhir leaving the mock (was due Fri 2 PM) |
| S-06 `levelOf`, cluster, physics | S | Merged (`1407329`, PR #6) | Muhir's beacon screen should switch off `mockLevelOf` when he rebases |
| S-07 Hazard Service v1, bus `kohra-bus-{stage}` | S | Merged (`77d0af9`, PR #7); deployed on dev; laptop smoke passed | Real domain events for Muhir's Incident Service. Bus `kohra-bus-dev` exists, so Muhir can target it when he deploys his incident rules |
| Engine and adapter interfaces (M-05) | M | Unknown | S-13 phone messaging |
| Match result, look-ahead path, `vEst` (M-03, M-04) | M | Unknown | S-14 (mock: straight path, raw GPS speed) |
| Road tiles for a test area (M-01) | M | Unknown | S-10 "done when", S-14 route replay, S-15 |
| Console build (M-10) | M | Unknown | S-10 "done when" |

**What Muhir can do now without waiting for Shreyas:** tiles-builder and tiles for his areas (M-01, validate with `RoadTile`); `core/estimate`, `core/detect`, `core/match` (M-02 to M-04; events built with the `Event` schema and `config`); the app shell and screens against `pnpm mock` (M-05; `@kohra/iot-client` local mode, `HzPayload` and `TileState`); the Incident Service logic and unit tests using `HazardDomainEvent` and `pnpm --filter @kohra/sample-domain-events emit` (deploying its EventBridge rules needs `kohra-bus-{stage}` from S-07); console screens against the mock's `state/*` topics.

**What Muhir must wait for:** hosting (S-10). Console sign-in (S-03), the broker (S-04 + S-05) and `levelOf` (S-06) are on `main`. The real bus is on dev (`kohra-bus-dev`).

**What Shreyas waits for from Muhir:** M-05 interfaces before S-13; tiles and match output before S-14 route replay; tiles and the console build for S-10 "done when".

**Shreyas's independent order now:** S-08 is merged (PR #8, `97b3986`), deployed on dev, and the hard-brake check passed. S-10 stays parked on `s-10-edge` until CloudFront is verified. S-11 is this branch. After it merges, S-09 is next. Muhir's `muhir/p0-*` branches are still not merged.

## Decisions taken since kickoff (18 Dec, message 2)

- Decided Q1, Q2, Q3, Q4, Q6, Q7, Q8, Q9, Q13, Q17, Q18, Q26, Q27 (and Q33 by the TD 5 update); table with doc pointers in OPEN_QUESTIONS.md.
- Other questions: smallest choice consistent with the docs, marked provisional in OPEN_QUESTIONS.md; each brief report lists the provisional choices it used.
- Repo `shreyasbs31/winter-hacks`; KOHRA stays the product, package and stack name.
- **Git (message 3, from S-01 on):** Shreyas runs every git command himself (add, commit, branch, push, PR, merge). The agent never commits or pushes; at the end of each brief it gives the exact commands plus the diff summary. Read-only git (`status`, `diff`, `log`) is fine.
- Q44 decided (message 3): stage segment in every topic and IoT rule name.
- Q21 decided (18 Dec session): `KohraDeveloper` manual in Identity Center; PowerUser + boundary JSON in `docs/aws/kohra-developer-permission-boundary.json`; not in CDK.
- Account `546238497519`, region `ap-south-1`, profile `kohra`. OIDC trust (current): `sub` matches `repo:shreyasbs31@*/winter-hacks@*:*` + `aud` (see commits `d0978b5`, `9b3b2f0`). `deploy-dev` inlined in its workflow (reusable workflow dropped). `main` after S-02 is `4b6cf54` (was `f12cdaa` at the end of S-01).
- S-03 provisional choices are OPEN_QUESTIONS Q46. The browser "connects and publishes" check in BP 4 stays open until S-05.
- Node 22 only (not 20).
- Toolchain pins (agent, S-01): TypeScript 5.9 (typescript-eslint supports < 6.1); aedes 1.3 (aedes 2 needs Node 22.19+, local Node is 22.14); pnpm 12.18 (`packageManager`); esbuild build script allowed in `pnpm-workspace.yaml`.
- S-01 design choices (provisional, listed in the S-01 report): `@kohra/core` exports TypeScript source (no build step; Vite, esbuild, tsx and Vitest compile it); `StageConfig` schema lives in `core/contracts/stage.ts`; the CI stack is account-level (`KohraCi`, construct ID `Ci`, tag `stage=shared`) because an account holds one GitHub OIDC provider; per-stage stacks will be construct ID `<Name>` with stack name `Kohra-<stage>-<Name>`; deploys go through one reusable `deploy.yml`, skipped until `KOHRA_DEPLOY_ROLE_ARN` is set; `cdk synth` runs with AWS credentials hidden and `--no-lookups`; recommended CDK feature flags pinned in `cdk.json`; traceability fails on titles without a known requirement ID now and on untested P0 criteria once `--enforce-p0` is added at Gate 4; NFR-14 enforced by ESLint (no Node built-ins or browser globals in `packages/core`).

## What Muhir is waiting on from me, in order

1. ~~**His AWS access**~~ **Done (18 Dec):** user `muhir`, permission set `KohraDeveloper` (PowerUser + `KohraDeveloperBoundary`, inline for CDK bootstrap / IoT test client / Logs Insights). Doc: `docs/aws/MUHIR_ONBOARDING.md`. Portal: `https://d-9f675da539.awsapps.com/start`. Still confirm on his laptop: MFA, `aws configure sso`, `get-caller-identity`.
2. **The repo scaffold** (S-01): monorepo, `AGENTS.md`, `CLAUDE.md`, CI (BP 3 step 5, BP 6 Thursday).
3. ~~**The contracts and `pnpm mock`** (S-02)~~ **Merged** on `main` (`4b6cf54`).
4. **The Manipal test-road coordinates**: for `data/test-areas.json` (BP 3 Muhir step 7). Shreyas sends them separately (see TODO).
5. **`@kohra/iot-client`** working against `dev` from iPhone Safari by **Friday 2 PM**, so he can leave the mock (S-05; BP 6 Friday, BP 7 mocks table).

Later: `stages/dev.json` (Gate 0), `tools/sample-domain-events` (until Hazard Service v2, Saturday morning, BP 7), real domain events from S-07 v2 (Saturday), user pool and `tools/create-responder` (S-03), Edge hosting for his console build and tiles (S-10), the `levelOf` function for the beacon screen (S-06), clips for the coach lines (S-12).

## Gate 0 (Friday 11 AM IST) needs from me

S-01, S-02, S-03, S-04, S-10: contracts merged; `pnpm mock` serves valid messages; Identity, Messaging and Edge deployed on `dev`; `stages/dev.json` committed (BP 7 Gate 0, BP 3 step 8).

---

## Thursday night block (BP 6, "Thursday 17 Dec, 11 PM to 3 AM"), all for Gate 0

### S-01 Repo and CI — **Gate 0**

- **Delivers:** pnpm + Turborepo monorepo with the TD 3 layout, TypeScript strict, Vitest, ESLint, Prettier; `AGENTS.md` and `CLAUDE.md`; GitHub Actions `ci`, `deploy-dev` (on merge to main) and `deploy-demo` (manual) using GitHub OIDC; the CI CDK stack (OIDC provider and deploy role trusting only `repo:shreyasbs31/winter-hacks:ref:refs/heads/main`); `tools/traceability` (reports untested acceptance criteria; fails CI only for untested P0 criteria from Gate 4) (BP 4, BP 3 steps 5 and 6, TD 15.1 CI stack, TD 15.3).
- **Feed:** TD 3, TD 15.3; BP 10.
- **Done when:** a pull request runs lint, types, tests and synth (the 3-seed simulator smoke joins when S-15 exists); a merge deploys `dev` and runs `tools/smoke` (once S-04 exists) (BP 4, decided Q7).
- **Watch out:** `esbuild` as a dev dependency, or CDK falls back to Docker. Every commit after 8 AM 17 Dec (BP 1). No stored AWS keys (OIDC only); PR CI uses no AWS role.
- **Depends on:** nothing in code. AWS side (Shreyas runs): `cdk bootstrap`, deploy the CI stack, set the deploy role ARN as a GitHub variable.
- **Depended on by:** everyone and every brief; Muhir's clone and `pnpm install` (BP 3 Muhir step 3).

### S-02 Contracts and mock — **Gate 0**

- **Delivers:** `packages/core/contracts`: topic builders, zod schemas for every message (Event as a discriminated union on `type`, TD 5), domain-event details (TD 10.6), configuration defaults (TD 22 plus the "Added from prose" keys, decided Q3); `@kohra/iot-client` with its final API and a local mode (plain WebSocket to aedes, decided Q27); `pnpm mock` = aedes over WebSocket plus `tools/fake-hazards`, which publishes hazard and tile-state messages straight from the contracts; `tools/sample-domain-events` emitting exactly the TD 10.6 shapes (BP 4, BP 1 item 2).
- **Feed:** TD 5, TD 10.6, TD 12.4, TD 22.
- **Done when:** every example payload in TD 5 parses; topic builders match the topics table; `pnpm mock` serves valid hazard and tile-state messages.
- **Watch out:** events carry `hz`, `seq`, `home` and `ref`, never an event ID; nothing a follower receives carries a device ID. After Gate 0, changes only by a `contracts:` PR approved by both (BP 1 item 1). Config must be the single source for profile values (FR-PRF-02).
- **Depends on:** S-01.
- **Depended on by:** Muhir's app, detectors, console and Incident Service; S-03 to S-15.

### S-03 Identity and access — **Gate 0**

- **Delivers:** Cognito identity pool (unauthenticated drivers, authenticated responders), user pool with groups `responders` and `admins`, IAM roles (driver policy TD 16.2), console IoT policy, simulator role (dev, demo); Muhir's `KohraDeveloper` permission set; `tools/create-responder` (BP 4).
- **Feed:** TD 4 (S1), TD 15.1, TD 15.4, TD 16.
- **Done when:** a browser connects and publishes on its own topics; connecting as another client ID fails; `tools/create-responder` makes an account that signs in; Muhir deploys to `sbx-muhir`.
- **Watch out:** unauthenticated identities get rights from the IAM role only; the policy ties the client ID to the identity ID (`client/${cognito-identity.amazonaws.com:sub}`).
- **Depends on:** S-01 (CDK app), CDK bootstrap (Shreyas).
- **Depended on by:** S-05 (identity pool ID), `stages/dev.json`, M-09 and M-10 (user pool, JWT authorizer, iot-attach), Muhir's sandbox deploys.

### S-04 Messaging — **Gate 0**

- **Delivers:** Kinesis `kohra-events` (2 provisioned shards) and the 5 IoT rules `kohra_evt_fast`, `kohra_evt_stream`, `kohra_evt_state`, `kohra_ack`, `kohra_revt` with their roles (BP 4, TD 15.1 Messaging).
- **Feed:** TD 4 (S1), TD 5.
- **Done when:** `tools/smoke`: a synthetic STOPPED appears on the hz topic within 3 s and reaches the stream (the state topic follows with S-07); a TEAM_ON appears on its tile's hz topic with no device ID (BP 4, decided Q7).
- **Watch out:** Basic Ingest needs `$aws/rules/<rule>` topic ARNs; rule SQL version 2016-03-23; partition key `${home}`; device ID only from `clientid()`; `kohra_revt` adds only `sts` (decided Q4); a retained publish needs `iot:RetainPublish`. Stage separation (Q44) must be settled before a second stage gets Messaging.
- **Depends on:** S-01, S-02 (topic names).
- **Depended on by:** S-05 tests, S-07 (stream), S-13, S-15 live mode, F10, Gate 1.

### S-10 Edge and hosting — **Gate 0**

- **Delivers:** private S3 buckets (`kohra-tiles-{stage}`, `kohra-web-{stage}`) behind origin access control; one CloudFront distribution with behaviours `/`, `/console/*`, `/tiles/*`; `/api/v1/visibility*` and `/api/v1/time` (Visibility API) added only when `visibilityApiDomain` is set in `stages/<stage>.json`, `/api/v1/*` (Incident API) only when `incidentApiDomain` is set; no lookups, no cross-stack references; SPA fallback CloudFront function on app behaviours only; cache headers (BP 4, TD 15.1 Edge, TD 12.6, decided Q6).
- **Feed:** TD 6, TD 12.6, TD 15.1.
- **Done when:** the driver app, the console and a tile load from one CloudFront domain; the API behaviours are added when S-09 and M-09 set their domains in the stage file (BP 4).
- **Watch out:** missing tiles must stay 404; `index.html` and the service worker no-cache; hashed assets cached one year; PriceClass_200 (kickoff rule); default `*.cloudfront.net` domain, TLSv1.2_2021 is a launch item (decided Q18).
- **Depends on:** S-01; for full "done when": Muhir's console build and a tile.
- **Depended on by:** M-05 (Vite proxy to dev CloudFront, FR-WEB-01), M-10 hosting, M-01 tile serving, S-09, stage `web origin`.

## Friday 18 Dec (BP 6)

### S-05 iot-client — due **Fri 2 PM**

- **Delivers:** the AWS mode of `packages/iot-client` behind the API S-02 shipped (decided Q27), for browser and Node: Cognito GetId (kept in IndexedDB) and GetCredentialsForIdentity, refreshed 5 minutes before expiry; SigV4 presigned `wss://<ATS>/mqtt` (service `iotdevicegateway`, token appended after signing); mqtt.js v5 (protocol 4, client ID = identity ID, keep-alive 30 s, clean session false, QoS 1); `transformWsUrl` re-signs; API `connect(stage)`, `subscribe`, `unsubscribe`, `publish` (resolves on PUBACK), `onMessage`, `onStatus`; subscriptions batched 8 per SUBSCRIBE; reconnect backoff 1, 2, 4, 8, 15 s with jitter (BP 4, TD 12.4).
- **Feed:** TD 12.4.
- **Done when:** connects from iPhone Safari, desktop Chrome and Node; still connected after a 2-hour soak with forced reconnects.
- **Watch out:** token appended after signing; service `iotdevicegateway`; re-sign in `transformWsUrl`. Fallback at Fri 4 PM: Amplify PubSub in the browser after the BP 9 checklist (BP 9).
- **Depends on:** S-02, S-03 and S-04 deployed on dev (stage values from Shreyas).
- **Depended on by:** Muhir's app leaving the mock (2 PM), M-10 console, S-13, S-15.

### S-06 Severity, clusters, physics

- **Delivers:** `core/severity` (`levelOf` for beacon and cluster), `core/cluster` (merging, head and tail, slow-traffic stage, lifecycle, expiry), `core/physics` (stopping distance, safe speed) (BP 4).
- **Feed:** TD 9.5, TD 10.2 to 10.4, TD 21; PRD 6.4, 6.5, 6.11.
- **Done when:** the severity test vectors from the PRD 6.4 table pass; the TD 21 property invariants for clusters, tails and expiry pass (6, 7, 8, 12, 13; physics 4 and 5).
- **Watch out:** one function for phone and cloud; a gradual stop is upgraded to Red only with 2 or more distinct devices.
- **Depends on:** S-02.
- **Depended on by:** S-07, S-08, S-14, S-15 batch mode, Muhir's beacon screen (BP 2 interfaces), Gate 1 (severity vectors in CI).

### S-07 Hazard Service (v1 Friday, v2 Saturday for Gate 2)

- **Delivers:** Kinesis consumer per home tile: validation, rate limit, events applied with `core/cluster`, idempotent upserts, warned counts, retained tile state (with `hzs` and `cleared`), domain events, `AlertLatencyMs` from acknowledgements; tables `kohra-hazards`, `kohra-devices`; SQS DLQ; bus `kohra-bus` (BP 4, TD 15.1 Hazard). v1 (Fri): decode, apply events per home tile, idempotent upserts, retained tile state; `tools/smoke`. v2 (Sat 11 AM): validation, rate limit, queue tails, levels from `levelOf`, slow-traffic stage, lifecycle, warned counts, domain events, latency metric (BP 6).
- **Feed:** TD 4 (S2), TD 7, TD 10.1 to 10.6, TD 17.1.
- **Done when:** replaying a batch twice changes nothing; in the simulator the tail moves back within 3 s; state path p95 at most 2 s.
- **Watch out:** retained publish at most once per second per tile; conditional writes (`ver`); latency from fast-path acknowledgements only. Fallback at Gate 2: the stream rule invokes the Lambda directly with reserved concurrency 1 (BP 9).
- **Depends on:** S-02, S-04, S-06.
- **Depended on by:** Gate 2, S-08, S-11, M-09 (domain events), FR-SLF-03 (warned count), console live state.

### S-12 Audio

- **Delivers:** Polly clips (neural Kajal, hi-IN and en-IN) generated once by `audio/` script and committed to `apps/drive/public/audio`; the audio engine (one AudioContext, one gain node, priority queue, HTML audio fallback, speech fallback) (BP 4, TD 12.5, TD 15.4, PRD 7.3).
- **Feed:** PRD 7.3; TD 12.5.
- **Done when:** 45 P0 clips per language (90 in all), named by clip ID; plays with the silent switch on; no two lines overlap; a missing clip falls back to speech.
- **Watch out:** `navigator.audioSession.type = 'playback'`; HTML audio fallback. Polly runs only at build time (Shreyas runs the script with AWS credentials). Until then: placeholder beeps with the real file names (BP 7).
- **Depends on:** S-01; Polly run by Shreyas.
- **Depended on by:** S-14, Muhir's coach lines and Start line (M-06, M-05).

### S-13 Phone messaging

- **Delivers:** `@kohra/iot-client` wiring in `apps/drive`, outbox (IndexedDB, 200), subscriptions to the 9 tiles (behind one function, TD 18.4), hazard cache, offline alerts, network fault lines (BP 4). Friday: outbox, subscriptions, hazard cache; Saturday: offline alerts and spoken network faults (BP 6).
- **Feed:** TD 12.4, TD 14.1; PRD 6.12.
- **Done when:** F8 passes.
- **Watch out:** outbox in IndexedDB; only while disconnected, held hazards older than 5 minutes (from the later of last update and the drop) play as Amber "earlier report", older than 10 minutes are dropped; while connected they last until cleared or expired (TD 14.1, decided Q13).
- **Depends on:** S-05, S-02; Muhir's engine and adapter interfaces (M-05).
- **Depended on by:** S-14, F8, Gate 1.

### S-14 Relevance and alerts

- **Delivers:** `core/relevance` (path test, distance window, approaching only, low-speed roads), place merging, alert scheduler, acknowledgements, safe speed, Fog Mode and advice (BP 4). Friday first pass: relevance on the look-ahead path, place merging, alert scheduler (Gate 1); Saturday: safe speed, Fog Mode, advice (BP 6).
- **Feed:** TD 9.3 to 9.5; PRD 6.4, 6.6, 6.7.
- **Done when:** route replay at 80 km/h: the Red alert starts at 556 m; the opposite carriageway and a stacked road stay silent; a fast-path hazard and its cluster give one alert.
- **Watch out:** Fog Mode changes advice only, never which hazards alert; no spoken distances while GPS is degraded. Property invariants 1 to 4 and 9.
- **Depends on:** S-06, S-12, S-13; Muhir's match result and look-ahead path (mock: a straight path on a hand-made tile) and `vEst` (mock: raw GPS speed) (BP 2 interfaces); S-09 for forecast visibility (mock: static `visibility.json`).
- **Depended on by:** Gate 1, S-15 (virtual devices run relevance), F1 to F11.

### S-15 Simulator (skeleton Friday)

- **Delivers:** IDM traffic, virtual devices, live and batch modes, scenarios `replay-nuh`, `city-red-lights`, `two-way-road` (BP 4, TD 13.2). Friday: skeleton, one virtual device connects, publishes, subscribes. Saturday: traffic model and Replay Nuh batch; evening: live mode from the console, 20-seed batch results (BP 6).
- **Feed:** TD 13.2; PRD 6.16.
- **Done when:** the batch table for 5 adoption levels by 20 seeds; a live run visible on the console.
- **Watch out:** virtual devices use `@kohra/core` and `@kohra/iot-client`, never their own copies; every simulated event `flags.sim`; results labelled "simulation estimate". Fallback Sun 10 AM: record a good live run, show batch results (BP 9).
- **Depends on:** S-02, S-05, S-06, S-14; Muhir's `core/detect`, `core/match` and tiles (M-01, M-03, M-04).
- **Depended on by:** CI smoke (3 seeds), Gate 2 (simulated vehicles queue), M-10 Simulator page, FR-SIM-*, the demo video.

## Saturday 19 Dec (BP 6)

### S-08 Sweeper

- **Delivers:** scheduled expiry and republish of affected tiles; 1-minute EventBridge Scheduler rate, 4 loops 15 s apart, `byExpiry` query for the current and previous minute, ClusterEnded (BP 4, TD 10.7).
- **Feed:** TD 10.7.
- **Done when:** a hard-brake cluster expires within 90 s plus 15 s; a stopped cluster with no heartbeat within 10 minutes plus 15 s.
- **Watch out:** schedules run at most once a minute, so loop every 15 s inside; respect 1 retained publish per second per tile, retry once after 1 s.
- **Depends on:** S-06, S-07.
- **Depended on by:** FR-TRU-03, console accuracy.

### S-11 Observability

- **Delivers:** dashboard `KOHRA-{stage}`, alarms (latency per level, Hazard errors, iterator age, DLQ, rule throttling), alarm email topic, AWS Budgets at the configured amounts on dev only (BP 4, TD 17.3). The API 5xx alarm and the incidents widget wait (Q52). On branch `s-11-observability`. Not merged. Not deployed.
- **Feed:** TD 17.
- **Done when:** p50 and p95 latency visible during a simulator run; a test alarm emails. The latency lines stay empty until a real fast-path acknowledgement. An empty graph is not a passed latency check.
- **Watch out:** latency is the ack's play time minus the event time, both on corrected clocks (TD 8.8). Do not add Powertools, and do not publish a fake sample to move the graph.
- **Depends on:** S-07 metrics.
- **Depended on by:** FR-CON-05 (console numbers must match), NFR-12, NFR-13.

### S-09 Visibility

- **Delivers:** batched Open-Meteo refresh (up to 50 cells per request, cells requested in the last hour, every 15 minutes), DynamoDB cache (30 minutes), `GET /api/v1/visibility` and `GET /api/v1/time` behind a public HTTP API (BP 4, TD 4 S5, TD 6).
- **Feed:** TD 4 (S5), TD 6.
- **Done when:** visibility answers from cache; one upstream call per refresh batch; the time API returns server time; both load through CloudFront once `visibilityApiDomain` is set (BP 4, decided Q6). Then Shreyas sets `visibilityApiDomain` in the stage file and redeploys Edge.
- **Watch out:** Open-Meteo is free for non-commercial use only (NFR-15). Throttle 100 rps, burst 200 (TD 6).
- **Depends on:** S-10 (CloudFront behaviour), S-02.
- **Depended on by:** S-14 Fog Mode and safe speed (forecast), clock offset (TD 8.8) used by every phone event.

## Also mine (BP 2 Tools row; no separate brief)

- `tools/fake-hazards` with `pnpm mock` (S-02).
- `tools/smoke` (S-04, S-07): publish a synthetic STOPPED, expect it on `hz` and the stream within 3 s (S-04), then on `state` too (S-07).
- `@kohra/sweeper` live check (S-08): a simulated HARD_BRAKE, then that id in `cleared`. The 10-minute stop is a unit test. CI does not run this check.
- `tools/traceability` (S-01).
- `tools/sample-domain-events` (until S-07 v2): puts CrashReported, PileupForming and other sample events on `kohra-bus` for Muhir's Incident Service.
- `tools/create-responder` (S-03).
- `stages/*.json` (public values only).
- Setup runbook items (BP 3 Shreyas): budget, Identity Center, laptop, bootstrap, quotas check, repo, CI, first deploy.
- Saturday evening: responder accounts, deploy `demo` from main, smoke. Sunday: `demo` redeployed, smoke green (Gate 5).
- Shared: field tests, README, writeup (BP 2).
