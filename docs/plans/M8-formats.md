# M8 formats (approved: D-069 to D-078)

All under `/v1`; ids are UUIDs; times RFC 3339.

```text
GET  /me/consents/shared_transcript   → { kind: "shared_transcript", granted, at|null, text_version|null,
                                          current_text_version }                           (D-083)
PUT  /me/consents/shared_transcript   { granted, text_version } → as GET | 409 stale_consent_text
GET  /me/meetings?cursor=             → { items: [{ meeting_id, title|null, started_at, ended_at,
                                          participants: [{ user_id, display_name }] }], next_cursor }
GET  /meetings/{id}/transcript?translate=pt-BR|en
     → { meeting_id, expires_at, lines: [{ segment_id, speaker: { user_id|null, label }, text, language, at,
          spans: [{ start, end, kind: "term"|"idiom"|"switch"|"culture", meaning, meaning_language }],
          translation|null }] }
     A line from someone not sharing has speaker.user_id null, text "" and no spans.

POST   /me/export {}                                  → 202 { job_id }
DELETE /me/data { confirm: "delete" }                  → 202 { job_id }
POST   /company/members/{id}/delete-data { confirm }   (admin) → 202 { job_id }
GET    /me/jobs/{id}  → { job_id, kind: "export"|"delete", status: "queued"|"running"|"done"|"failed",
                          created_at, finished_at|null, download_url|null, download_expires_at|null }
Export zip: profile.json, words.json, moments.json, reports.json, my_lines.json, shared_lines.json,
            practice.json, consents.json, feedback.json

GET /company/insights?days=30  (admin; 7–90)
    → { from, to, min_people: 3, suppressed, active_seats, meetings,
        needed_expressions: [{ expression, meaning, language, people, times }],
        mistakes: [{ kind, topic, people, times }],
        terms_explained: [{ expression, people, times }],
        learning_states: { DISCOVERED, ASSISTED, REINFORCED, USED_INDEPENDENTLY } | null,
        weekly: [{ week, meetings, active_seats }] }

GET /company/audit?cursor=&action=&from=&to=  (admin)
    → { items: [{ audit_event_id, at, actor: { kind: "user"|"operator"|"scim"|"system", user_id|null,
          display_name|null }, action, target: { type, id }, details }], next_cursor }
GET /company/audit/export?from=&to=           (admin, Enterprise) → CSV
actions: member.added, member.updated, member.deactivated, member.data_deleted, guest.added, term.added,
         term.approved, term.rejected, term.imported, settings.updated, integration.connected,
         integration.disconnected, room.created, room.updated, device.paired, device.revoked, sso.updated

POST /auth/sso/start { email }      → { redirect_url, flow_secret } | 404 sso_not_configured
POST /auth/sso/exchange { code, state, flow_secret } → as the magic-link exchange   (D-081)
GET  /company/sso  (admin)          → { status: "none"|"pending"|"active", required, domains: [] }
PUT  /company/sso  (admin)          { required } → as GET
POST /company/sso/portal-link {}    (admin) → { url }
POST /integrations/workos/webhook   signature checked → 204

Card.meaning_source: glossary | model | catalogue | null
```

Translation is only into `pt-BR` or `en`. `next_cursor` is null on the last page. `sso_not_configured` is also an error code.

## Added at the gate (D-091)

```text
GET /me/lines?cursor=   (guest only)
    → { items: [{ segment_id, session_id, meeting_id|null, at, text, language, expires_at }], next_cursor }
```
