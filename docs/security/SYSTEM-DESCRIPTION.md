# System description (draft)

> **DRAFT. Not approved, not audited, not yet deployed in production. Proposed owner: Luís (D-098, D-133).** Based on the repository architecture as of 2026-12-01.

## 1. Purpose and scope

Ignis provides live cross-cultural communication assistance during work meetings and short post-meeting practice sessions built from those moments. Users speak in their own voice; Ignis delivers brief private hints when a speaker stalls, code-switches, or risks being misunderstood, and builds private post-meeting summaries and anonymous company-level vocabulary insights.

This description covers the backend services (`services/core`, `services/directory`), the PostgreSQL and Valkey data stores, the AWS Terraform stack (`infra/terraform/`), the web application (`apps/web`), the desktop capture client (`apps/desktop`), and the dedicated meeting-room device (`device/roomd`).

## 2. System components and boundaries

| Component | Role | Host / runtime | Key boundary |
|---|---|---|---|
| **Desktop client** (`apps/desktop`) | Captures local mic and system audio with OS consent; runs local VAD | macOS / Windows workstation | No bot joins calls; transmits speech frames only over TLS (`wss`) |
| **Room device** (`device/roomd`) | Dedicated table audio appliance; registers with assembly secret and single-use pairing code (`D-061`) | Linux appliance (`aarch64` / `x86_64`) | Paired to one room via HMAC device token; phones join via short-lived join codes |
| **Web app** (`apps/web`) | Admin console, user reports, practice UI, privacy controls | Static/CDN web app calling API over HTTPS | Scoped bearer sessions; cross-origin allowlist enforced by API |
| **Directory service** (`services/directory`) | Multi-region company home-region lookup | ECS Fargate behind ALB | Returns region route only; rejects unknown origins (`D-039`, `D-040`) |
| **Core gateway & workers** (`services/core`) | Session websocket (`gateway`), background aggregation/exports (`workers`), practice server (`practice`) | ECS Fargate (private subnets) behind ALB TLS | Non-owner DB role (`ignis_backend`) under PostgreSQL RLS; no `node:fs` or user-text logs in `gateway`/`asr` |
| **Primary database** | Tenants, users, terminology, reports, consent/audit records | Amazon RDS PostgreSQL (private subnet, encrypted, 7-day PITR) | Regional isolation per deployment; company/person RLS policies (`ignis_owner` excluded from runtime) |
| **Ephemeral state store** | Live meeting streams, rate-limit counters, short-lived cache | Amazon ElastiCache Valkey (private subnet, transit & at-rest encryption) | Single-node topology today (no failover; see [CONTINUITY-PLAN.md](./CONTINUITY-PLAN.md)) |
| **External subprocessors** | Auth (`Cognito`/`WorkOS`), calendar/glossary (`Nango`), ASR/LLM/TTS vendors | External HTTPS/WSS endpoints | Listed in `docs/security/subprocessors.yaml`; production selection & DPAs remain open |

## 3. Data flows and safeguards

- **Audio & transcripts:** Live audio is streamed over TLS (`wss`) solely for real-time speech recognition and signal evaluation. Raw audio is not retained (`AGENTS.md` 8.1, `docs/PRIVACY.md`). Ephemeral transcript windows expire immediately after the session; per-person private moments and reports are kept under configurable company retention (`default 30 days, max 90 days`).
- **Privacy & tenant isolation:** Every company row in PostgreSQL is partitioned by `company_id` and isolated with Row-Level Security (`FORCE ROW LEVEL SECURITY` / session variables). Managers and admins never see individual employee mistake logs; organisational dashboards aggregate only above minimum anonymity thresholds.
- **Voice attribution:** Optional, off by default (`IGNIS_VOICEPRINTS=false`), gated in non-dev by explicit legal review sign-off (`IGNIS_VOICEPRINTS_LEGAL_REVIEW=completed`), and attribution records are automatically purged on company retention (`D-141`, max 90 days).
- **Logging & secrets:** Application logs emit structured IDs, lengths, timings, and error codes only — never transcript text, passwords, tokens, or DB URLs (`AGENTS.md` 17.6). Runtime secrets live in AWS Secrets Manager; room devices are provisioned via `scripts/aws-register-device.sh` over a private DB tunnel so credentials never enter CloudWatch logs (`#39`).

## 4. Open items before Type I audit

See [SOC2-GAPS.md](./SOC2-GAPS.md) and [OPEN-ITEMS.md](./OPEN-ITEMS.md): production AWS deployment and evidence capture (`#54`–`#58`), vendor selection and executed DPAs, human approval of draft policies, third-party penetration test (`PENTEST-SCOPE.md`), and backup restore drill (`#74`).
