# Access policy

> **DRAFT. Not approved, not in force. Proposed owner: Luís (D-098).** Nothing here has been carried out unless it says "built".

## Scope

Everyone who can reach Ignis source code, infrastructure, vendor accounts or customer data.

## Rules proposed

1. Access is given to a named person, for a stated reason, at the least level that does the work. No shared accounts.
2. Every account that can reach production, source code, DNS or a vendor console uses multi-factor authentication.
3. Staging and production are separate AWS accounts. Production access is separate from daily access and ends after a set time.
4. Nobody reads a person's sentences, words, reports or practice. An emergency that needs database access is approved by a second person, written down (who, why, what, when) and reported to the owner.
5. Secrets live in AWS Secrets Manager, never in code, tickets or chat. Each region has its own.
6. Access is reviewed every quarter, and removed the day a person leaves or changes role.
7. A register lists who has access to what.

## Product access, as built

- Members sign in by an emailed link (single use, 15 minutes) or, for Enterprise, single sign-on. Sign-in tokens last 12 hours. There is no "sign out everywhere"; deactivation is the only revocation.
- Roles: admin, member, guest. The backend and database row-level security enforce them.
- **Ignis adds no second factor** (D-082). A company's identity-system administrator could sign in as a member. The person is emailed on each single sign-on, and a contract ban is waiting for legal review.

## Open

- Who may hold production access, and who is the second approver.
- The register and the review calendar do not exist.
- No record is kept of direct database access.
