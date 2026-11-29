<!-- Generated from docs/security/answers.src.txt by scripts/security-docs.sh. Do not edit. -->
# Security answer sheet (CAIQ v4.1.0 question ids)

> **DRAFT. Not reviewed by a lawyer or an auditor. Do not send it before a person has checked it.** Nothing is deployed. The software has been tested with stand-ins only.

- Question ids are those of CSA's Consensus Assessments Initiative Questionnaire (CAIQ) 4.1.0, taken from [CSA's machine-readable bundle](https://cloudsecurityalliance.org/artifacts/ccm-machine-readable-bundle-json-yaml-oscal) (downloaded 2026-11-27 without an account). **The questions below are our own short wording, not CSA's**; read the official questionnaire for the exact text. This is not a STAR Registry submission.
- The SOC 2 Trust Services criteria ids are **our proposed mapping and have not been checked against the AICPA publication**, which needs an account to download.
- **yes**: built, and a test in the repository covers it; it has not run in production. **partly**: some of it exists. **planned**: intended or drafted, or waiting for legal review, or left to a supplier whose evidence we have not seen. **no**: not done.
- Citations name a file in the repository and are checked to exist.

## Read first

- **Database backups keep deleted data for 7 days** (a final snapshot taken at shutdown has no end date). Written, not deployed.
- **Webhooks and mail need per-region setup**: each region needs its own webhook addresses and secrets at WorkOS and Nango, and its own mail identity, DNS records and SES production access.
- **Moving a company between regions is out of scope**, and must not be done by hand.
- **The region directory reveals customer domains**: anyone can ask whether a domain belongs to a customer, and in which region.
- **Data residency covers our own stores only.** Several companies that would receive data process or keep it outside the company's region, including WorkOS and Nango in the US (docs/SUBPROCESSORS.md).
- **A customer's identity-system administrator could sign in to Ignis as a member** (D-082). There is no second factor of our own. The person is emailed on each single sign-on; the contract ban waits for legal review.
- **No penetration test and no SOC 2 audit has been done.** No certification is claimed.

## Totals

| yes | partly | planned | no | all |
|---|---|---|---|---|
| 1 | 49 | 120 | 113 | 283 |

## A&A Audit and assurance

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| A&A-01.1 | Written audit and assurance policy in use? | planned | CC1.1, CC5.3 | No written policy yet. | `docs/security/SOC2-GAPS.md` |
| A&A-01.2 | Audit policy reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| A&A-02.1 | Yearly independent assessment? | planned | CC4.1 | No audit or penetration test has been done or booked. | `docs/security/SOC2-GAPS.md` |
| A&A-03.1 | Audits planned by risk and after big changes? | no | CC3.2, CC4.1 | Not done. |  |
| A&A-04.1 | Compliance with laws and contracts verified? | planned | CC2.3, CC4.1 | Waits for legal review. |  |
| A&A-05.1 | Audit management process? | no | CC4.1, CC4.2 | Not done. |  |
| A&A-06.1 | Plan for fixing audit findings? | no | CC4.2 | No audit, so no findings. |  |
| A&A-06.2 | Progress on findings reported? | no | CC4.2 | Not done. |  |

## AIS Application and interface security

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| AIS-01.1 | Application security policy in use? | planned | CC5.3, CC8.1 | No written policy yet. Change rules are drafted. | `docs/security/policies/change-management.md` |
| AIS-01.2 | That policy reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| AIS-02.1 | Security baseline for applications? | partly | CC5.2, CC8.1 | Product and engineering rules are written for developers; no separate security baseline. | `AGENTS.md` |
| AIS-03.1 | Security metrics for applications? | planned | CC4.1, CC7.2 | Not done. |  |
| AIS-04.1 | Defined secure development lifecycle? | partly | CC8.1 | Tasks, tests and recorded decisions; no formal secure lifecycle. | `.github/workflows/ci.yml`, `docs/security/policies/change-management.md` |
| AIS-05.1 | Criteria for accepting releases? | partly | CC8.1 | Checks in CI; no release acceptance, nothing released. | `.github/workflows/ci.yml` |
| AIS-05.2 | Tests automated where possible? | yes | CC8.1 | Automated in CI. Tests use stand-ins for every vendor; real devices and vendors are not tested. | `.github/workflows/ci.yml`, `services/core/test/region.test.ts` |
| AIS-06.1 | Secure, standard way to deploy? | planned | CC8.1 | Infrastructure written, not deployed. Deployment steps are manual and have never run. | `infra/README.md` |
| AIS-06.2 | Deployment automated? | planned | CC8.1 | Infrastructure written, not deployed. No CI deployment. | `infra/README.md` |
| AIS-07.1 | Application vulnerabilities fixed by a defined process? | planned | CC7.1, CC7.4 | Fix times are only proposed. | `docs/security/PENTEST-SCOPE.md` |
| AIS-07.2 | Fixing automated? | no | CC7.1 | Not done. |  |
| AIS-08.1 | Measures securing the APIs? | partly | CC6.1, CC6.6 | Signed tokens, role checks, database row security, some rate limits. No outside test. | `services/core/test/unit.test.ts`, `services/core/test/storage.test.ts`, `services/core/src/gateway/ratelimit.ts` |
| AIS-08.2 | API measures reviewed yearly? | no | CC4.1 | No review cycle exists yet. |  |

## BCR Business continuity and resilience

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| BCR-01.1 | Continuity policy in use? | planned | A1.2, CC9.1 | No written policy yet. | `docs/security/SOC2-GAPS.md` |
| BCR-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| BCR-02.1 | Continuity strategy based on impact? | no | CC9.1 | Not done. |  |
| BCR-02.2 | Risk and impact analysis reviewed? | no | CC3.4 | Not done. |  |
| BCR-03.1 | Measures to limit disruption? | partly | A1.2, CC9.1 | Infrastructure written, not deployed. Database standby set in the production example, backups, a fallback judge model by configuration. Cache has one node; one gateway instance. | `infra/terraform/envs/prod-sa-east-1.tfvars.example`, `infra/terraform/data.tf` |
| BCR-04.1 | Continuity plan? | planned | A1.2, CC7.5 | Not done. | `docs/security/SOC2-GAPS.md` |
| BCR-05.1 | Supporting continuity documentation gathered? | no | A1.2 | Not done. |  |
| BCR-05.2 | Available to those who need it? | no | A1.2 | Not done. |  |
| BCR-05.3 | Reviewed yearly? | no | A1.2 | Not done. |  |
| BCR-06.1 | Continuity plan exercised? | no | A1.3 | Not done. |  |
| BCR-07.1 | Channels to stakeholders in a disruption? | planned | CC2.3 | A draft exists; not approved or in force. Contacts are not set. | `docs/security/policies/incident-response.md` |
| BCR-08.1 | Regular backups? | partly | A1.2 | Infrastructure written, not deployed. Database point-in-time backups kept 7 days, so deleted data stays in them for up to 7 days. A final snapshot at shutdown has no end date. | `infra/terraform/data.tf` |
| BCR-08.2 | Backups protected? | partly | A1.2, C1.1 | Infrastructure written, not deployed. Encrypted with the database; no integrity or restore check. | `infra/terraform/data.tf` |
| BCR-08.3 | Backups proven restorable? | planned | A1.3 | No restore has been tried. | `docs/security/SOC2-GAPS.md` |
| BCR-09.1 | Disaster recovery plan? | planned | A1.2, CC7.5 | Not done. | `docs/security/SOC2-GAPS.md` |
| BCR-09.2 | Updated yearly? | no | CC7.5 | Not done. |  |
| BCR-10.1 | Disaster plan exercised? | no | A1.3 | Not done. |  |
| BCR-10.2 | Local authorities in exercises? | no | CC7.5 | Not done. |  |
| BCR-11.1 | Redundant equipment in separate places? | partly | A1.2 | Infrastructure written, not deployed. Standby in a second zone in the production example only. No second region: data stays in one region and moving a company between regions is out of scope. | `infra/terraform/envs/prod-sa-east-1.tfvars.example`, `infra/terraform/residency-check.sh` |

## CCC Change control and configuration

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| CCC-01.1 | Change management policy in use? | planned | CC8.1 | A draft exists; not approved or in force. | `docs/security/policies/change-management.md` |
| CCC-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| CCC-02.1 | Change testing and release standard? | partly | CC8.1 | CI checks, .github/CODEOWNERS, .github/pull_request_template.md, and target main branch protection rules are committed, but automated GitHub enforcement on main is blocked by GitHub Free on a private repo (HTTP 403; #73 and Gap 12 stay partial/planned) and no release has been made. | `.github/workflows/ci.yml`, `docs/security/policies/change-management.md`, `.github/CODEOWNERS`, `.github/pull_request_template.md` |
| CCC-03.1 | Change procedure that manages risk in operation? | planned | CC8.1, CC9.1 | A draft exists; not approved or in force. | `docs/security/policies/change-management.md` |
| CCC-04.1 | Adding and removing assets authorised? | planned | CC6.1, CC8.1 | Not done. |  |
| CCC-05.1 | Limits on changes to a customer's environment, by agreement? | planned | CC2.3, CC8.1 | Waits for legal review. No customer contract. |  |
| CCC-06.1 | Configuration baselines? | partly | CC7.1, CC8.1 | Infrastructure written, not deployed. Infrastructure is described in code and checked. | `.github/workflows/ci.yml`, `infra/terraform/iam.tf` |
| CCC-06.2 | Baselines reviewed yearly? | no | CC8.1 | No review cycle exists yet. |  |
| CCC-07.1 | Alerts on drift from the baseline? | no | CC7.1 | Not done. |  |
| CCC-08.1 | Emergency and exception changes handled? | planned | CC8.1 | A draft exists; not approved or in force. | `docs/security/policies/change-management.md` |
| CCC-08.2 | Tied to a policy exception process? | no | CC8.1 | No exception process. |  |
| CCC-09.1 | Rollback to a good state? | planned | CC7.5, CC8.1 | Infrastructure written, not deployed. Image tags cannot be overwritten; no rollback procedure run. | `infra/terraform/ecs.tf`, `docs/security/policies/change-management.md` |

## CEK Cryptography, encryption and keys

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| CEK-01.1 | Encryption and key policy in use? | planned | CC5.3, CC6.1 | No written policy yet. |  |
| CEK-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| CEK-02.1 | Key roles assigned? | no | CC1.3, CC6.1 | Not done. |  |
| CEK-03.1 | Is stored and moving data encrypted by certified libraries? | partly | CC6.1, CC6.7 | Infrastructure written, not deployed. Database, cache, export bucket encrypted and TLS set. Certification of libraries not checked. | `infra/terraform/data.tf`, `infra/terraform/alb.tf` |
| CEK-04.1 | Standard algorithms suited to the data? | partly | CC6.1, CC6.7 | Infrastructure written, not deployed. AES-256 and TLS 1.2 or later. Mail is set to require TLS; a server without it gets nothing. | `services/core/src/voice/seal.ts`, `infra/terraform/alb.tf`, `infra/terraform/data.tf`, `infra/terraform/email.tf` |
| CEK-05.1 | Changes to cryptography go through change control? | planned | CC8.1 | A draft exists; not approved or in force. | `docs/security/policies/change-management.md` |
| CEK-06.1 | Their wider effects assessed? | no | CC8.1, CC9.1 | Not done. |  |
| CEK-07.1 | Cryptographic risk programme? | no | CC3.2 | Not done. |  |
| CEK-08.1 | Customers can manage their own keys? | no | CC6.1 | Not offered. |  |
| CEK-09.1 | Key management audited by risk and after events? | no | CC4.1 | Not done. |  |
| CEK-09.2 | Audited yearly or continuously? | no | CC4.1 | Not done. |  |
| CEK-10.1 | Keys made with accepted libraries? | partly | CC6.1 | The runtime's cryptography and AWS managed keys; how operators make secrets is only documented. | `services/core/src/voice/seal.ts`, `services/core/src/auth.ts` |
| CEK-11.1 | Each secret key has one purpose and is kept secret? | partly | CC6.1 | Infrastructure written, not deployed. The voiceprint key must differ from the signing key; secrets held in Secrets Manager. | `services/core/src/config.ts`, `infra/terraform/iam.tf` |
| CEK-12.1 | Keys rotated on a schedule? | planned | CC6.1 | Infrastructure written, not deployed. The database master password is managed by RDS; other keys are not rotated. | `infra/README.md` |
| CEK-13.1 | Keys revoked when compromised or no longer needed? | planned | CC6.1, CC6.3 | A draft exists; not approved or in force. Replacing the signing key signs everyone out. | `docs/security/policies/incident-response.md` |
| CEK-14.1 | Keys destroyed safely when unused? | no | CC6.5 | Not done. |  |
| CEK-15.1 | Keys held inactive before use? | no | CC6.1 | Not done. |  |
| CEK-16.1 | Key state changes approved and watched? | no | CC6.1 | Not done. |  |
| CEK-17.1 | Keys deactivated at expiry? | no | CC6.1 | Not done. |  |
| CEK-18.1 | Archived keys stored securely? | no | CC6.1 | Not done. |  |
| CEK-19.1 | Rules for using a compromised key to decrypt only? | no | CC6.1 | Not done. |  |
| CEK-20.1 | Risk of losing keys weighed against exposure? | no | CC9.1, A1.2 | Losing the voiceprint key makes voiceprints useless; no further assessment. |  |
| CEK-21.1 | All keys and their states tracked? | no | CC6.1 | Not done. |  |

## DCS Data centre and physical security

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| DCS-01.1 | Physical security policy in use? | planned | CC6.4 | No policy yet; the team has no premises or equipment process. |  |
| DCS-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| DCS-02.1 | Is off-premises kit disposed of safely? | planned | CC6.5 | No policy yet; the team has no premises or equipment process. |  |
| DCS-02.2 | Data destroyed beyond recovery when equipment is kept? | planned | CC6.5 | No policy yet; the team has no premises or equipment process. |  |
| DCS-02.3 | Disposal policy reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| DCS-03.1 | Rules for moving hardware, software or data off site? | planned | CC6.7 | No policy yet; the team has no premises or equipment process. |  |
| DCS-03.2 | Such moves need verifiable approval? | no | CC6.7 | Not done. |  |
| DCS-03.3 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| DCS-04.1 | Safe and secure workplaces policy? | planned | CC6.4 | No policy yet; the team has no premises or equipment process. |  |
| DCS-04.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| DCS-05.1 | Secure transport of physical media? | planned | CC6.7 | No policy yet; the team has no premises or equipment process. |  |
| DCS-05.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| DCS-06.1 | Assets classified by business risk? | planned | CC3.2, CC6.1 | Not done. |  |
| DCS-06.2 | Classification reviewed yearly? | no | CC3.4 | No review cycle exists yet. |  |
| DCS-07.1 | All assets at the provider's sites catalogued? | planned | CC6.1 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-07.2 | Catalogue reviewed yearly? | no | CC6.1 | No review cycle exists yet. |  |
| DCS-08.1 | Physical perimeters around systems and people? | planned | CC6.4 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-09.1 | Equipment identity used to authenticate connections? | planned | CC6.1, CC6.6 | Room devices use a serial, secret and revocable token; a device certificate is planned before sale. | `docs/DECISIONS.md` |
| DCS-10.1 | Only authorised people in secure areas? | planned | CC6.4 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-10.2 | Physical access records kept? | planned | CC6.4 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-11.1 | Surveillance at data centre entrances? | planned | CC6.4, CC7.2 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-12.1 | Data centre staff trained for intrusions? | planned | CC1.4, CC6.4 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-13.1 | Power and network cabling protected? | planned | CC6.4, A1.2 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-14.1 | Temperature and humidity controlled? | planned | A1.2 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-15.1 | Utilities secured and tested? | planned | A1.2 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-16.1 | Critical equipment away from environmental risk? | planned | A1.2 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-17.1 | Data centre security measured and reported? | planned | CC4.1, CC6.4 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DCS-18.1 | Measures for continuous data centre operation? | planned | A1.2 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |

## DSP Data security and privacy

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| DSP-01.1 | Data lifecycle protection policy in use? | planned | CC5.3, C1.1, P1.1 | Waits for legal review. Handling rules are written in the specification and privacy draft, not as an approved policy. | `docs/PRIVACY.md` |
| DSP-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| DSP-02.1 | Storage media disposed of so nothing can be recovered? | planned | CC6.5, C1.2 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| DSP-03.1 | Inventory of personal and sensitive data? | partly | CC6.1, C1.1, P3.1 | What is stored and for how long is listed in a draft; no formal inventory. | `docs/PRIVACY.md` |
| DSP-03.2 | Inventory reviewed yearly? | no | C1.1 | No review cycle exists yet. |  |
| DSP-04.1 | Data classified by sensitivity? | planned | C1.1 | Not done. |  |
| DSP-05.1 | Data flows documented? | partly | CC2.1, P6.1 | Described in the privacy draft and subprocessor list; no diagram, nothing deployed. | `docs/PRIVACY.md`, `docs/SUBPROCESSORS.md` |
| DSP-05.2 | Data flow documents reviewed on schedule? | no | CC2.1 | A check keeps the vendor table in step; no dated review. |  |
| DSP-06.1 | Data ownership and stewardship documented? | planned | CC1.3, P1.1 | Waits for legal review. Controller and processor roles are open. |  |
| DSP-06.2 | Reviewed yearly? | no | CC1.3 | No review cycle exists yet. |  |
| DSP-07.1 | Designed with security principles? | partly | CC5.2, CC8.1 | Least-privilege database role, row security, no audio stored. No outside assessment. | `services/core/test/storage.test.ts`, `AGENTS.md` |
| DSP-08.1 | Designed with privacy principles? | partly | CC5.2, P4.1 | Private by default, group counts need 3 people, no scores or emotion inference. No legal review. | `services/core/test/storage.test.ts`, `services/core/src/storage/insights.ts` |
| DSP-08.2 | Privacy settings default to what the law requires? | planned | P2.1, P4.1 | Waits for legal review. Sharing and voice recognition are off until a person agrees. |  |
| DSP-09.1 | Data protection impact assessment done? | planned | CC3.2, P4.1 | Waits for legal review. None done. |  |
| DSP-10.1 | Transfers of personal data protected and kept to lawful purpose? | planned | CC6.7, P6.1 | Waits for legal review. Several vendors process outside the company's region. | `docs/SUBPROCESSORS.md` |
| DSP-11.1 | Can people access, correct and delete their data? | partly | P5.1, P5.2 | Export and delete in the product. Export omits some data; closed accounts have no defined way to get a copy; no correction. | `services/core/test/datajobs.test.ts` |
| DSP-12.1 | Processing limited to lawful, declared purposes? | planned | P3.1, P4.1 | Waits for legal review. |  |
| DSP-13.1 | Rules for transfer to subprocessors? | planned | CC9.2, P6.4 | Waits for legal review. No agreement signed. | `docs/SUBPROCESSORS.md` |
| DSP-14.1 | Customers told of subprocessor access before it starts? | planned | P6.1, CC2.3 | Waits for legal review. A draft list exists. | `docs/SUBPROCESSORS.md` |
| DSP-15.1 | Approval before production data is used elsewhere? | planned | CC8.1, C1.1 | No production data exists. |  |
| DSP-16.1 | Retention and deletion follow law and business needs? | planned | C1.2, P4.2, P4.3 | Waits for legal review. Automatic purges are built and configurable. Database backups keep deleted data for 7 days. | `services/core/test/storage.test.ts`, `services/core/test/retention.test.ts`, `services/core/test/datajobs.test.ts` |
| DSP-17.1 | Sensitive data protected through its life? | partly | C1.1, CC6.1 | Row security, no audio stored, voiceprints encrypted. Disk encryption is written, not deployed. | `services/core/test/storage.test.ts`, `services/core/src/voice/seal.ts`, `infra/terraform/data.tf` |
| DSP-18.1 | Procedure for law enforcement requests, told to customers? | planned | P6.1, CC2.3 | Waits for legal review. None written. |  |
| DSP-19.1 | Physical data locations documented? | partly | CC2.1, C1.1 | Infrastructure written, not deployed. Vendor locations are listed from their pages, several not confirmed. No region is deployed. WorkOS and Nango process or host in the US. | `docs/SUBPROCESSORS.md`, `infra/terraform/residency-check.sh` |

## GRC Governance, risk and compliance

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| GRC-01.1 | Governance policies backed by leadership? | planned | CC1.1, CC5.3 | Three drafts with a proposed owner. | `docs/security/policies/access.md`, `docs/security/SOC2-GAPS.md` |
| GRC-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| GRC-02.1 | Enterprise risk management programme? | no | CC3.1, CC3.2, CC9.1 | Business risks are listed in the specification; no programme. |  |
| GRC-03.1 | All policies reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| GRC-04.1 | Policy exception process? | no | CC5.3 | Not done. |  |
| GRC-05.1 | Information security programme in place? | planned | CC1.1, CC5.1 | Not done. | `docs/security/SOC2-GAPS.md` |
| GRC-06.1 | Governance roles defined? | planned | CC1.3 | Only a proposed owner for drafts. | `docs/security/policies/access.md` |
| GRC-07.1 | Applicable laws and obligations identified? | planned | CC2.3, CC3.1 | Waits for legal review. A first list is in the specification. | `AGENTS.md` |
| GRC-07.2 | Reviewed yearly? | no | CC3.4 | No review cycle exists yet. |  |
| GRC-08.1 | Contact with interest groups? | no | CC2.3 | Not done. |  |

## HRS Human resources

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| HRS-01.1 | Background checks policy? | planned | CC1.4 | No people process written yet. Waits for legal review. |  |
| HRS-01.2 | Checks proportionate and lawful? | planned | CC1.4 | No people process written yet. Waits for legal review. |  |
| HRS-01.3 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| HRS-02.1 | Acceptable use policy for company assets? | planned | CC1.1, CC6.8 | No people process written yet. |  |
| HRS-02.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| HRS-03.1 | Clear desk and screen policy? | planned | CC6.4 | No people process written yet. |  |
| HRS-03.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| HRS-04.1 | Remote working protection policy? | planned | CC6.7 | No people process written yet. |  |
| HRS-04.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| HRS-05.1 | Leavers return assets? | planned | CC6.2, CC6.3 | No people process written yet. |  |
| HRS-06.1 | Responsibilities on role change or exit? | planned | CC1.4, CC6.3 | A draft exists; not approved or in force. Access removal only. | `docs/security/policies/access.md` |
| HRS-07.1 | Employment agreement before access? | planned | CC1.4 | No people process written yet. Waits for legal review. |  |
| HRS-08.1 | Agreements require following security policy? | planned | CC1.5 | No people process written yet. Waits for legal review. |  |
| HRS-09.1 | Security and privacy duties of staff communicated? | planned | CC1.3, CC2.2 | No people process written yet. |  |
| HRS-10.1 | Confidentiality agreements defined and reviewed? | planned | CC1.5, C1.1 | No people process written yet. Waits for legal review. |  |
| HRS-11.1 | Security awareness training? | planned | CC1.4, CC2.2 | No people process written yet. |  |
| HRS-11.2 | Regular training updates? | no | CC2.2 | Not done. |  |
| HRS-12.1 | Training for those who handle sensitive data? | planned | CC1.4, CC2.2 | No people process written yet. |  |
| HRS-12.2 | Updates on procedures for their role? | no | CC2.2 | Not done. |  |
| HRS-13.1 | Staff told of their compliance duties? | planned | CC1.5, CC2.2 | No people process written yet. |  |

## IAM Identity and access management

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| IAM-01.1 | Access policy in use? | planned | CC6.1, CC5.3 | A draft exists; not approved or in force. | `docs/security/policies/access.md` |
| IAM-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| IAM-02.1 | Credential management policy in use? | planned | CC6.1 | A draft exists; not approved or in force. The product has no passwords. | `docs/security/policies/access.md` |
| IAM-02.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| IAM-03.1 | Identities inventoried and reviewed? | planned | CC6.2, CC6.3 | Admins see their member list; no staff inventory or review. | `docs/security/policies/access.md` |
| IAM-04.1 | Separation of duties? | partly | CC1.3, CC6.3 | Migration owner and application database roles are separate. No separation among people. | `services/core/test/storage.test.ts` |
| IAM-05.1 | Least privilege? | partly | CC6.1, CC6.3 | Restricted database role and member roles are built; cloud task roles are written, not deployed. | `services/core/test/storage.test.ts`, `infra/terraform/iam.tf` |
| IAM-06.1 | Process to grant and record access? | planned | CC6.2 | Product member changes are audited; no process for staff. | `services/core/test/audit.test.ts`, `docs/security/policies/access.md` |
| IAM-07.1 | Access removed or changed promptly? | planned | CC6.3 | Deactivating a member ends product access (a running practice within 7 minutes); no staff process. | `docs/security/policies/access.md` |
| IAM-08.1 | Access reviewed at least yearly? | no | CC6.2, CC6.3 | Not done. |  |
| IAM-09.1 | Privileged roles segregated? | planned | CC6.3 | A draft exists; not approved or in force. | `docs/security/policies/access.md` |
| IAM-10.1 | Privileged access time-limited? | planned | CC6.3 | A draft exists; not approved or in force. | `docs/security/policies/access.md` |
| IAM-10.2 | Build-up of privileges prevented? | no | CC6.3 | Not done. |  |
| IAM-11.1 | Customers approve high-risk privileged access? | no | CC6.3 | Not offered. |  |
| IAM-12.1 | Actions traceable to one identity? | partly | CC6.1, CC7.2 | Admin actions are logged by user. Direct database access by operators is not recorded. | `services/core/test/audit.test.ts` |
| IAM-13.1 | Strong, multi-factor authentication? | planned | CC6.1, CC6.6 | Emailed one-time links or single sign-on; Ignis adds no second factor. A customer's identity-system administrator could sign in as a member: documented, the person is emailed, a contract ban waits for legal review (D-082). | `services/core/test/sso.test.ts`, `docs/security/policies/access.md` |
| IAM-13.2 | Certificates or equal strength for system identities? | partly | CC6.1 | Signed expiring tokens and webhook signatures; device certificates not yet. | `services/core/test/unit.test.ts`, `services/core/src/integrations/port.ts` |
| IAM-14.1 | Credentials managed securely? | partly | CC6.1 | Sign-in links stored as hashes; secrets in a secrets store that is written, not deployed. | `services/core/src/storage/auth.ts`, `infra/terraform/iam.tf` |
| IAM-15.1 | Access to data and functions checked for authorisation? | partly | CC6.1, CC6.3 | Checked in the backend and by database row security, tested with made-up data. No written process, no evaluation by an outside party. | `services/core/test/storage.test.ts`, `services/core/test/sso.test.ts` |

## IPY Interoperability and portability

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| IPY-01.1 | Policy for communication between interfaces? | planned | CC5.3 | No written policy yet. The interfaces themselves are specified. |  |
| IPY-01.2 | Policy for processing interoperability? | planned | CC5.3 | No written policy yet. |  |
| IPY-01.3 | Policy for application portability? | planned | CC5.3 | No written policy yet. |  |
| IPY-01.4 | Policy for data exchange and portability? | planned | CC5.3, C1.1 | No written policy yet. |  |
| IPY-01.5 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| IPY-02.1 | Can customers fetch their data through an interface? | partly | P5.1 | Each person can export their own data; admins can export the audit log. No company-wide export. | `services/core/test/datajobs.test.ts`, `services/core/test/audit.test.ts` |
| IPY-03.1 | Secure protocols for management, import and export? | partly | CC6.7 | Infrastructure written, not deployed. HTTPS and TLS only once a certificate is set. | `infra/terraform/alb.tf`, `infra/terraform/data.tf` |
| IPY-04.1 | Contract says what happens to data at termination (format, time, scope, deletion)? | planned | C1.2, CC2.3 | Waits for legal review. No contract written. |  |

## I&S Infrastructure security

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| I&S-01.1 | Infrastructure security policy in use? | planned | CC5.3, CC6.6 | No written policy yet. |  |
| I&S-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| I&S-02.1 | Capacity planned and watched? | no | A1.1 | One load test of the audio path only. |  |
| I&S-03.1 | Communication between services monitored? | partly | CC7.2 | Infrastructure written, not deployed. VPC flow logs and load balancer access logs capture traffic; no distributed tracing yet. | `infra/terraform/monitoring.tf`, `infra/terraform/alb.tf` |
| I&S-03.2 | Communication encrypted? | partly | CC6.7 | Infrastructure written, not deployed. TLS to the load balancer, database, cache and bucket. | `infra/terraform/alb.tf`, `infra/terraform/data.tf` |
| I&S-03.3 | Only authorised connections allowed? | partly | CC6.1, CC6.6 | Infrastructure written, not deployed. Private subnets and security groups; the cache has no password. | `infra/terraform/security.tf`, `infra/terraform/data.tf` |
| I&S-03.4 | Network settings reviewed yearly? | no | CC6.6 | No review cycle exists yet. |  |
| I&S-03.5 | Allowed services and ports justified in writing? | partly | CC6.6 | Infrastructure written, not deployed. Rules are in code with comments; no review record. | `infra/terraform/security.tf` |
| I&S-04.1 | Systems hardened to a baseline? | partly | CC6.8, CC7.1 | Infrastructure written, not deployed. Managed containers running as a non-root user; no formal baseline. | `infra/docker/Dockerfile` |
| I&S-05.1 | Production separated from non-production? | partly | CC8.1 | Infrastructure written, not deployed. Separate accounts and state per environment and region. | `infra/terraform/versions.tf` |
| I&S-05.2 | Production data cleaned before other use? | planned | C1.1, CC8.1 | No production data exists. |  |
| I&S-06.1 | Customers kept apart from each other? | partly | CC6.1, CC6.6 | Row security by company and region-bound tokens, tested; nothing deployed. | `services/core/test/storage.test.ts`, `services/core/test/region.test.ts` |
| I&S-07.1 | Encrypted channels when migrating into the cloud? | planned | CC6.7 | Nothing to migrate yet. |  |
| I&S-08.1 | High-risk environments identified? | no | CC3.2 | Not done. |  |
| I&S-09.1 | Protection, detection and response against network attacks? | partly | CC6.6, CC7.2 | Infrastructure written, not deployed. Private network; firewall rate limit on the region directory; VPC flow logs, access logs and security alarms are defined. | `infra/terraform/security.tf`, `infra/terraform/modules/directory/main.tf`, `infra/terraform/monitoring.tf` |

## LOG Logging and monitoring

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| LOG-01.1 | Logging policy in use? | planned | CC5.3, CC7.2 | No written policy yet. |  |
| LOG-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| LOG-02.1 | Audit logs secured and retained? | partly | CC7.2 | The application only adds to the product audit log; an hourly purge deletes entries older than the company's retention (12 to 84 months, set by its admin; shorter starts after 30 days). Infrastructure log retention is written, not deployed. | `services/core/test/audit.test.ts`, `services/core/test/retention.test.ts`, `infra/terraform/variables.tf` |
| LOG-03.1 | Security events identified and watched? | partly | CC7.2 | Infrastructure written, not deployed. CloudTrail security metric filters and alarms plus application log codes are defined; alarm_emails must be set before alerts fire. | `infra/terraform/monitoring.tf`, `infra/terraform/variables.tf` |
| LOG-03.2 | Alerts to responsible people? | partly | CC7.2, CC7.3 | Infrastructure written, not deployed. Operational and security alarms send to SNS tagged with alarm_owner and subscribed alarm_emails once set. | `infra/terraform/monitoring.tf`, `infra/terraform/variables.tf` |
| LOG-04.1 | Audit log access restricted and recorded? | partly | CC6.1, CC7.2 | Company admins only; reads of the log are not recorded. | `services/core/test/audit.test.ts` |
| LOG-05.1 | Logs correlated to find anomalies? | no | CC7.2, CC7.3 | Not done. |  |
| LOG-05.2 | Anomalies reviewed and acted on? | no | CC7.3, CC7.4 | Not done. |  |
| LOG-06.1 | Reliable time source? | planned | CC7.2 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| LOG-07.1 | Is it defined what gets logged? | partly | CC7.2 | Only listed fields are written, never user text. No wider logging standard. | `services/core/test/unit.test.ts` |
| LOG-07.2 | Scope reviewed yearly? | no | CC7.2 | No review cycle exists yet. |  |
| LOG-08.1 | Can customers find and remove sensitive data in logs? | no | C1.1 | Not offered. Logs are built to hold no user text. |  |
| LOG-09.1 | Audit records with security detail produced? | partly | CC7.2 | Infrastructure written, not deployed. Application admin, operator and directory-sync audit logs plus regional CloudTrail to S3 and CloudWatch. | `services/core/test/audit.test.ts`, `infra/terraform/monitoring.tf` |
| LOG-10.1 | Audit records protected from change? | partly | CC6.1, CC7.2 | The application cannot change or delete any single entry. An hourly purge deletes those older than the company's retention (12 to 84 months, set by its admin). A shorter retention takes effect 30 days after the change: until then the longest value of the last 30 days is used, and leaving the Enterprise plan does not shorten it. A database owner could change or delete any. | `services/core/test/audit.test.ts`, `services/core/test/retention.test.ts` |
| LOG-11.1 | Cryptographic operations monitored and reported? | no | CC7.2 | Not done. |  |
| LOG-12.1 | Key lifecycle events logged? | no | CC7.2 | Not done. |  |
| LOG-13.1 | Physical access logged? | planned | CC6.4, CC7.2 | Left to AWS as host; its audit reports have not been obtained or reviewed. |  |
| LOG-14.1 | Failures of monitoring reported? | partly | CC7.3 | Infrastructure written, not deployed. CloudTrail log-file validation is enabled and trail stop/delete/update events trigger an alarm. | `infra/terraform/monitoring.tf` |
| LOG-14.2 | Owners told at once? | no | CC7.3, CC7.4 | Not done. |  |

## SEF Security incidents, discovery and forensics

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| SEF-01.1 | Incident, e-discovery and forensics policy? | planned | CC7.3, CC5.3 | A draft exists; not approved or in force. Discovery and forensics are not covered. | `docs/security/policies/incident-response.md` |
| SEF-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| SEF-02.1 | Policy for timely incident handling? | planned | CC7.4 | A draft exists; not approved or in force. | `docs/security/policies/incident-response.md` |
| SEF-02.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| SEF-03.1 | Response plan with communication to customers and suppliers? | planned | CC2.3, CC7.4 | A draft exists; not approved or in force. Waits for legal review. | `docs/security/policies/incident-response.md` |
| SEF-04.1 | Plan effectiveness evaluated? | no | CC7.5 | Not done. |  |
| SEF-05.1 | Incident metrics tracked? | no | CC4.1, CC7.3 | Not done. |  |
| SEF-06.1 | Triage of security events? | planned | CC7.3 | A draft exists; not approved or in force. | `docs/security/policies/incident-response.md` |
| SEF-07.1 | Response by category and severity? | planned | CC7.4 | A draft exists; not approved or in force. | `docs/security/policies/incident-response.md` |
| SEF-07.2 | Reviewed and tested yearly? | no | CC7.5 | Not done. |  |
| SEF-08.1 | Breach notification procedure? | planned | CC7.4, P6.3, P6.6 | Waits for legal review. | `docs/security/policies/incident-response.md` |
| SEF-08.2 | Breaches reported as law and contract require? | planned | P6.6, CC2.3 | Waits for legal review. No service is running yet. | `docs/security/policies/incident-response.md` |
| SEF-09.1 | Secure store of incident records? | planned | CC7.3, P6.3 | A draft exists; not approved or in force. Store not chosen. | `docs/security/policies/incident-response.md` |
| SEF-09.2 | Records reviewed for causes and fixes? | planned | CC7.5 | A draft exists; not approved or in force. | `docs/security/policies/incident-response.md` |
| SEF-10.1 | Contacts for authorities kept? | planned | CC2.3 | Waits for legal review. |  |
| SEF-10.2 | Contacts reviewed yearly? | no | CC2.3 | No review cycle exists yet. |  |

## STA Supply chain, transparency and accountability

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| STA-01.1 | Supply chain risk policy in use? | planned | CC9.2, CC5.3 | No written policy yet. |  |
| STA-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| STA-02.1 | Policy for shared security responsibility? | planned | CC9.2 | No written policy yet. |  |
| STA-02.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| STA-03.1 | Shared responsibility applied along the supply chain? | no | CC9.2 | Not done. |  |
| STA-04.1 | Customers given shared responsibility guidance? | planned | CC2.3 | Waits for legal review. |  |
| STA-05.1 | Ownership of every cloud control mapped? | no | CC9.2 | Not done. |  |
| STA-06.1 | That mapping reviewed? | no | CC9.2 | Not done. |  |
| STA-07.1 | Our share of it operated and assessed? | no | CC4.1 | Not done. |  |
| STA-08.1 | Inventory of supply chain relationships? | partly | CC9.2 | Companies that would receive data, and build-time sources, are listed; none contracted. | `docs/SUBPROCESSORS.md` |
| STA-09.1 | Bill of materials for the service? | partly | CC8.1, CC9.2 | Locked dependency files and a record of additions; no generated bill of materials. | `.github/workflows/ci.yml`, `docs/DECISIONS.md` |
| STA-09.2 | Reviewed yearly? | no | CC9.2 | No review cycle exists yet. |  |
| STA-10.1 | Supplier risks reviewed periodically? | no | CC9.2, CC3.4 | Not done. |  |
| STA-11.1 | Customer contracts cover the expected security and privacy terms? | planned | CC2.3, CC9.2 | Waits for legal review. No contract written. |  |
| STA-12.1 | Supplier agreements reviewed yearly? | no | CC9.2 | No agreements exist. |  |
| STA-13.1 | Yearly internal assessment? | no | CC4.1 | Not done. |  |
| STA-14.1 | Suppliers required to meet our security and privacy requirements? | planned | CC9.2 | No written policy yet. |  |
| STA-15.1 | Suppliers' governance reviewed yearly? | no | CC9.2 | Not done. |  |
| STA-16.1 | Risk-based supplier security assessments? | planned | CC9.2 | Vendor pages on data handling were read; that is not an assessment. | `docs/security/SOC2-GAPS.md` |

## TVM Threats and vulnerabilities

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| TVM-01.1 | Vulnerability management policy in use? | planned | CC7.1, CC5.3 | No written policy yet. | `docs/security/SOC2-GAPS.md` |
| TVM-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| TVM-02.1 | Malware protection policy? | planned | CC6.8 | No written policy yet. |  |
| TVM-02.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| TVM-03.1 | Monthly vulnerability detection? | partly | CC7.1 | Infrastructure written, not deployed. CI runs weekly and per-PR dependency, container-image, and CodeQL scans uploading SARIF to GitHub Security; ECR image scan on push is written, not deployed; no triage SLA or review cycle yet. | `.github/workflows/security.yml`, `infra/terraform/ecs.tf` |
| TVM-04.1 | Threat analysis process? | no | CC3.2 | Not done. |  |
| TVM-04.2 | Threat models built? | no | CC3.2 | Not done. |  |
| TVM-05.1 | Detection signatures updated weekly? | no | CC7.1 | Not done. |  |
| TVM-06.1 | Updates for third-party libraries identified? | partly | CC7.1 | Versions are pinned; Dependabot checks npm, Cargo, Docker, Terraform, and GitHub Actions weekly and CI runs pnpm audit and Trivy. | `.github/dependabot.yml`, `.github/workflows/security.yml`, `docs/DECISIONS.md` |
| TVM-07.1 | Periodic independent penetration tests? | planned | CC4.1, CC7.1 | None done. A scope is drafted. | `docs/security/PENTEST-SCOPE.md` |
| TVM-08.1 | Scheduled and emergency response to vulnerabilities? | planned | CC7.1, CC7.4 | Fix times only proposed. | `docs/security/PENTEST-SCOPE.md` |
| TVM-09.1 | Fixes ranked by a recognised method? | planned | CC7.1 | Proposed in the test scope. | `docs/security/PENTEST-SCOPE.md` |
| TVM-10.1 | Threats prioritised by a recognised framework? | no | CC3.2 | Not done. |  |
| TVM-11.1 | Vulnerabilities tracked and reported? | no | CC2.3, CC7.1 | Not done. |  |
| TVM-12.1 | Vulnerability metrics reported? | no | CC4.1 | Not done. |  |

## UEM Endpoint management

| Id | Question (our words) | Answer | SOC 2 (proposed) | Note | Evidence |
|---|---|---|---|---|---|
| UEM-01.1 | Endpoint policy in use? | planned | CC6.8, CC5.3 | No written policy yet. Covers staff devices. |  |
| UEM-01.2 | Reviewed yearly? | no | CC5.3 | No review cycle exists yet. |  |
| UEM-02.1 | Approved software list for endpoints? | no | CC6.8 | Not done. |  |
| UEM-03.1 | Endpoint compatibility checked? | no | CC8.1 | Not done. |  |
| UEM-04.1 | Inventory of staff endpoints? | no | CC6.1 | Not done. |  |
| UEM-05.1 | Controls enforced on endpoints? | no | CC6.7, CC6.8 | Not done. |  |
| UEM-06.1 | Automatic screen lock? | planned | CC6.1 | No people process written yet. |  |
| UEM-07.1 | Endpoint changes under change control? | no | CC8.1 | Not done. |  |
| UEM-08.1 | Endpoint disks encrypted? | planned | CC6.1, CC6.7 | No people process written yet. |  |
| UEM-09.1 | Anti-malware on endpoints? | planned | CC6.8 | No people process written yet. |  |
| UEM-10.1 | Firewalls on endpoints? | planned | CC6.6 | No people process written yet. |  |
| UEM-11.1 | Data loss prevention on endpoints? | no | CC6.7 | Not done. |  |
| UEM-12.1 | Location of managed mobiles? | no | CC6.7 | Not done. |  |
| UEM-13.1 | Remote wipe of company data? | no | CC6.5, CC6.7 | Not done. |  |
| UEM-14.1 | Are outsiders' devices that reach our assets secured? | planned | CC6.7, CC9.2 | Waits for legal review. |  |
