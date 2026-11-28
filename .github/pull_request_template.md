## Summary

<!-- Concise description of what changed and why. -->

## Linked issue

- Closes #<!-- issue number --> (or `Progress on #<!-- issue number -->`)

## Checklist

- [ ] Relevant tests, lint (`corepack pnpm lint`), and typecheck (`corepack pnpm typecheck`) pass
- [ ] `scripts/security-docs.sh --check` passes if security docs, vendors, or outbound hosts changed
- [ ] `docs/DECISIONS.md` updated if a shared contract (`AGENTS.md` Section 13), dependency, or architecture decision changed
- [ ] No `.env` files, secrets/keys, audio files, recording labels, or `.onnx` binaries committed
- [ ] If GitHub Actions quota applies, `[skip ci]` is used only when appropriate and local check results are noted in this PR
