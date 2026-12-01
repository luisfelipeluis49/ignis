# Vendor and subprocessor management policy

> **DRAFT. Not approved, not in force. Proposed owner: Luís (D-098, D-133).** No vendor DPA is signed yet.

## Rules proposed

1. No service may send data to an external vendor or SDK unless that vendor and its hostnames are registered in `docs/security/subprocessors.yaml`. `scripts/security-docs.sh --check` fails CI otherwise.
2. Before any subprocessor receives customer data, Ignis must:
   - verify data-processing region, retention, and zero-training terms from primary documentation;
   - review the vendor's latest SOC 2 / ISO 27001 or equivalent security report; and
   - execute a Data Processing Addendum (DPA) confirming no model training on customer audio or text (`D-066`).
3. Subprocessor configurations in `infra/terraform/` require explicit opt-out flags before tasks start where vendor training defaults apply.
4. Subprocessors are re-reviewed annually and published transparently in `docs/SUBPROCESSORS.md`.

## Practice today

- All code and Terraform references to external hosts are checked automatically against `docs/security/subprocessors.yaml`.
- Vendor candidates and unverified claims are tracked explicitly in `docs/security/subprocessors.yaml` (`OPEN-ITEMS.md`).

## Open

- Final model/ASR/TTS bake-off selection (`D-001`, `#68`).
- Executing DPAs and collecting AWS and subprocessor audit reports (`SOC2-GAPS.md` Gap 5).
