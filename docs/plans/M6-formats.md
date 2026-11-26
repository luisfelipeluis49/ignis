# M6 request and reply formats (for approval, D-022)

All under `/v1`. Errors as in 13.5. Ids are UUIDs (D-011).

## Round 1: sign-in and your profile

```text
POST /auth/magic-link            { email }                → 202 {}   (same reply whether or not the email is known)
POST /auth/magic-link/exchange   { token }                → { token, expires_at }
GET  /me                         → { user_id, company_id, email, display_name, role,
                                     native_language, learning_language, team, notice_required }
PATCH /me                        { display_name?, native_language?, learning_language? } → as GET /me
```

- The two `/auth` requests are the only ones without a bearer token. The emailed link is single-use and expires after 15 minutes; requests are rate-limited (429).
- `PATCH /me` is new (13.5 only reads).

## Round 2: company administration (admin only unless noted)

```text
GET  /company/members            → { items: [{ user_id, email, display_name, role, team, status }], next_cursor }
POST /company/members            { email, display_name, role, native_language, learning_language, team? } → the member (201)
GET  /company/terms?status=      → { items: [Term], next_cursor }
POST /company/terms              { surface, language, kind, meaning, meaning_language, plain? } → Term (201)
POST /company/terms/{id}/approve → Term
POST /company/terms/import       CSV body (surface,language,kind,meaning,meaning_language,plain)
                                 → { imported, skipped: [{ line, reason }] }       (new)
POST /integrations/{provider}/connect → { redirect_url }      provider: google | microsoft | slack
GET  /company/settings           → CompanySettings                                 (new)
PUT  /company/settings           CompanySettings → CompanySettings                 (new)

Term            = { term_id, surface, language, kind, status, meaning, meaning_language, plain }
CompanySettings = { reports_enabled, notice_required, retention_days (0-90),
                    listener_help_enabled, listener_help_hours_cap (null = no cap) }
```

## Added after the plan review (D-043, D-039)

```text
PATCH  /company/members/{id}              { role?, status? } → the member            (admin; never remove the last admin)
POST   /company/terms/{id}/reject         → Term                                     (admin)
GET    /integrations                      → { items: [{ provider, status }] }        (admin)
DELETE /integrations/{provider}           → 204                                      (admin)
POST   /integrations/{provider}/connect   → { redirect_url }                         (admin; calendars: Enterprise only)
POST   /integrations/webhook              signature checked → 204                    (from the integration service)
POST   /me/integrations/{provider}/connect → { redirect_url }                        (google | microsoft)
GET    /me/integrations                   → { items: [{ provider, status }] }
DELETE /me/integrations/{provider}        → 204
```

Member `status` is `active` or `deactivated`. Integration `status` is `connected`, `pending` or `error`. Term `status` and `kind` are those of section 11.2. The webhook body is the integration service's own format, not defined here.
