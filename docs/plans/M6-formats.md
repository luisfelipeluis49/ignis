# M6 request and reply formats (for approval, D-022)

All under `/v1`. Errors as in 13.5. Ids are UUIDs (D-011).

## Round 1: sign-in and your profile

```text
POST /auth/magic-link            { email }                → 202 {}   (same reply whether or not the email is known)
POST /auth/magic-link/exchange   { token }                → { token, expires_at }
GET  /me                         → { user_id, company_id, email, display_name, role,
                                     native_language, learning_language, team }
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
