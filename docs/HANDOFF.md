# Handoff for the orchestrator (written 2026-11-26)

The build follows the user's orchestration prompt: subagents do the work (Scout haiku, Builder sonnet in a worktree, Advisor opus read-only), one Builder at a time; the orchestrator merges, runs checks, keeps `STATUS.md` and `DECISIONS.md`.

**State:** `m0-built` to `m7-built` tagged. M8 in progress (`docs/plans/M8.md`, `M8-formats.md`). Merged: T0 contracts, T1 audit, T2 team view, T3/T4 transcript storage, export and deletion. Running when written: T5 reading + translation + D-080 (Builder agent `a3f1a5126bfc70782`, its own worktree; resume with SendMessage if stopped).
**Left:** merge T5; T6 pragmatics catalogue and misreading alerts (D-030, D-076; web/desktop must label `meaning_source` "catalogue"); T7 SSO/SCIM behind `IdentityPort` (D-029, D-077); T8 web screens, `docs/PRIVACY.md` last, `scripts/demo-m8.sh`, infra; M8 Advisor gate; tag `m8-built`; then M9; then the final report (build prompt section 7).

**Rules from the user:** ask every question for a milestone before building it, one decision per message, with context and options; no push, no apply, no cloud, no sign-ups; contracts change only with approval; live spend so far US$0 of US$20.

**Merge routine:** `git merge --no-ff <branch>`; `corepack pnpm install --frozen-lockfile`; `corepack pnpm lint|typecheck|test`; `scripts/demo-m3..m7.sh`, `e2e.sh`; as relevant `check:generated`, cargo test (contracts), `apps/desktop/check/check.sh`, `device/roomd/check/check.sh`, `infra/terraform/check.sh`, docker backend build. When stopping dev processes use patterns like `[d]ev\.sh` so pkill does not match itself.
**Commit trailers:** use whatever the current session's attribution reminder says.
