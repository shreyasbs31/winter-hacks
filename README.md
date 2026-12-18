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
