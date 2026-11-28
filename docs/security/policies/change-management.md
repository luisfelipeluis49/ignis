# Change management policy

> **DRAFT. Not approved, not in force. Proposed owner: Luís (D-098).** Nothing has been deployed, so no production change has ever been made.

## Rules proposed

1. Every change to code or infrastructure is a commit, reviewed by a second person before it reaches the main branch. The branch is protected so that this and green checks are required.
2. Checks must pass: lint, types, tests, contract drift, Terraform checks, image builds.
3. Changes to shared contracts, and decisions the specification does not cover, are approved by a person and recorded in `docs/DECISIONS.md`.
4. A new dependency or service is recorded there; a new company that receives data is added to `docs/security/subprocessors.yaml` before it is used.
5. Production is changed only from reviewed code. Images are tagged once and never overwritten. Database migrations run before the services that need them.
6. Every release has a way back. A database migration states whether it can be undone.
7. An emergency change may skip review, is recorded, and is reviewed within two working days.

## Practice today

- CI runs on pushes to the main branch and on pull requests (`.github/workflows/ci.yml`, `.github/workflows/security.yml`).
- `.github/CODEOWNERS` (default owner `* @luisfelipeluis49`, with explicit entries for `/.github/`, `/packages/contracts/`, `/docs/security/`, `/docs/DECISIONS.md`, and `/infra/`) and `.github/pull_request_template.md` are committed in the repository.
- Decisions and dependencies are recorded in `docs/DECISIONS.md`.
- Deployment is manual and described in `infra/README.md`.

## Target `main` branch protection / ruleset specification

When GitHub branch protection or repository rulesets are available on `main`, enforce:

- Pull requests required before merging to `main`, with at least 1 approving review and code owner review (`CODEOWNERS`).
- Dismiss stale pull request approvals when new commits are pushed.
- Require status checks from `.github/workflows/ci.yml` to pass before merging:
  - `Lint, types, tests, contracts` (`check`)
  - `dev.sh and say.sh` (`dev-scripts`)
  - `Terraform and image` (`infra`)
  - `Room device service` (`room-device`)
  - `Desktop check (Linux) and end to end` (`desktop-linux`)
  - `Capture library and shell (macOS)` (`desktop-macos`)
  - `Capture library and shell (Windows)` (`desktop-windows`)
- Block force-pushes to `main` and block deletion of `main`.

## Open

- Automated GitHub enforcement on `main` is blocked by GitHub Free on a private repository (GitHub API returns HTTP `403`: `"Upgrade to GitHub Pro or make this repository public to enable this feature"`). Issue `#73` and Gap 12 remain **partial / planned** (and `#73` remains open) until the GitHub plan is upgraded or repository visibility changes.
- No release or rollback procedure has been run.
