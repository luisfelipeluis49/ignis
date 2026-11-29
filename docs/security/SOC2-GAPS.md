# SOC 2 Type I readiness: gap list

> **DRAFT. No SOC 2 audit has been done or booked. No report exists. Ignis claims no certification.** This is our own list, not an auditor's. Type I is targeted at Month 12–15 (Type II 6 months later); compliance tool selection (Vanta, Drata, Sprinto) is deferred to pre-seed quotes (`D-098`, `D-127`, `#63`). Proposed owner of every item: Luís, until the team assigns them.

A Type I report says whether controls are suitably designed at one date. Most gaps are that controls are not written down, approved or running, because nothing is deployed and the team has no formal processes yet.

Trust Services criteria ids below are our own proposal and **have not been checked against the AICPA publication** (it needs an account to download). The auditor decides the scope; Security is the proposed starting point, with Confidentiality and Privacy to be decided.

| # | Gap | Criteria (proposed) | Needed |
|---|---|---|---|
| 1 | No approved policies; three drafts only | CC1.1, CC5.3 | Approve; write the missing ones (information security, data handling, vendor, risk, continuity, acceptable use, cryptography, vulnerability) |
| 2 | Founding roles decided (`D-118`: Luís CEO full-time, Kauê CTO part-time, Tasnim CPO part-time), but no formal org chart or board-level oversight yet | CC1.2, CC1.3 | Formalise org chart and oversight structure before audit |
| 3 | No hiring checks, signed confidentiality terms or security training | CC1.4, CC1.5, CC2.2 | Contracts, training, records |
| 4 | No risk assessment or risk register | CC3.1 to CC3.4, CC9.1 | First assessment, yearly review |
| 5 | No vendor review; no agreements signed; zero retention not confirmed | CC9.2 | Agreements, review per vendor, vendors' own audit reports (AWS first) |
| 6 | Nothing deployed: infrastructure is written only | CC6, CC7, A1 | Deploy staging and production, keep evidence |
| 7 | Account activity log (`aws_cloudtrail.this`), VPC flow logs, ALB access logs and CloudWatch/SNS alarms written in `infra/terraform/monitoring.tf` (`alarm_owner`); not deployed yet | CC7.1 to CC7.3 | Set `alarm_owner` / `alarm_emails` in tfvars and apply |
| 8 | CI dependency (`pnpm audit`, Trivy fs), container image (Trivy + SARIF), CodeQL (`javascript-typescript`, `actions`), and weekly Dependabot configured (`.github/workflows/security.yml`, `.github/dependabot.yml`); formal triage SLAs and review owner still needed before audit | CC7.1 | Operational triage SLAs, assigned review cadence |
| 9 | No penetration test | CC4.1, CC7.1 | Commission one (`PENTEST-SCOPE.md`) |
| 10 | No staff access register, multi-factor rule, access reviews or record of database access | CC6.1 to CC6.3 | Access policy in force |
| 11 | Incident plan never exercised; no contacts or on-call | CC7.3 to CC7.5 | Contacts, exercise |
| 12 | Partial / planned (`#73` open): `.github/CODEOWNERS` and `.github/pull_request_template.md` committed and target `main` ruleset documented (`policies/change-management.md`), but automated GitHub enforcement on `main` is blocked by GitHub Free on a private repository (HTTP `403`: `"Upgrade to GitHub Pro or make this repository public to enable this feature"`) | CC8.1 | Upgrade plan or change repository visibility, then enable `main` branch protection / ruleset and capture evidence |
| 13 | Backups never restored; no continuity or disaster plan; one region per company; cache has no failover | A1.2, A1.3 | Restore test, plan, targets |
| 14 | No capacity monitoring or load test of the whole system | A1.1 | Monitoring, targets |
| 15 | No control monitoring or internal review | CC4.1, CC4.2 | Calendar of checks |
| 16 | Privacy page is a draft without legal review; no contact, controller, legal basis or request process | P1.1, P4.1, P5.1, P6.1, P8.1 | Legal review (if Privacy is in scope) |
| 17 | No customer agreement or processing addendum | CC2.3, P6.1 | Draft with counsel |
| 18 | No system description | CC2.1 | Write it for the auditor |

## Order proposed

Before the first pilot: 1 (three drafts approved), 5, 6, 10, 11, 16. Before booking an audit: the rest. AGENTS.md 5.9 places SOC 2 around month 15.
