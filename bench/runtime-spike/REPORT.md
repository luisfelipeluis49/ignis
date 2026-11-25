# Node-versus-Deno spike (M0, `AGENTS.md` 10.1)

Run on 2026-11-24, on a Linux x86_64 laptop in containers. The decision rule is the header of `decide.mjs`, committed before the first measurement (commit d640a1e). Raw numbers are in `results/`. `node decide.mjs` prints the tables and verdict; `run.sh` lists the rerun steps (the load test takes about 70 minutes).

## Result

**Inconclusive, so the default: Node.js 22 LTS.** No candidate had a hard failure. Neither won a deciding metric (p95 event latency, steady memory).

## Load test: 200 streams, server on 1 CPU and 2 GB, median of 3 × 5 min

| Setup | p50 ms | p95 ms | p99 ms | Memory MiB | CPU % |
|---|---|---|---|---|---|
| Node 22 (`ws`) | 0.42 | 0.78 | 0.94 | 118 | 49 |
| Deno 2.9.8 (`npm:ws`) | 0.49 | 0.77 | 0.94 | 115 | 49 |
| Deno 2.9.8 (`Deno.serve`) | 0.42 | 0.73 | 0.87 | 114 | 47 |
| Node 24 (third column, does not decide) | 0.41 | 0.75 | 3.53 | 150 | 46 |

## Other measurements (do not decide)

| | Node 22 | Node 24 | Deno |
|---|---|---|---|
| Type-check, median ms | 485 | 478 | 1205 |
| Tests, native runner / Vitest, ms | 214 / 515 | 213 / 487 | 1153 / 688 |
| Cold start to listening, ms | 605 | 586 | 605–635 |
| Base image | 227 MB | 230 MB | 175 MB |

- Silero VAD, native onnxruntime: about 0.15 ms per call. Smart Turn v3.2: about 81 ms p50 on Node 22 (`AGENTS.md` 10.5 quotes about 65 ms).
- Opus decode on Node 22: native 11.2 µs per frame, `opus-decoder` (WASM) 18.3 µs; `opusscript` failed with 200 decoders.
- Postgres over TLS with transaction-local `set_config` and row-level security, Valkey Streams, the AWS SDK and the vendor SDKs (import and client construction only) passed.

## Caveats

- Not tested: more than 200 streams; TLS on incoming sockets; outbound streaming to speech vendors; real audio or Smart Turn feature extraction; any real vendor call; RDS or Fargate; Deno with the pnpm layout.
- The load generator ran on the same host as the server, on other CPUs.
- Node 24's higher p99 appeared in every repeat and is unexplained.
- Native Opus on Node 24 and Deno needed its prebuild directory copied under another ABI name. That is a spike-only workaround and must not ship.
- Frame sequence numbers were assumed big-endian (13.1 does not say).
