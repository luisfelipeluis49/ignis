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

1. **Runtime (D-008, Bun).** `AGENTS.md` 1.2 now names Bun. Its stated reason (faster and more reliable, especially with WebSockets) is marked [A]: not measured here; the M1 load test should check it. Bun was not measured: Opus decode (M1), `onnxruntime-node` and Smart Turn (M5) are unproven on it. Node 22 (end of life 2027-04-30) is still pinned in `.nvmrc` for client tooling; move it in M1.
2. **Sign-in has no endpoint (blocks part of M1).** 10.9 says email magic link for Team; 13.5 has no sign-in endpoint.
3. **Room beam has no source name** in `sources` / `vad.source` (13.1); contracts allow only `mic` and `system` (needed in M7).
4. **Unspecified bodies:** `/me`, `/me/words`, `/me/digest`, `/company/*`, `/health`, `/ready`, the `POST /sessions` request, the `/dev/.../say` response, the `DELETE /me/data` job-id field.
5. **ID format:** 13 uses prefixed strings (`usr_ana`), 11 types `company_id` as uuid (matters in M6).
6. **Contract choices made in T1, to confirm:** `Card.expression`, `meaning`, `example`, `said` and `meeting_id` are nullable; every field shown in an example is required (including `meeting_hint`); `card.feedback.verdict` values come from 11.3; `client.kind`, `session.stop.reason` and `error.code` are free strings; frame sequence byte order and the down-audio header are not specified by 13.1; `doa.energy` range and the `at_ms` clock are undefined.
7. **Housekeeping:** the worktree `.claude/worktrees/agent-af93f6d8b2a5be50a` holds uncommitted formatter changes to copies of `AGENTS.md` and `docs/` (not on main). Safe to discard by hand.
8. **Infrastructure, before any real plan or apply (human):** a TLS certificate for the load balancer (without one it admits nobody); fill the `DATABASE_URL` and `SESSION_SIGNING_KEY` secrets (created empty); a URL copied from the RDS master secret goes stale on rotation, and row-level security needs a non-owner database role (M6); NAT gateway cost; where Terraform state lives; how traffic reaches `practice`. Unverified until a real plan: the Valkey engine version values, RDS parameters, instance types offered in `sa-east-1`.
9. **Contracts README** still names Node 22 and Deno as its import targets; the backend is Bun (fix in the next contracts task).
