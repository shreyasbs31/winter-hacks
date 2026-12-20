# KOHRA

KOHRA warns drivers about stopped, braking and crashed vehicles ahead, built for fog. Phones detect and warn; AWS relays and remembers.

Design: [PRD](docs/PRD.md), [Technical Design](docs/TECHNICAL_DESIGN.md), [Build and Demo Plan](docs/BUILD_PLAN.md). Rules for contributors and AI agents: [AGENTS.md](AGENTS.md). AWS steps: [docs/aws/RUNBOOK.md](docs/aws/RUNBOOK.md).

## Develop

Node 22 and pnpm (via `corepack enable`).

```sh
pnpm install
pnpm lint && pnpm typecheck && pnpm test
pnpm traceability   # PRD acceptance criteria without a test
pnpm synth          # cdk synth for stage dev, no AWS credentials used
```

## Local mock (no AWS)

```sh
pnpm mock                                   # aedes on ws://localhost:9001 (stages/local.json) and mqtt://127.0.0.1:1883
pnpm mock --lat 13.3525 --lon 74.7928       # put the fake hazards somewhere else
pnpm mock --every 5 --quiet                 # step every 5 s, no connection logs
pnpm mock --no-fake                         # broker only
pnpm --filter @kohra/sample-domain-events emit --format lambda   # TD 10.6 events as a Lambda receives them
```

The local broker republishes `evt` to `hz` with `sts` and never `did`, applies `core/cluster`, and retains tile state, so two Drive tabs and the simulator can run without AWS.

## Road tiles

Tiles are geohash-5 road chunks. A phone loads the current cell and its 8 neighbours. Matching and alerts work on any loaded tile. The five boxes in `data/areas.json` are prebuilt for the demo routes. Any other India cell is compiled on first request from OpenStreetMap and then cached, so Drive and the console work India-wide. Outside India the phone still plays `nomap` and keeps alerts off.

```sh
pnpm --filter tiles-builder build --areas manipal,nuh,yamuna,noida,pune
```

## Drive, console, simulator

```sh
pnpm --filter drive dev          # http://localhost:5173
pnpm --filter @kohra/console dev # http://localhost:5174/console/
pnpm tunnel                      # HTTPS address for an iPhone
pnpm --filter simulator batch --scenario replay-nuh --seeds 3
pnpm mock --no-fake
pnpm --filter simulator live --scenario replay-nuh --stage local --adoption 30
pnpm replay-report --traces tools/traces
```

Batch defaults: 5 adoption levels (0, 10, 30, 60, 100) and `config.sim.batchSeeds` (20). Live mode is 1x real time, one MQTT connection per equipped vehicle (`sim-<n>`), and publishes SimFrame at 2 Hz plus a without-KOHRA twin. On `dev` or `demo`, live mode assumes `kohra-simulator-<stage>` with the operator's AWS credentials. Results are labelled **simulation estimate**.

Simulator parameters (`config.sim`, TD 13.2): cars 25 m/s, heavy 20 m/s, headway 1.2 s, acceleration 1.5 m/s², comfort brake 3 m/s², min gap 2 m, max brake 6 / 4.5 m/s², KOHRA brake 3 m/s², trigger at 10 s at 7 m/s², 30 vehicles, 30% heavy, start 70–90 km/h, headways 1.0–1.5 s, Replay Nuh visibility 15 m, GPS noise 3 m.

Record a drive from the debug overlay (`?debug=1`), download the JSON, and drop it in `tools/traces` for `pnpm replay-report`.

## AI coding tools

This repo is built with Cursor and Claude Code under `AGENTS.md`. No machine-learned models run in P0 or P1.

Fake hazards repeat one hazard's life on its tile every few seconds: HARD_BRAKE (Amber), STOPPED (Red), CRASH (Red+), RESUMED (cleared), each on `kohra/v1/local/hz/{gh5}` with the retained TileState on `kohra/v1/local/state/{gh5}`. Apps connect with `@kohra/iot-client`:

```ts
import local from '../../stages/local.json';
import { StageConfig, HzPayload, TileState, tileFilters } from '@kohra/core/contracts';
import { connect, subscribe, onMessage, decodeJson } from '@kohra/iot-client';

await connect(StageConfig.parse(local));
onMessage((topic, payload) => {
  const body = decodeJson(payload);
  if (topic.includes('/hz/')) console.log(HzPayload.parse(body));
  else console.log(TileState.parse(body));
});
await subscribe(tileFilters('local', ['tsyz8' /* plus the 8 neighbours */]));
```
