# Information security policy

> **DRAFT. Not approved, not in force. Proposed owner: Luís (D-098, D-133).**

## Rules proposed

1. Customer data belongs exclusively to its tenant company. Services isolate tenants in regional PostgreSQL databases using Row-Level Security (`ignis_backend`), and managers never see individual employee mistake records.
2. Only data needed to run live help, private practice, and anonymous company terminology insights is collected. Raw audio and transcripts are never written to durable object storage (`docs/PRIVACY.md`).
3. Supporting policies govern access (`access.md`), change management (`change-management.md`), incident response (`incident-response.md`), data handling (`data-handling.md`), cryptography (`cryptography.md`), risk (`risk-management.md`), continuity (`business-continuity.md`), vendor review (`vendor-management.md`), vulnerability remediation (`vulnerability-management.md`), and acceptable use (`acceptable-use.md`).
4. Policies are reviewed at least once a year or after any material architecture change or security incident. Exceptions require documented owner approval and an expiry date.

## Practice today

- Security architecture rules and privacy boundaries are encoded in `AGENTS.md` and enforced by CI checks (`scripts/security-docs.sh --check`, SQL/RLS tests, and static checks).
- Single founder (`D-133`); formal policy sign-off and annual review records begin prior to production customer onboarding.

## Open

- Owner sign-off putting this policy suite into effect (`#64`).
- Staff acknowledgment and security awareness training process (`SOC2-GAPS.md` Gap 3).
