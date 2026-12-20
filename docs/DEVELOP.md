# Develop KOHRA

Node 22 and pnpm (`corepack enable`).

```sh
pnpm install
pnpm lint && pnpm typecheck && pnpm test
pnpm traceability
pnpm synth
```

## Local mock (no AWS)

```sh
pnpm mock
pnpm mock --lat 13.3525 --lon 74.7928
pnpm mock --every 5 --quiet
pnpm mock --no-fake
```

The local broker republishes `evt` to `hz` with `sts` and never `did`, applies `core/cluster`, and retains tile state. Two Drive tabs and the simulator can run without AWS.

Fake hazards cycle on the Wakad flyover tile `tek3y`: HARD_BRAKE, STOPPED, CRASH, RESUMED.

## Road tiles

Tiles are geohash-5 road chunks. A phone loads the current cell and its 8 neighbours. Prebuilt boxes live in `data/areas.json`. Any other India cell is compiled on first request from OpenStreetMap and then cached.

```sh
pnpm --filter tiles-builder build --areas manipal,nuh,yamuna,noida,greater-noida,delhi,pune
```

## Drive, console, simulator

```sh
pnpm --filter drive dev
pnpm --filter @kohra/console dev
pnpm tunnel
pnpm --filter simulator batch --scenario replay-nuh --seeds 3
pnpm mock --no-fake
pnpm --filter simulator live --scenario replay-nuh --stage local --adoption 30
pnpm replay-report --traces tools/traces
```

Drive defaults to the local stage. The live AWS stage is `VITE_KOHRA_STAGE=dev`.

Simulator results are labelled **simulation estimate**.

Record a drive from the debug overlay (`?debug=1`), download the JSON, and drop it in `tools/traces` for `pnpm replay-report`.

## Live stage

`dev` deploys from `main` through GitHub Actions. CloudFront is the designated host. The live HTTPS site is currently served from the Origin stack.

Public stage IDs live in `stages/*.json`. Those files hold public identifiers only. Secrets stay out of the repo.
