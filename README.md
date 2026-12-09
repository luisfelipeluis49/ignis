<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/design/brand-logo/logo/svg/ignistalks-horizontal-on-dark.svg">
  <img alt="IgnisTalks" src="docs/design/brand-logo/logo/svg/ignistalks-horizontal-on-light.svg" width="320">
</picture>

# Ignis

Ignis is the product; IgnisTalks is the company. Ignis is cross-cultural communication intelligence for global teams. It is designed to notice when
someone in a meeting is about to be misunderstood (a missing word, a switch of language, an idiom)
and to help quietly and privately, then turn those moments into each person's practice and an
anonymous picture for the company. It is not a meeting translator, a note-taker or a performance
monitor. The initial language pairs are English ↔ Brazilian Portuguese (`pt-BR`) and English ↔ Latin American Spanish (`es-419`, `D-119`).
Planned surfaces are a desktop app (macOS, Windows), web, a phone companion and a room device
([AGENTS.md](AGENTS.md) 6.1). The Tauri desktop shell also runs on Linux for local dev/testing
only and will not be packaged or launched for customers (D-143, superseding D-101).

## Where things stand (2026-12-02)

- Milestone M0 is **seen working** (2026-11-27), and milestones M1 to M9 are **built**: they pass
  what can be tested on a build machine, mostly with fakes. **None of M1 to M9 has been seen
  working** in real calls or on real macOS, Windows, or room hardware.
- A demo stack (`infra/compose.demo.yaml`) is live on AWS Lightsail
  (`ignis.cloversoftware.dev` / `api.ignis.cloversoftware.dev`), and the public marketing site
  (`apps/site`) is built for Deno Deploy (`D-132`). Production AWS ECS/RDS Terraform
  (`infra/terraform/`) has not been applied yet.
- `IGNIS_JUDGE_MODEL`, `IGNIS_REPORT_MODEL`, and `IGNIS_PRACTICE_MODEL` are locked to
  `google:gemini-3.5-flash-lite` (`D-137`, `D-129`, `D-131`; paid Gemini key only; Gemini 4 Helium
  will be re-evaluated on release; commercial ZDR/DPA required before customer rollout), and
  `IGNIS_TTS_ENGINE` is locked to `elevenlabs` (`eleven_flash_v2_5`, `D-130`; Enterprise ZDR + DPA
  required). The M2 speech recognition engine (`#12`) remains open pending the full 3-hour
  benchmark (Deepgram `nova-3` is used for dev/MVP per `D-104`).
- iOS and Android apps do not exist yet, and the room device has run only with simulated hardware.

[docs/STATUS.md](docs/STATUS.md) lists, per milestone, what has never run and what a person has to
do next.

## Prerequisites

- Node.js 22.13 or newer, with Corepack (it runs the pinned pnpm).
- Docker with Compose, for Postgres, Valkey and the demos.
- `curl`. Bun is installed by pnpm; no separate install is needed.
- Rust 1.92 or newer, only for the desktop app, the room device and Rust contract types.
- Deno, only for the public marketing site (`apps/site`).

The scripts are Bash and are developed on Linux. Run everything from the repository root.

## Run it locally with fakes

No API keys are needed.

```sh
corepack pnpm install
scripts/dev.sh              # Postgres, Valkey, migrations, backend; stays in the foreground
scripts/say.sh "hello"      # in a second terminal: prints a transcript.line event
scripts/reset.sh            # after stopping dev.sh: removes dev containers, data and secrets
```

`dev.sh` loads `.env` at the repository root when present (caller environment variables take precedence, and blank lines are ignored). It uses ports 8080, 8081, 8083, 5432 and 6379 (see its header to change them). It does not start the web or desktop app.

### Use a real speech recogniser (Deepgram)

Live requests spend money (see [Deepgram pricing](https://deepgram.com/pricing); `services/core/src/asr/deepgram.ts` sends `mip_opt_out=true` and `redact_usage=true`). Put credentials only in `.env` (gitignored) or your shell environment — **never** commit `.env`, paste keys or tokens into chat, issues or logs, and share keys privately (e.g. a password manager). If a key ever appears anywhere, revoke it immediately in the Deepgram Console.

Set these two variables (never commit their values):

- `IGNIS_ASR_ENGINE=deepgram`
- `DEEPGRAM_API_KEY=<your key>`

Either copy `.env.example` to `.env`, lock permissions (`chmod 600 .env`), and fill in those two lines before running `scripts/dev.sh`, or export them in the shell that runs `scripts/dev.sh`:

```sh
IGNIS_ASR_ENGINE=deepgram DEEPGRAM_API_KEY=<your key> scripts/dev.sh
```

### Use a real judge model (Gemini)

The live judge, report, and practice models are locked to `google:gemini-3.5-flash-lite` (`D-137`, `D-129`, `D-131`), with `google:gemini-3.6-flash` as optional judge fallback. Use a **paid** Google Gemini API key (unpaid keys allow training and human review and are forbidden by `D-107`):

- `IGNIS_JUDGE_MODEL=google:gemini-3.5-flash-lite` (`p50 828 ms` / `p95 1014 ms` in the 2026-12-01 paced bake-off vs `p50 1368 ms` / `p95 1807 ms` on `gemini-3.6-flash`)
- `GEMINI_API_KEY=<your paid key>`

Keep keys in `.env` (gitignored, `chmod 600 .env`) or your shell environment — never commit them. **Gemini 4 Helium** will be re-evaluated once launched.

## Build and run by device

Only Linux (`Pop!_OS 24.04 LTS`) has been built and run locally so far. macOS and Windows desktop builds have only compiled on GitHub Actions CI (`macos-15`, `windows-2025`), and none of the clients has been seen working in a real call.

### Backend (`services/core`)
- **Linux / macOS:** Needs Docker with Compose and Node.js 22.13+ with Corepack. Run `corepack pnpm install`, `scripts/dev.sh` (foreground), and `scripts/reset.sh` after stopping.
- **Windows:** Run the backend inside WSL2 (Bash + Docker) or on another host.

### Web app (`apps/web`)
- **Any OS / browser:** Runs against a running backend (`http://127.0.0.1:8080` in dev):
  ```sh
  corepack pnpm --filter @ignis/web dev               # http://localhost:5173
  VITE_API_URL=https://<api> corepack pnpm --filter @ignis/web build
  ```

### Marketing site (`apps/site`)
- **Deno + Hono JSX (server-rendered, `D-132`):**
  ```sh
  cd apps/site && deno task dev
  cd apps/site && deno task check && deno task test
  ```

### Desktop app (`apps/desktop`, Tauri 2 + `crates/ignis-capture`)
Common setup on all desktop platforms: install **Rust 1.92+** and `rustup component add llvm-tools`, start the backend (`scripts/dev.sh`), mint a 12-hour development token privately (never paste it into chat or files), and paste it into the app's sign-in code field with server `http://127.0.0.1:8080`. Tag-triggered macOS and Windows preview installers are built by `.github/workflows/release-desktop.yml`:

```sh
corepack pnpm --filter @ignis/desktop tauri dev
# mint a dev token for usr_ana:
(set -a; . scripts/.dev/env; corepack pnpm --filter @ignis/core run dev-token --user usr_ana)
```

- **Linux (Ubuntu / Pop!_OS 24.04 — local dev/testing only per D-143; microphone only, no system/call audio capture):**
  Install the Tauri and capture system packages (`apps/desktop/check/Dockerfile`):
  ```sh
  sudo apt-get update && sudo apt-get install -y \
    build-essential clang cmake meson ninja-build pkg-config \
    libasound2-dev libclang-dev libayatana-appindicator3-dev \
    librsvg2-dev libssl-dev libwebkit2gtk-4.1-dev libxdo-dev
  ```
  Run `scripts/dev-desktop.sh` (`--check` validates prerequisites and backend health without opening a window). If `webrtc-audio-processing-sys` fails with `'optional' file not found` (GCC 14 lib dir present without its C++ headers), `scripts/dev-desktop.sh` auto-sets `BINDGEN_EXTRA_CLANG_ARGS` for GCC 13 headers when present, or you can install `libstdc++-14-dev` or invoke directly:
  ```sh
  BINDGEN_EXTRA_CLANG_ARGS="-isystem /usr/include/c++/13 -isystem /usr/include/x86_64-linux-gnu/c++/13" \
    corepack pnpm --filter @ignis/desktop tauri dev
  ```
- **macOS (14.2+ — compiled in CI only, not yet run on a real Mac):**
  Install Xcode Command Line Tools (`xcode-select --install`) and `brew install meson ninja`, then run `tauri dev` / `tauri build`. Grant Microphone and System Audio Recording permissions on first run.
- **Windows (10/11 — compiled in CI only, not yet run on a real Windows machine):**
  Install Visual Studio C++ Build Tools and the Microsoft Edge WebView2 Runtime, then run `tauri dev` / `tauri build`. Windows has no echo cancellation yet, so use headphones.

### Room device (`device/roomd`) and phones
- **Room device (Linux / Raspberry Pi `aarch64`, simulated hardware only):** Run `device/roomd/check/check.sh`, `device/roomd/check/cross.sh` (`aarch64`), or `scripts/demo-m7.sh`. Real USB array / ring / mute adapters are not written yet.
- **Phones (iOS / Android):** Native apps do not exist yet; phones join rooms through `apps/web` (`/join`).

### Tests and checks

```sh
corepack pnpm lint
corepack pnpm typecheck
corepack pnpm test                      # all workspace packages
corepack pnpm --filter @ignis/core test # backend only
cd apps/site && deno task check && deno task test
scripts/bench.sh text                   # scripted judge
scripts/bench.sh audio                  # synthetic sample, fake recogniser
scripts/security-docs.sh --check        # generated security documents are in step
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
| `apps/desktop`, `apps/web`, `apps/site` | Tauri desktop app; web app; Deno + Hono JSX public marketing site (`D-132`) |
| `crates/ignis-capture` | Rust audio capture library |
| `services/core` | TypeScript backend on Bun: gateway, workers, practice |
| `services/directory` | Region directory service |
| `device/roomd` | Room device service (Rust) |
| `bench` | Benchmarks, fixtures and spikes |
| `infra` | Compose (`compose.yaml`, `compose.demo.yaml`), Dockerfiles, Terraform (never applied) |
| `.github/workflows` | CI (`ci.yml`) and tag-triggered desktop preview releases (`release-desktop.yml`) |
| `scripts` | Development, operator and demo scripts |
| `docs` | Status, decisions, plans, security and design |

## Documents

- [AGENTS.md](AGENTS.md): the specification. Its contracts (section 13) are shared; changes need a
  human and a recorded decision.
- [docs/DECISIONS.md](docs/DECISIONS.md): decisions; they win over `AGENTS.md` where they say so.
- [docs/STATUS.md](docs/STATUS.md): build status.
- [docs/DEMO-SCRIPT.md](docs/DEMO-SCRIPT.md): live demo script, token checklist, and backup video runbook.
- [docs/PRIVACY.md](docs/PRIVACY.md): **draft, not reviewed by a lawyer, not for publication.**
- [docs/SUBPROCESSORS.md](docs/SUBPROCESSORS.md): draft vendor list (generated).
- [docs/security/](docs/security/): draft answer sheet, policies and open items.
- [docs/design/](docs/design/): brand guide and logo files (the pitch deck is kept outside the repository).
- [infra/README.md](infra/README.md): local services, configuration and deployment notes.

## Work tracking
Work is tracked in this repository's GitHub issues and milestones.

## Licence
No licence is granted.
