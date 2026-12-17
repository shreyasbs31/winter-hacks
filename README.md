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
