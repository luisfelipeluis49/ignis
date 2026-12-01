# Data handling and retention policy

> **DRAFT. Not approved, not in force. Proposed owner: Luís (D-098, D-133).** Retention duties and legal basis await counsel review (`docs/PRIVACY.md`).

## Classification proposed

| Class | Examples | Storage & handling |
|---|---|---|
| **Public** | Marketing copy, published `docs/PRIVACY.md` and `docs/SUBPROCESSORS.md` | Public web / repo |
| **Internal** | Engineering docs, CI configs, Terraform definitions | Restricted repo / team access |
| **Customer confidential** | User profiles, private meeting moments/reports, company glossaries, voice attribution | Regional encrypted PostgreSQL with company RLS; private APIs only |
| **Restricted** | Live audio frames, signing keys, DB credentials, device bootstrap secrets, voiceprints | In-memory or AWS Secrets Manager only (raw audio never persisted; voiceprints off by default and env-gated) |

## Retention and deletion rules proposed

1. Raw meeting audio is streamed for live recognition and discarded immediately; no audio recordings are stored (`docs/PRIVACY.md`).
2. User moments, reports, and optional voice-recognition attribution records are bounded by company retention (`default 30 days, max 90 days`, `D-141`) and purged automatically.
3. User export keeps the defined profile/words/reports scope (`D-139`); deactivated users requesting export or deletion use support-assisted identity verification (`D-140`).
4. Production secrets, API keys, and tokens are never logged (`AGENTS.md` 17.6); room device bootstrap payloads are written with mode `0600` or stored in Secrets Manager (`#39`).

## Open

- Counsel review of LGPD, GDPR, and US state retention/export/deletion timelines (`OPEN-ITEMS.md`).
- Automated verification job confirming scheduled retention purges in staging/production.
