# Develop KOHRA

How to run KOHRA on your own machine, test it, and deploy a stage. Nothing here needs an AWS account until [Deploy a stage](#deploy-a-stage).

## Prerequisites

- Node 22, version 22.12 or later (`nvm use` reads `.nvmrc`)
- pnpm through Corepack: `corepack enable`
- Optional: `cloudflared`, to open the local Drive app on a real phone over HTTPS
- Optional: Chromium, for the browser checks below
- For deploys only: AWS credentials for `ap-south-1` and the AWS CDK (installed with the workspace)

## Install and check

```sh
pnpm install
pnpm lint && pnpm typecheck && pnpm test
pnpm traceability
pnpm synth
```

| Command             | What it does                                                                         |
| ------------------- | ------------------------------------------------------------------------------------ |
| `pnpm lint`         | ESLint, then Prettier in check mode                                                  |
| `pnpm typecheck`    | TypeScript strict, every package                                                     |
| `pnpm test`         | Vitest in every package. Test names start with the requirement they prove           |
| `pnpm traceability` | Reads the requirement tables in [PRD.md](PRD.md) and lists acceptance criteria with and without a test |
| `pnpm synth`        | Synthesises every CDK stack for the `dev` stage                                      |
| `pnpm build`        | Builds every package and both web apps                                               |

## Local mock (no AWS)

```sh
pnpm mock
pnpm mock --lat 13.3525 --lon 74.7928
pnpm mock --every 5 --quiet
pnpm mock --no-fake
```

`pnpm mock` starts a local MQTT broker (aedes) that behaves like the cloud. It republishes `evt` to `hz` with a server timestamp and never a device ID, applies the same `core/cluster` fold as the Hazard Service, and retains tile state. Two Drive tabs and the simulator can run against it without AWS.

Fake hazards cycle on the Wakad flyover tile `tek3y` in Pune: HARD_BRAKE, STOPPED, CRASH, RESUMED. `--lat` and `--lon` move them, `--every` sets the step in seconds, and `--no-fake` turns them off.

## Drive, console, simulator

```sh
pnpm --filter drive dev                 # http://localhost:5173
pnpm --filter @kohra/console dev        # http://localhost:5174/console/
pnpm tunnel                             # HTTPS address for the local Drive app, for a real phone
pnpm --filter simulator batch --scenario replay-nuh --seeds 3
pnpm mock --no-fake
pnpm --filter simulator live --scenario replay-nuh --stage local --adoption 30
pnpm replay-report --traces tools/traces
```

Drive defaults to the local stage. Build against the live AWS stage with `VITE_KOHRA_STAGE=dev`. In the console, choose **Continue on local broker** to skip sign-in on the local stage.

Simulator results are labelled **simulation estimate**. Scenarios live in `apps/simulator/scenarios`: `replay-nuh` (a 30-vehicle motorway pileup at 15 m visibility), `two-way-road` and `city-red-lights`.

Record a drive from the debug overlay (`?debug=1`), download the JSON, and drop it in `tools/traces` for `pnpm replay-report`. The report lists every event that drive would have sent.

## See every alert in a browser

A follower hears a warning only while it is moving at 15 km/h or more, on a matched road, behind the hazard. A desk browser does none of that, so a scripted check drives a real Chromium page with synthetic location and motion.

```sh
pnpm mock                                                     # terminal 1
pnpm --filter @kohra/drive dev --host 127.0.0.1 --strictPort  # terminal 2

# once: install Playwright into an ignored folder
npm install --prefix node_modules/.kohra-verification --no-save --package-lock=false playwright
node node_modules/.kohra-verification/node_modules/playwright/cli.js install chromium

node apps/drive/test/verify-drive.mjs
```

`verify-drive.mjs` goes through onboarding, places the phone on the Wakad flyover, and checks all four alert screens (braking, stopped, crash, clear), the input lock above 10 km/h, the I'm OK button during the lock, and zero page errors. Set `KOHRA_CHROMIUM` to use a Chromium you already have.

The browser checks use synthetic sensors. Motion permission, audio and wake lock need a real phone: run `pnpm tunnel` and open the HTTPS address it prints.

## Road tiles

Tiles are geohash-5 road chunks, built from OpenStreetMap. A phone loads its current cell and the 8 around it. Prebuilt boxes live in `data/areas.json`. Any other India cell is compiled on first request and then cached.

```sh
pnpm --filter tiles-builder build --areas manipal,nuh,yamuna,noida,greater-noida,delhi,pune
```

`data/stop-overrides.json` adds traffic signals that OpenStreetMap is missing on test routes.

## Configuration

Every threshold (speeds, distances, lead times, TTLs, alarm limits) is in `packages/core/contracts/config.ts`, with its meaning and source in [CONFIG_REFERENCE.md](CONFIG_REFERENCE.md). Code never hard-codes a threshold. Inside the code, units are metres, seconds and m/s; km/h appears only on screen and in keys that say so.

## Deploy a stage

`dev` deploys from `main` through GitHub Actions (`.github/workflows/deploy-dev.yml`). The workflow assumes the deploy role through GitHub OIDC, deploys every stack except Edge, builds Drive and the console, syncs them and the tiles to the Origin buckets, and runs `tools/smoke`. CloudFront is the designated host; the Edge stack is deployed once CloudFront account verification completes. Until then the live HTTPS site is served from the Origin stack.

To deploy a sandbox stage of your own:

1. Copy `stages/dev.json` to `stages/sbx-<name>.json` and fill in your public IDs. These files hold public identifiers only; secrets never go in the repo.
2. Deploy:

   ```sh
   cd infra
   pnpm exec cdk deploy Identity Messaging Hazard Observability Incident Visibility Origin -c stage=sbx-<name>
   ```

3. Create a console account with `tools/create-responder`. Cognito emails a temporary password.
4. Add the stage file to the stage adapters of Drive and the console (`apps/drive/src/adapters/stage.ts`, `apps/console/src/adapters/stage.ts`), build with `VITE_KOHRA_STAGE=sbx-<name>`, and sync the builds to your Origin bucket, as the workflow does.

## When something looks wrong

| Symptom                                   | Look at                                                                                                    |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| No alert in a local Drive tab             | The debug overlay (`?debug=1`): no road match, or a hazard rejected as behind, too far, or on another carriageway |
| Alert missing on tile `tek3y`             | The `pnpm mock` output for that tile, and whether `/tiles/v1/tek3y.json` returns the Pune tile            |
| Console shows "Incident API is not configured" | Expected on the local stage. The list fills from MQTT while the broker runs                           |
| `pnpm lint` fails on Prettier             | `pnpm format`, then check the diff                                                                         |
