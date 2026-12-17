# KOHRA: rules for AI coding agents

KOHRA warns drivers about stopped, braking and crashed vehicles ahead, built for fog.
Phones detect and warn; AWS relays and remembers. The docs (PRD, Technical Design,
Build and Demo Plan) are the source of truth: if code and docs disagree, stop and ask.
Build P0 only until Gate 4; then P1 in the PRD section 10 order; never build P2.

## Layout
packages/core/contracts  topics, zod schemas, config defaults (TD 22); changes need both owners
packages/core/estimate   stillness test, mount calibration, speed filter (TD 8.2)
packages/core/detect     stop state machine, hard brake, queue, heartbeat, resume, crash report (TD 8.3 to 8.6)
packages/core/match      greedy matcher (HMM in P1), look-ahead path, stop context (TD 8.5, 9.1, 9.2)
packages/core/relevance  path test, distance window, alert scheduler rules (TD 9.3, 9.4)
packages/core/severity   levelOf, the one severity function (TD 10.3)
packages/core/cluster    merging, head and tail, lifecycle, expiry (TD 10.2 to 10.4)
packages/core/physics    stopping distance, safe speed (TD 9.5)
packages/iot-client      the only code that talks to Cognito and AWS IoT
packages/tiles-builder   OpenStreetMap to road tiles
apps/drive               driver web app (React, Vite, PWA); browser APIs only behind adapters
apps/console  apps/simulator  services/*  infra (CDK)  tools  data  audio  stages

## Rules
- TypeScript strict, no any. Parse every incoming message with its zod schema.
- Topics, schemas and every threshold come from contracts and config; never hard-code them.
  A threshold changes only in config, with tools/replay-report evidence in the pull request.
- Levels come only from core/severity (levelOf), on the phone and in the cloud.
  No confidence scores, probabilities or trust weights.
- Detectors never read raw sensors or raw GPS speed; they read core/estimate.
- No per-event IDs. Events carry hz, seq, home and ref; every cloud write is an idempotent upsert.
- Units: metres, seconds and m/s inside; km/h only when shown to people.
- Test names start with the requirement ID they prove,
  for example 'FR-RLY-06 opposite carriageway stays silent'.
- Nothing a follower receives carries a device ID; only the stream rule adds it, from clientid().
- No machine-learned models in P0 or P1.
- flags.sim and flags.test exist only on the dev and demo stages.
- Region ap-south-1. No secrets in the repo; stages/*.json holds public IDs only.
- Browser code reaches sensors, audio, storage and network only through adapters (TD 12.1).
- In the Start handler, call permission APIs before any await (TD 12.3).
- No new dependency without one line in the pull request saying why.
- Core functions stay small and pure; side effects live in the engine and adapters.

## Commands
pnpm install, pnpm test, pnpm lint, pnpm typecheck
pnpm mock   (local aedes broker plus tools/fake-hazards, for work before dev is up)
pnpm --filter drive dev, then pnpm tunnel for an HTTPS address on the iPhone
pnpm --filter tiles-builder build --areas manipal,nuh,yamuna,muhir-home
pnpm --filter simulator batch --scenario replay-nuh --seeds 3
pnpm replay-report --traces tools/traces   (every event a recorded drive would have sent)
cdk deploy <Stack> -c stage=sbx-<your name>   (each owner deploys only his own stacks)

## Done means
Code, tests named by requirement ID, CI green, merged so CI deploys dev,
and the acceptance criterion checked on a phone or in the console.
