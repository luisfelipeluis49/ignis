# SOC 2 Type I readiness: gap list

> **DRAFT. No SOC 2 audit has been done or booked. No report exists. Ignis claims no certification.** This is our own list, not an auditor's. Type I is targeted at Month 12–15 (Type II 6 months later); compliance tool selection (Vanta, Drata, Sprinto) is deferred to pre-seed quotes (`D-098`, `D-127`, `#63`). Proposed owner of every item: Luís, until the team assigns them.

A Type I report says whether controls are suitably designed at one date. Most gaps are that controls are not written down, approved or running, because nothing is deployed and the team has no formal processes yet.

Trust Services criteria ids below are our own proposal and **have not been checked against the AICPA publication** (it needs an account to download). The auditor decides the scope; Security is the proposed starting point, with Confidentiality and Privacy to be decided.

| # | Gap | Criteria (proposed) | Needed |
|---|---|---|---|
| 1 | Draft policies written for all 11 areas (`access`, `change-management`, `incident-response`, `information-security`, `data-handling`, `vendor-management`, `risk-management`, `business-continuity`, `cryptography`, `vulnerability-management`, `acceptable-use`); none approved or in force yet (`#64`) | CC1.1, CC5.3 | Founder sign-off, rollout, and annual review records |
| 2 | One founder (`D-133`: Luís); technology and product roles open, no formal org chart or board-level oversight yet | CC1.2, CC1.3 | Formalise org chart and oversight structure before audit |
| 3 | No hiring checks, signed confidentiality terms or security training | CC1.4, CC1.5, CC2.2 | Contracts, training, records |
| 4 | Draft [`RISK-REGISTER.md`](./RISK-REGISTER.md) and [`policies/risk-management.md`](./policies/risk-management.md) written (`#69`); inaugural assessment sign-off and yearly cadence not yet executed | CC3.1 to CC3.4, CC9.1 | Formalise first assessment after staging deploy, run semi-annual/annual reviews |
| 5 | No vendor review; no agreements signed; zero retention not confirmed | CC9.2 | Agreements, review per vendor, vendors' own audit reports (AWS first) |
| 6 | Nothing deployed: infrastructure is written only | CC6, CC7, A1 | Deploy staging and production, keep evidence |
| 7 | Account activity log (`aws_cloudtrail.this`), VPC flow logs, ALB access logs and CloudWatch/SNS alarms written in `infra/terraform/monitoring.tf` (`alarm_owner`); not deployed yet | CC7.1 to CC7.3 | Set `alarm_owner` / `alarm_emails` in tfvars and apply |
| 8 | CI dependency (`pnpm audit`, Trivy fs), container image (Trivy + SARIF), CodeQL (`javascript-typescript`, `actions`), and weekly Dependabot configured (`.github/workflows/security.yml`, `.github/dependabot.yml`); formal triage SLAs and review owner still needed before audit | CC7.1 | Operational triage SLAs, assigned review cadence |
| 9 | No penetration test | CC4.1, CC7.1 | Commission one (`PENTEST-SCOPE.md`) |
| 10 | No staff access register, multi-factor rule, access reviews or record of database access | CC6.1 to CC6.3 | Access policy in force |
| 11 | Incident plan never exercised; no contacts or on-call | CC7.3 to CC7.5 | Contacts, exercise |
| 12 | Partial / planned (`#73` open): `.github/CODEOWNERS` and `.github/pull_request_template.md` committed and target `main` ruleset documented (`policies/change-management.md`), but automated GitHub enforcement on `main` is blocked by GitHub Free on a private repository (HTTP `403`: `"Upgrade to GitHub Pro or make this repository public to enable this feature"`) | CC8.1 | Upgrade plan or change repository visibility, then enable `main` branch protection / ruleset and capture evidence |
| 13 | Draft [`CONTINUITY-PLAN.md`](./CONTINUITY-PLAN.md) written with `D-142` targets (`99.5%` uptime, `RTO <= 4h`, `RPO <= 24h` / RDS 7-day PITR); backups never restored, one region per company, cache is single-node without failover (`#74`) | A1.2, A1.3 | Execute and log staging PITR restore drill; evaluate Valkey Multi-AZ failover |
| 14 | Capacity alarms (`ECS` CPU/mem, `ALB` 5XX/latency/unhealthy, `RDS` CPU/connections/storage, `Valkey` memory) and dashboard written in `infra/terraform/monitoring.tf` (`#76`); only the gateway stream path was load tested, not the whole system | A1.1 | Deploy alarms and run full-system load test |
| 15 | No control monitoring or internal review | CC4.1, CC4.2 | Calendar of checks |
| 16 | Privacy page is a draft without legal review; `D-139`–`D-141` export, verification, and voice attribution retention rules set, legal basis and counsel review still open | P1.1, P4.1, P5.1, P6.1, P8.1 | Legal review (if Privacy is in scope) |
| 17 | No customer agreement or processing addendum | CC2.3, P6.1 | Draft with counsel |
| 18 | Draft [`SYSTEM-DESCRIPTION.md`](./SYSTEM-DESCRIPTION.md) written (`#69`); awaits production deployment evidence and auditor walkthrough | CC2.1 | Finalize after staging/production deploy for auditor review |

## Order proposed

Before the first pilot: 1 (three drafts approved), 5, 6, 10, 11, 16. Before booking an audit: the rest. AGENTS.md 5.9 places SOC 2 around month 15.
