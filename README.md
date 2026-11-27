<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/design/brand-logo/logo/svg/ignistalks-horizontal-on-dark.svg">
  <img alt="IgnisTalks" src="docs/design/brand-logo/logo/svg/ignistalks-horizontal-on-light.svg" width="320">
</picture>

# Ignis

Ignis is the product; IgnisTalks is the company. Ignis is cross-cultural communication intelligence for global teams. It is designed to notice when
someone in a meeting is about to be misunderstood (a missing word, a switch of language, an idiom)
and to help quietly and privately, then turn those moments into each person's practice and an
anonymous picture for the company. It is not a meeting translator, a note-taker or a performance
monitor. The first language pair is English and Brazilian Portuguese.
Planned surfaces are a desktop app (macOS, Windows), web, a phone companion and a room device
([AGENTS.md](AGENTS.md) 6.1). A Linux-only Electron app is in the backlog, not started (D-101).

## Where things stand (2026-11-27)

- Milestones M0 to M8 are **built**: they pass what can be tested on a build machine, mostly with
  fakes. **None has been seen working** with real people, calls or hardware.
- M9 (enterprise readiness) is **being built**.
- **Nothing is deployed.**
- **No speech recognition, model or speech output vendor is chosen.**
- iOS and Android apps do not exist yet, and the room device has run only with simulated hardware.

[docs/STATUS.md](docs/STATUS.md) lists, per milestone, what has never run and what a person has to
do next. It may lag on M9.

## Prerequisites

- Node.js 22.13 or newer, with Corepack (it runs the pinned pnpm).
- Docker with Compose, for Postgres, Valkey and the demos.
- `curl`. Bun is installed by pnpm; no separate install is needed.
- Rust 1.92 or newer, only for the desktop app, the room device and Rust contract types.

The scripts are Bash and are developed on Linux. Run everything from the repository root.

## Run it locally with fakes

No API keys are needed.

```sh
corepack pnpm install
scripts/dev.sh              # Postgres, Valkey, migrations, backend; stays in the foreground
scripts/say.sh "hello"      # in a second terminal: prints a transcript.line event
scripts/reset.sh            # after stopping dev.sh: removes dev containers, data and secrets
```

`dev.sh` uses ports 8080, 8081, 8083, 5432 and 6379 (see its header to change them). It does not
start the web or desktop app. With it running (the desktop app also needs Tauri's system libraries):

```sh
corepack pnpm --filter @ignis/web dev               # web app on http://localhost:5173
corepack pnpm --filter @ignis/desktop tauri dev     # desktop app
# a development token to paste into the desktop app:
(set -a; . scripts/.dev/env; corepack pnpm --filter core run dev-token --user usr_ana)
```

### Tests and checks

```sh
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test                  # all workspace packages
corepack pnpm --filter core test    # backend only
scripts/bench.sh text               # scripted judge
scripts/bench.sh audio              # synthetic sample, fake recogniser
scripts/security-docs.sh --check    # generated security documents are in step
```

Tests needing Postgres or Valkey are skipped without `DATABASE_URL` and `REDIS_URL`
([infra/README.md](infra/README.md)). Rust and container checks: `apps/desktop/check/check.sh`,
`device/roomd/check/check.sh`, `infra/terraform/check.sh`.

### Demos

Each starts its own stack and cleans up. They use stand-ins, so they show wiring, not the quality
of any model or recogniser.

| Script | Shows |
|---|---|
| `scripts/e2e.sh` | Generated audio through the capture library to transcript lines (Linux) |
| `scripts/demo-m3.sh` | Sentences to cards |
| `scripts/demo-m4.sh` | A meeting to word cards and a private report |
| `scripts/demo-m5.sh` | A word recalled in practice |
| `scripts/demo-m6.sh` | A company glossary term in a meeting of two |
| `scripts/demo-m7.sh` | A simulated room with four phones |
| `scripts/demo-m8.sh` | The admin team view, export and deletion |
| `scripts/demo-m9.sh` | Region refusal, the region directory, retention, Terraform tests and the security documents |

## Repository layout

| Path | What is in it |
|---|---|
| `packages/contracts` | Shared message and API contracts (JSON Schema, generated types) |
| `packages/ui` | React components shared by the apps |
| `apps/desktop`, `apps/web` | Tauri desktop app; web app |
| `crates/ignis-capture` | Rust audio capture library |
| `services/core` | TypeScript backend on Bun: gateway, workers, practice |
| `services/directory` | Region directory service |
| `device/roomd` | Room device service (Rust) |
| `bench` | Benchmarks, fixtures and spikes |
| `infra` | Compose, Dockerfiles, Terraform (never applied) |
| `scripts` | Development, operator and demo scripts |
| `docs` | Status, decisions, plans, security and design |

## Documents

- [AGENTS.md](AGENTS.md): the specification. Its contracts (section 13) are shared; changes need a
  human and a recorded decision.
- [docs/DECISIONS.md](docs/DECISIONS.md): decisions; they win over `AGENTS.md` where they say so.
- [docs/STATUS.md](docs/STATUS.md): build status.
- [docs/PRIVACY.md](docs/PRIVACY.md): **draft, not reviewed by a lawyer, not for publication.**
- [docs/SUBPROCESSORS.md](docs/SUBPROCESSORS.md): draft vendor list (generated).
- [docs/security/](docs/security/): draft answer sheet, policies and open items.
- [docs/design/](docs/design/): brand guide and logo files (the pitch deck is kept outside the repository).
- [infra/README.md](infra/README.md): local services, configuration and deployment notes.

## Work tracking
Work is tracked in this repository's GitHub issues and milestones.

## Licence
No licence is granted.
