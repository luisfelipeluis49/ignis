# Decisions

Numbered decisions, newest last. D-001 to D-005 are copied from `AGENTS.md` 20.1.

| Id | Date | Decision | Where |
|---|---|---|---|
| D-001 | 2026-11-24 | **No model vendor is fixed.** Each model task (judge, report, practice partner, offline labelling) is chosen by a bake-off on our own data when its milestone builds it; vendors may differ per task | 10.3 |
| D-002 | 2026-11-24 | **The backend is TypeScript**, on Node.js or Deno, chosen by a spike in M0 | 10.1 |
| D-003 | 2026-11-24 | **AWS** is the cloud | 10.10 |
| D-004 | 2026-11-24 | **Amazon RDS for PostgreSQL**, not Supabase: leaving Supabase later means unwinding its sign-in, storage and functions; RDS is plain Postgres | 10.10 |
| D-005 | 2026-11-24 | The 18-month plan in `AGENTS.md` 5.9 (base case ≈ US$575k ARR) is the team's working target | 5.9 |
| D-006 | 2026-11-25 | **The backend runs on Node.js 22 LTS** (spike inconclusive between Node and Deno, so the default). Libraries: `ws`, Fastify, Ajv, `pg`, `iovalkey`, `@discordjs/opus` (fallback `opus-decoder`), `onnxruntime-node`, Vitest. Conditions below | 10.1, `bench/runtime-spike/REPORT.md` |
| D-007 | 2026-11-25 | **The backend runs on Deno 2**, replacing the runtime in D-006. Decided by Luís after seeing the spike: for Deno's other qualities (TypeScript with no build step, built-in test, lint and format tools, permission sandbox), not speed; the spike found the two tied. Server: `Deno.serve`. Clients and `packages/contracts` stay on the pnpm workspace | 10.1, D-006 |
| D-008 | 2026-11-25 | **The backend runs on Bun**, replacing D-007 and the runtime in D-006. Decided by Luís from their own research (best fit for this use case). Bun was not measured with the M0 spike. This goes beyond `AGENTS.md` 10.1 and D-002, which name only Node.js or Deno; `AGENTS.md` is not yet updated. Clients and `packages/contracts` stay on the pnpm workspace | 10.1, D-002 |

**D-006 conditions** (from the Advisor review). Under D-008, condition 1 no longer applies. Conditions 2, 3 and 5 stand. Condition 4 (Opus decoder) is to be rechecked on Bun in M1, as is `onnxruntime-node` in M5.
1. Node 22 reaches end of life on 2027-04-30. Before then, rerun the spike on the next LTS line and move to it (a human decision).
2. Smart Turn takes about 81 ms per call: in `practice` it runs off the main thread (M5).
3. Row-level security (M6): every query runs inside a transaction with `set_config(..., true)`, never session-level on pooled connections. An unset company raises error 22P02 (fails closed) unless the policy uses `nullif(...)`.
4. `@discordjs/opus` ships a prebuild only for Node 22's ABI. Another Node major, ARM or another glibc needs a source build or the WASM fallback (M1).
5. Not measured and due in M1: TLS sockets, outbound vendor streams, more than 200 streams.

## Provisional defaults (not decisions)

Values used so that development can proceed while a question in `AGENTS.md` 20.2 is open. Changing one needs no decision entry; making one final does.

| Open item (20.2) | Provisional default | Where it is set |
|---|---|---|
| 1 Speech recognition engine | `fake` | `IGNIS_ASR_ENGINE` |
| 2 Speech synthesis engine | `fake` | `IGNIS_TTS_ENGINE` |
| 3 Model per task | fake model adapter | `IGNIS_*_MODEL` |
| 5 First AWS region | `sa-east-1` | `AWS_REGION` |

## Dependencies added

One line per new dependency, service or build step (`AGENTS.md` 17.7).

| Date | Dependency | Version | Why |
|---|---|---|---|
| 2026-11-24 | pnpm (via corepack) | 11.29.0 | workspace; corepack could not launch 12.x |
| 2026-11-24 | TypeScript | 7.0.2 | type-check |
| 2026-11-24 | Biome | 2.6.8 | lint and format |
| 2026-11-24 | Vitest (+ vite 8.3.8) | 5.1.1 | tests for contracts and client packages |
| 2026-11-24 | ajv, ajv-formats | 8.20.0, 3.0.1 | contract validators. Needs CSP `unsafe-eval` in browser clients as built (revisit in M1: precompiled validators) |
| 2026-11-24 | json-schema-to-typescript | 16.0.0 | generated contract types |
| 2026-11-24 | @types/node | 22.20.5 | types |
| 2026-11-24 | Images `pgvector/pgvector:pg17`, `valkey/valkey:8.1` | pg 17, Valkey 8.1 | local services |
| 2026-11-24 | `hashicorp/terraform` image, provider `hashicorp/aws` | 1.17.2, 6.74.0 | validate and mocked tests only; nothing applied |
| 2026-11-24 | Compose-only variables `IGNIS_PG_PORT`, `IGNIS_VALKEY_PORT` | — | change local host ports (not in section 14) |
