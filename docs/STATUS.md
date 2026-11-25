# Build status

States: **planned**, **building**, **built**. "Built" means everything that can be tested on the build machine passes. It does not mean "seen working" (`AGENTS.md` 15): that needs real people, machines, calls or hardware.

Build machine: Pop!_OS 24.04 (Linux x86_64). No vendor API keys and no AWS credentials are present, so live tests are skipped. **Live spend: US$0 of US$20.**

| Milestone | State |
|---|---|
| M0 Skeleton | building |
| M1 It hears | planned |
| M2 It keeps the switch | planned |
| M3 It helps | planned |
| M4 It remembers | planned |
| M5 It practises | planned |
| M6 It knows the company | planned |
| M7 The room | planned |
| M8 The company sees | planned |
| M9 Enterprise ready | planned |

## M0 Skeleton

- **Built:** nothing yet.
- **Demo:** —
- **Tests:** —
- **A human must:** —
- **Provisional defaults:** see `docs/DECISIONS.md`.

## Open questions

1. **Node 22 LTS end of life.** `AGENTS.md` 10.1 names Node.js 22 LTS. Its end of life is 2027-04-30; Node 24 LTS is supported until 2028-04-30 (source: github.com/nodejs/Release, checked 2026-11-24). M0 is built on the spec's choice until a human answers.
