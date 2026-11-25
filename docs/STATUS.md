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
2. **Sign-in has no endpoint (blocks part of M1).** 10.9 says email magic link for Team; 13.5 has no sign-in endpoint.
3. **Room beam has no source name** in `sources` / `vad.source` (13.1); contracts allow only `mic` and `system` (needed in M7).
4. **Unspecified bodies:** `/me`, `/me/words`, `/me/digest`, `/company/*`, `/health`, `/ready`, the `POST /sessions` request, the `/dev/.../say` response, the `DELETE /me/data` job-id field.
5. **ID format:** 13 uses prefixed strings (`usr_ana`), 11 types `company_id` as uuid (matters in M6).
6. **Contract choices made in T1, to confirm:** `Card.expression`, `meaning`, `example`, `said` and `meeting_id` are nullable; every field shown in an example is required (including `meeting_hint`); `card.feedback.verdict` values come from 11.3; `client.kind`, `session.stop.reason` and `error.code` are free strings; frame sequence byte order and the down-audio header are not specified by 13.1; `doa.energy` range and the `at_ms` clock are undefined.
7. **Housekeeping:** the worktree `.claude/worktrees/agent-af93f6d8b2a5be50a` holds uncommitted formatter changes to copies of `AGENTS.md` and `docs/` (not on main). Safe to discard by hand.
