# What cannot be answered yet

> Written 2026-11-27. A customer questionnaire that asks one of these gets "not yet", not a guess.

| Question | Why not | Who can settle it |
|---|---|---|
| Which speech, AI and speech-output companies receive data | No bake-off has run | Team (M2 to M5) |
| Is zero data retention in place | No account or agreement with any vendor | Team and vendors |
| In which country each vendor processes the data of a given company | Defaults are global or the US; no region setting is chosen | Team, per vendor |
| Does all data stay in the company's region | Our own stores do, by design. WorkOS and Nango keep data in the US, and several vendors process outside the region | Team; D-093 needs this said to customers |
| Which region is deployed first | Nothing is deployed | Customer need (D-094) |
| Uptime, recovery time and recovery point targets | Targets set in `D-142` (`99.5%`, `RTO <= 4h`, `RPO <= 24h`) and drafted in [`CONTINUITY-PLAN.md`](./CONTINUITY-PLAN.md); no restore test run yet (`#74`) | Luís (execute restore test before pilot) |
| Penetration test results | No test done | Outside firm |
| SOC 2 or other audit report | None | Outside auditor |
| Vendors' own audit reports (including AWS) | Not obtained or reviewed | Team |
| Legal basis, data controller, data protection officer, breach notice times, transfer mechanism, impact assessment | Legal review not done | Counsel |
| Contract terms: audit rights, data return, liability, law enforcement requests, impersonation ban (D-082) | No contract written | Counsel |
| Who has production access; staff checks and training | No process | Team |
| How a person without their mailbox, or a deactivated person asking for a copy, proves who they are | Support-assisted identity verification selected (`D-140`, documented in `docs/PRIVACY.md`); operational checklist and legal check pending | Luís and counsel |
| Whether Gladia trains on our data | Its own pages disagree | Gladia |
| SOC 2 criteria ids in our mapping | AICPA's publication needs an account to download | Team or auditor |
| CAIQ v4.0.x ids, if a customer asks for 4.0 | The answer sheet uses 4.1.0; 4.0 was not obtained | Team |
