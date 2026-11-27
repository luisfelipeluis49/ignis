# Handoff for the orchestrator (written 2026-11-26)

The build follows the user's orchestration prompt: subagents do the work (Scout haiku, Builder sonnet in a worktree, Advisor opus read-only), one Builder at a time; the orchestrator merges, runs checks, keeps `STATUS.md` and `DECISIONS.md`.

**State:** `m0-built` to `m7-built` tagged. M8 in progress (`docs/plans/M8.md`, `M8-formats.md`). Merged: T0 contracts, T1 audit, T2 team view, T3/T4 transcript storage, export and deletion, T5 reading + translation + D-080, T6 catalogue and alerts, T7 SSO/SCIM.
**Left:** (T8 must stop `packages/ui/src/state.ts` dropping `misread_alert` and label `meaning_source` "catalogue" in `Cards.tsx`) (D-081 and D-082 are merged; T8 sign-in page keeps `flow_secret` in sessionStorage, posts `code`, `state`, `flow_secret`, then deletes it and strips the URL); CI fixes pushed at 1edce8d and green (ask before any later push); T8 screens, demo and infra merged; D-083 and docs/PRIVACY.md merged; M8 gate: plain fixes running, then build D-084 to D-090; T8 web screens, `docs/PRIVACY.md` last, `scripts/demo-m8.sh`, infra; M8 Advisor gate; tag `m8-built`; then M9; then the final report (build prompt section 7).

**Rules from the user:** ask every question for a milestone before building it, one decision per message, with context and options; no push, no apply, no cloud, no sign-ups; contracts change only with approval; live spend so far US$0 of US$20.

**Merge routine:** `git merge --no-ff <branch>`; `corepack pnpm install --frozen-lockfile`; `corepack pnpm lint|typecheck|test`; `scripts/demo-m3..m7.sh`, `e2e.sh`; as relevant `check:generated`, cargo test (contracts), `apps/desktop/check/check.sh`, `device/roomd/check/check.sh`, `infra/terraform/check.sh`, docker backend build. When stopping dev processes use patterns like `[d]ev\.sh` so pkill does not match itself.
**Commit trailers:** use whatever the current session's attribution reminder says.

M9 (2026-11-27): `m8-built` tagged and pushed (ask before later pushes). M9 questions answered (D-093 to D-099); follow `docs/plans/M9.md`; T0 first, alone.
Merged: T0, T1, T3 and the directory service. Running: T2 client lookup, T4 docs. Left: T5 demo, M9 gate, STATUS, tag `m9-built`, final report.
M9 built and tagged `m9-built` (2026-11-27). Left: push only when the user asks; final report given.
CI green on `e18e76b`; M9 issues closed. Actions minutes used up until 2026-12-01: do not push before then without telling the user.
