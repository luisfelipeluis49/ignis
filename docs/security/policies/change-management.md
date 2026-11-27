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

- CI runs on pushes to the main branch and on pull requests.
- Decisions and dependencies are recorded in `docs/DECISIONS.md`.
- Deployment is manual and described in `infra/README.md`.

## Open

- Branch protection and required review are not confirmed as set.
- No release or rollback procedure has been run.
