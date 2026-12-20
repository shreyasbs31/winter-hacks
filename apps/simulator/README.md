# KOHRA simulator (S-15)

Batch and live traffic simulation. Every result is a **simulation estimate**.

## Batch

```
pnpm --filter simulator batch --scenario replay-nuh --seeds 3
pnpm --filter simulator batch --scenario replay-nuh --seeds 20
```

Loads `data/tiles/v1` when the scenario start tile is present. If that tile is missing, batch uses the hand-made fixture road in `src/fixtures.ts` and prints a clear message. Tests always use the fixture.

Parameters are `config.sim`, `config.phys`, and `config.fog`. JSON and CSV land in `apps/simulator/out/`.

## Live

Live mode needs `pnpm mock` and `stages/local.json`. Each equipped vehicle connects through `connectLiveVehicle` with clientId `sim-<n>`. SimFrame publishes at `config.sim.frameHz`, with a without-KOHRA twin stream.

AWS IoT live mode waits on IAM `sim-*` in `@kohra/iot-client` `ConnectOptions`. This package does not read AWS credentials.

## Scenarios (P0)

- `replay-nuh` — expressway, 15 m visibility, lead heavy stops
- `city-red-lights` — expected stops, silence
- `two-way-road` — opposite direction stays silent
