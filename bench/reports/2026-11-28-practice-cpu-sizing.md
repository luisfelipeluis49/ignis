# Practice voice CPU sizing under load (2026-11-28, issue #30)

Reproducible benchmark script: [`bench/practice-cpu/run.ts`](../practice-cpu/run.ts). Uses the real ONNX models (`silero_vad.onnx` and `smart-turn-v3.2-cpu.onnx`) through [`startWorkerModels()`](../../services/core/src/practice/voice.ts) on Bun `1.4.5` (`onnxruntime-node` `1.31.1`, `{ intraOpNumThreads: 1, interOpNumThreads: 1 }`).

Unlike the M5 runtime spike (`bench/voice-spike/`), which fed pre-built `[1, 80, 800]` tensors to Smart Turn, this benchmark runs the full [`voice-worker.ts`](../../services/core/src/practice/voice-worker.ts) path including [`turnFeatures()`](../../services/core/src/practice/features.ts) mel-spectrogram extraction on 8-second (`128,000`-sample) float32 buffers.

## Host and methodology

- **Host:** `AMD Ryzen 7 3700X 8-Core Processor` (16 logical cores, boost up to `4.43 GHz`), `32,037 MiB` RAM, Linux `x64`, Bun `1.4.5`.
- **Single-call baseline (after warmup):**
  - `turnFeatures()` standalone: 30 calls on `128,000` samples (`8 s` at 16 kHz).
  - Silero VAD (`512 + 64 = 576` samples, `32 ms` frame): 1,000 sequential calls.
  - Smart Turn end-to-end (`turnFeatures()` + ORT `InferenceSession.run`): 50 sequential calls.
- **Concurrent load (`1, 5, 10, 20` sessions, exact integer-cycle windows with full teardown drain):** Each session runs a serialized per-session call chain with a `500 ms` (`15`-window) backlog cap matching [`SmartTurnDetector`](../../services/core/src/practice/turn.ts):
  - **Realistic staggered (`55%` speech, `11,000 ms` = 2 × `5,500 ms` cycles):** evenly spaced phases across sessions; 1 Smart Turn call every `5.5 s` per session.
  - **Worst-case staggered (`100%` speech, `12,000 ms` = 4 × `3,000 ms` cycles):** continuous `31.25` VAD windows/s per session + 1 Smart Turn call every `3.0 s` per session.
  - **Realistic bursty/colliding (`55%` speech, `11,000 ms` = 2 × `5,500 ms` cycles, `5, 10, 20` sessions):** deterministic PRNG (`mulberry32`) clusters session pause boundaries around two conversational windows (`±160 ms` jitter) so multiple sessions call `models.turn()` concurrently.
- **Threads observed (`/proc/self/status`):** `9` before worker start, `19` after worker start, `19` after inference (`15–19` during concurrent runs). ONNX Runtime stays strictly single-threaded (`cpuCores = 1.051` on sequential Smart Turn).
- **Backpressure probe:** Bursting `MAX_WAITING_CALLS + 20 = 40` VAD calls behind `1` Smart Turn call (`41` submitted) yielded `20` succeeded and `21` `VoiceBusyError` rejections, confirming `MAX_WAITING_CALLS = 20` enforces backpressure and recovers cleanly.

## Measurements

### Single-call baseline

| Operation | n | p50 (ms) | p95 (ms) | p99 (ms) | max (ms) | CPU cores |
|---|---:|---:|---:|---:|---:|---:|
| `turnFeatures()` only (JS DFT, 8 s audio) | 30 | 42.061 | 43.752 | 45.453 | 45.453 | — |
| `models.vad()` (`576` samples) | 1,000 | 0.183 | 0.366 | 0.486 | 1.362 | 1.160 |
| `models.turn()` end-to-end (`128,000` samples) | 50 | 125.322 | 129.341 | 132.747 | 132.747 | 1.051 |

`turnFeatures()` accounts for ~`42.1 ms` (`~34%`) of end-to-end Smart Turn latency (`125.3 ms` p50), with `onnxruntime-node` inference accounting for the remaining ~`83 ms` (matching the M5 spike).

### Concurrent practice sessions — Staggered (voice worker only)

| Scenario | Sessions | CPU cores (`cpu/wall`) | Max queue | VAD calls | VAD >32 ms | VAD p50 (ms) | VAD p95 (ms) | Turn calls | Turn p95 (ms) | Backlog drops | Peak RSS (MiB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Realistic (`55%`) | 1 | 0.053 | 1 | 191 | 0 (0.0%) | 0.633 | 0.773 | 2 | 165.307 | 0 | 176.1 |
| Realistic (`55%`) | 5 | 0.204 | 3 | 954 | 20 (2.1%) | 0.772 | 1.352 | 10 | 168.649 | 0 | 176.1 |
| Realistic (`55%`) | 10 | 0.379 | 6 | 1,906 | 100 (5.2%) | 0.999 | 128.241 | 20 | 171.948 | 0 | 176.1 |
| Realistic (`55%`) | 20 | 0.670 | 12 | 3,813 | 440 (11.5%) | 1.591 | 123.560 | 40 | 161.715 | 0 | 176.1 |
| Worst-case (`100%`) | 1 | 0.087 | 1 | 375 | 0 (0.0%) | 0.691 | 0.852 | 4 | 172.231 | 0 | 176.1 |
| Worst-case (`100%`) | 5 | 0.350 | 5 | 1,875 | 76 (4.1%) | 1.000 | 2.118 | 20 | 170.591 | 0 | 176.1 |
| Worst-case (`100%`) | 10 | 0.622 | 10 | 3,750 | 351 (9.4%) | 1.388 | 128.172 | 40 | 162.744 | 0 | 176.1 |
| Worst-case (`100%`) | 20 | 1.009 | 20 | 7,500 | 1,568 (20.9%) | 2.862 | 106.315 | 80 | 135.760 | 0 | 177.3 |

### Concurrent practice sessions — Bursty / Colliding (`55%` speech, voice worker only)

| Sessions | CPU cores (`cpu/wall`) | Max queue | VAD calls | VAD >32 ms | VAD p50 (ms) | VAD p95 (ms) | Turn calls | Turn >200 ms | Turn p50 (ms) | Turn p95 (ms) | Turn max (ms) | Backlog drops | Peak RSS (MiB) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 | 0.182 | 5 | 954 | 26 (2.7%) | 0.856 | 1.669 | 10 | 4 / 10 | 168.599 | 293.536 | 293.536 | 0 | 177.3 |
| 10 | 0.317 | 10 | 1,905 | 111 (5.8%) | 1.145 | 122.887 | 20 | 10 / 20 | 206.926 | 365.553 | 365.553 | 0 | 177.3 |
| 20 | 0.570 | 20 | 3,185 | 419 (13.2%) | 1.781 | 136.074 | 40 | 24 / 40 | 202.293 | 438.134 | 515.799 | 626 | 177.3 |

Across all `1–20` session runs, `VoiceBusyError = 0` (per-session serialization caps queue depth at `N <= 20`). Under realistic bursty collisions, `10` sessions absorb `2–3`-turn clusters (`turn p95 = 365.6 ms`) with **`0` dropped audio windows**, whereas `20` sessions drop **`626` of `3,811` (`16.4%`) speech windows** at the `500 ms` `MAX_BACKLOG` boundary.

## Bottleneck analysis and caveats

1. **Single-worker serialization ceiling (~1.0 vCPU):** Because `voice-worker.ts` runs all VAD and Smart Turn calls in one `Worker` with `intraOpNumThreads = 1, interOpNumThreads = 1`, voice inference cannot exceed `1.0 vCPU` regardless of host core count. At `20` worst-case sessions, the voice worker alone consumes `1.009 vCPU` (full saturation of one core).
2. **Head-of-line blocking and bursty collisions:** Every Smart Turn call blocks the single worker for `~125–172 ms` (`~42.1 ms` synchronous JS `turnFeatures()` + `~83 ms` ONNX inference). Even at `55%` speech, when multiple learners pause together (`bursty_colliding`), `Smart Turn` queues linearly (`206.9 ms` p50, `365.6 ms` p95 at 10 sessions; `438.1 ms` p95 and `626` `MAX_BACKLOG` frame drops at 20 sessions).
3. **Why `0.5 vCPU` (`512` ECS units) is undersized:** `infra/terraform/variables.tf` currently defaults `task_cpu = 512` (`0.5 vCPU`) and `task_memory = 1024` (`1 GiB`). At `10` sessions worst-case (`0.622 vCPU`) or `20` sessions realistic (`0.670 vCPU`), the voice worker alone exceeds `0.5 vCPU` before counting main-thread work.
4. **Cloud vCPU single-thread speed caveat:** These measurements ran on a desktop `AMD Ryzen 7 3700X` boosting up to `4.43 GHz`. Cloud vCPUs (AWS Fargate x86_64 or GCP `e2`/`n2` shared/base vCPUs, typically `2.5–3.5 GHz` or SMT sibling threads) generally have lower single-thread IPC/clock, so Smart Turn latency and single-worker CPU utilization on cloud containers can run `~20–40%` higher than reported here.
5. **Unmeasured main-thread workload caveat:** This benchmark isolates `voice-worker.ts` ONNX + `turnFeatures()`. Production `practice` tasks also run main-thread `libopus-wasm` encoding, incoming PCM/Opus WebSocket framing, ASR/LLM/TTS streaming I/O, Valkey session state, and Bun GC—reinforcing the need for `~0.4+` vCPU headroom beyond the voice worker.
6. **Memory is not the bottleneck:** Peak RSS stayed at `177.3 MiB` (`147–167 MiB` steady) across all 20-session runs, well inside `1 GiB` (`1024 MiB`).

## Sizing decision (`D-113`)

`MAX_SESSIONS` is locked to **`10`** (`MAX_WAITING_CALLS = 20`) in [`services/core/src/practice/voice.ts`](../../services/core/src/practice/voice.ts). IaC edits are deferred to `#109` (AWS -> GCP migration); `infra/terraform/ecs.tf` is unchanged here.

| Target per-instance capacity (`MAX_SESSIONS`) | Voice worker CPU (55% / 100%) | Recommended GCP (`#109`) | Recommended AWS ECS Fargate (`ecs.tf`) | Notes |
|---|---:|---|---|---|
| `5` sessions (dev / small pilot) | `0.20 / 0.35 vCPU` | `0.5 vCPU`, `1 GiB` RAM | `512` CPU, `1024 MiB` RAM | Safe ceiling on current `512` Fargate default |
| **`10` sessions (locked default, `D-113`)** | `0.38 / 0.62 vCPU` | **`1 vCPU`, `1 GiB` RAM** | **`1024` CPU, `2048 MiB` RAM** *(Fargate min for 1 vCPU)* | Leaves headroom for main-thread `libopus-wasm`/I/O and cloud-vCPU clock margin; `0` backlog drops under bursts |
| `20` sessions (only if worker pool / split added) | `0.67 / 1.01 vCPU` | **`2 vCPU`, `2 GiB` RAM** | **`2048` CPU, `4096 MiB` RAM** *(Fargate min for 2 vCPU)* | Unsafe on a single worker under bursty collisions (`626` frame drops); requires splitting Smart Turn / worker pool first |

**Follow-up optimization (outside `#30`):** Moving `turnFeatures()` / Smart Turn inference to a dedicated worker separate from Silero VAD (or a small worker pool) would keep VAD `p95 < 2 ms` under load, prevent turn collisions from dropping speech frames, and allow scaling past `10` sessions per instance.
