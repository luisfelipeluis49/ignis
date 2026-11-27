# Incident response policy and plan

> **DRAFT. Not approved, not in force, never exercised. Proposed owner: Luís (D-098).** Notification duties and times need legal review.

## What is an incident

Any event that may have exposed, changed or lost data; any unauthorised access; an outage of live help or sign-in; a vendor telling us of its own breach; product rules broken (for example one person's data shown to another, or audio stored).

## Severity proposed

| Level | Meaning | Start work |
|---|---|---|
| 1 | Personal data exposed or likely exposed | At once |
| 2 | A security control failed, no exposure known; or full outage | Same day |
| 3 | Minor or contained | Within 3 working days |

## Steps

1. **Report.** Anyone reports to the owner. A reporting address and an out-of-hours contact do not exist yet.
2. **Triage.** Name one incident lead. Set the level. Open a written record.
3. **Contain.** Revoke keys and tokens (rotating the session signing key signs everyone out), turn off an integration or a vendor by configuration, take a region offline if needed.
4. **Preserve.** Keep logs before they expire (30 days planned) and database backups before they expire (7 days).
5. **Tell.** Affected customers, authorities and vendors, as law and contract require (LGPD, GDPR and US state laws: **to be confirmed by counsel**).
6. **Recover** and verify.
7. **Review** within two weeks: cause, what was missed, actions with owners.

## Records

One record per incident: times, what happened, data and people affected, decisions, notices sent, actions.

## Open

- Contacts, on-call rota, alerting (none is set up), record store, notification templates, authority contacts.
- A yearly exercise.
