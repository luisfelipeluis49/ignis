# Gateway Load Report: Bun with Opus, TLS, Outbound Vendor Streams, and >200 Streams (#8, D-116)

- **Date:** 2026-11-29 (commit `810365c` baseline + `#8` TLS/vendor load harness)
- **Host:** AMD Ryzen 7 3700X 8-Core Processor (`16` threads, Linux x64, Snap Docker `29.8.0`, Bun `1.4.5`)
- **Container pinning:** Gateway pinned to `--cpus=1 --memory=2g --memory-swap=2g`, `cpuset 2,10`; Postgres (`pgvector:pg17`), Valkey (`8.1`), mock Deepgram (`mock-deepgram.ts`), and `loadgen.ts` pinned to `cpuset 4-7,12-15`.
- **What changed vs. M1 (`load-bun-200.json`, commit `1052bab`):**
  1. Inbound TLS (`IGNIS_DEV_TLS_CERT` / `IGNIS_DEV_TLS_KEY` on `Bun.serve`, self-signed P-256 CA/leaf).
  2. Outbound TLS vendor streams (`IGNIS_ASR_ENGINE=deepgram`, `IGNIS_DEEPGRAM_URL=wss://t6load-vendor:8443/v1/listen`) speaking Deepgram `/v1/listen` binary/JSON protocol to `mock-deepgram.ts` (including `diarize=true` on `system` when `SOURCES=2`).
  3. Dual-source sessions (`SOURCES=2`: `mic` `0x01` + `system` `0x02` per WebSocket) and `300`-stream stress test beyond M1's `200`-stream baseline.
  4. M3–M9 gateway code active on `main` (`fastpath`, `pragmatics`, `packs`, and per-stage JSON logging).

---

## 1. Summary Table (`1 CPU / 2 GiB` Gateway)

| Run (`bench/gateway-load/results/`) | Streams (`Sess × Src`) | TLS (In+Out) | Vendor | `valid` | CPU % | CFS Throttled % | RSS Med / Max (MiB) | Latency p50 / p95 / p99 / Max (ms) | Notes / Failure |
|---|---:|:---:|---|:---:|---:|---:|---:|---:|---|
| `load-bun-200.json` *(M1 ref, `1052bab`)* | 200 (200×1) | No | fake | **true** | 59.6% | 0.6% | 313.1 / 572.1 | 0.41 / 0.73 / 4.46 / 34.94 | Zero errors (pre-M3–M9). |
| `load-bun-200-m9-baseline.json` | 200 (200×1) | No | fake | false | 67.9% | 4.8% | 545.9 / 573.1 | 0.54 / 8.24 / 83.40 / 569.88 | `>300 ms` stalls tripped `FakeAsrStream` `FAKE_IDLE_MS = 300 ms` (`3,699` mismatched, `67` unexpected). |
| **`load-bun-100-tls-vendor.json`** | **100 (100×1)** | **Yes** | **deepgram mock** | **true** | **65.4%** | **1.7%** | **348.4 / 359.2** | **0.77 / 1.13 / 8.72 / 82.94** | **Clean capacity sweet spot (`0` drops, `0` mismatches, `0` disconnects).** |
| **`load-bun-150-tls-vendor.json`** | **150 (150×1)** | **Yes** | **deepgram mock** | **true** | **70.2%** | **5.5%** | **449.1 / 477.6** | **0.92 / 9.47 / 210.31 / 624.44** | **`valid: true` ceiling (`0` mismatches), but `p99` jumps past `200 ms` under CFS throttling.** |
| `load-bun-100x2-dual-tls-vendor.json` | 200 (100×2) | Yes | deepgram mock | false | 84.1% | 3.8% | 415.5 / 431.9 | 1.08 / 9.81 / 106.26 / 234.36 | Dual `mic+system` (`diarize=true`); `212` mismatched, `26` unexpected, `0` lost/disconnects. |
| `load-bun-200-tls-vendor.json` | 200 (200×1) | Yes | deepgram mock | false | **91.4%** | **14.3%** | 579.4 / 605.4 | 1.13 / 184.03 / 498.96 / 1268.54 | Near CPU saturation; `>500 ms` stalls tripped `DeepgramAsr` `finalizeIdleMs = 500 ms` (`108` mismatched, `19` unexpected). |
| `load-bun-300-tls-vendor` *(crashed)* | 300 (300×1) | Yes | deepgram mock | **crash** | — | — | 2 GiB hard limit | — | Gateway exited `code 1` (`fatal: RangeError`, `OOMKilled: false`) at **`socket_opened = 220`**, **`session_started = 210`**. |

*(Also ran a 5-second `SESSIONS=2 SOURCES=2 TLS=1 VENDOR=deepgram` smoke test: `valid: true`, `0` drops, `p50: 0.84 ms`, `p95: 1.52 ms`.)*

---

## 2. Root Cause Findings

1. **M1 → M9 baseline growth (`59.6% → 67.9%` CPU, `313 → 546 MiB` RSS):**
   Since M1 (`1052bab`), every `transcript.line` runs M3 `FastPath` rules, M8 pragmatics compilation, and per-stage structured stdout logging (`stage` log count = `14,990` in 60s at 200 streams vs. `0` in M1). At `200` streams on `1 vCPU`, CFS throttling jumped from `0.6%` to `4.8%`, causing `max = 569.9 ms` delays that split sentences inside `FakeAsrStream` (`FAKE_IDLE_MS = 300 ms`).
2. **Inbound + outbound TLS and `DeepgramAsr` cost (`67.9% → 91.4%` CPU at 200 streams):**
   Adding inbound TLS (`Bun.serve`) + `200` outbound `wss://` `DeepgramAsr` JSON/binary connections raises `1 vCPU` utilization at `200` streams by **`+23.5` percentage points** (`67.9% → 91.4%`), CFS throttling to **`14.3%`**, and `p95` round-trip latency from **`8.24 ms` → `184.03 ms`**. Crossing `500 ms` event-loop stalls (`p99 = 499 ms`, `max = 1,269 ms`) prematurely triggers `DeepgramAsr`'s `finalizeIdleMs = 500 ms` `Finalize` timer, splitting utterances.
3. **Dual-source sessions (`100 × 2` vs `200 × 1` streams):**
   `100` dual-source sessions (`mic` + `system`, totaling `200` Opus decoders and `200` outbound Deepgram streams) consumed **`84.1%` CPU** and **`415.5 MiB` median RSS** (`164 MiB` less RSS and `7.3%` less CPU than `200` separate sessions, because per-session `FastPath` / WebSocket objects halved while stream count stayed `200`). Still triggered `26` unexpected / `212` mismatched events under burst stalls (`max = 234.4 ms`).
4. **Hard `~210`-stream `opus-decoder` WASM ceiling inside `2 GiB` (`300`-stream crash):**
   When launching `300` sessions inside `--cpus=1 --memory=2g --memory-swap=2g`, the gateway crashed with `ExitCode: 1` (`{"event":"fatal","service":"gateway","code":"RangeError"}`, `OOMKilled: false`) immediately after `socket_opened = 220` and `session_started = 210`. Standalone reproduction of `SourceDecoder.create()` inside `docker run --rm --memory=2g --memory-swap=2g oven/bun:1.4.5` confirmed **`RangeError: Out of memory`** from `opus-decoder` (each `SourceDecoder` instantiates its own WASM linear memory; `300` decoders succeed on a 32 GiB host but exhaust WASM address/memory headroom near ~210 decoders inside a `2 GiB` container).

---

## 3. Limitations (What This Does Not Measure)

- Same-host Docker bridge RTT (~0.1 ms) instead of real public internet RTT to `api.deepgram.com` (real Deepgram adds 50–150+ ms WAN jitter and network-triggered reconnect buffering).
- Mock Deepgram skips live acoustic inference latency, keyterm biasing, and error responses (`402`/`429`), and benchmark runs kept the M3 model as `FakeModel` (no live Tier-2 LLM calls).
- Host CPU is an `AMD Ryzen 7 3700X` desktop core (faster single-thread turbo than shared cloud Fargate vCPUs; treat measured stream counts as upper bounds for ECS `1 vCPU`).

---

## 4. Operational Recommendation (`D-116`)

1. **Per-task operational ceiling on `1 vCPU / 2 GiB` (`ecs.tf`):**
   - Treat **`100` concurrent audio streams** (`65.4%` CPU, `p95 = 1.13 ms`, `p99 = 8.72 ms`, `348 MiB` RSS) as the clean target capacity per `1 vCPU / 2 GiB` gateway task, and **`150` streams** (`70.2%` CPU, `p99 = 210 ms`) as the upper burst limit (`50`–`75` dual-source `mic+system` calls per instance).
2. **Do NOT route `>=200` streams to a single `1 vCPU / 2 GiB` gateway instance.**
   - Scaling horizontally across gateway instances is tracked in `#91`.
   - Raising a single container above `~200` concurrent `SourceDecoder`s requires both `>= 2 vCPU / 4 GiB` **and** pooling/replacing per-stream `opus-decoder` WASM instances (`SourceDecoder` linear memory hits `RangeError: Out of memory` near ~`210` instances inside `2 GiB`).
