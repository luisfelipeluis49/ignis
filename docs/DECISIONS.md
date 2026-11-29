# Decisions

Numbered decisions, newest last. D-001 to D-005 are copied from `AGENTS.md` 20.1.

| Id | Date | Decision | Where |
|---|---|---|---|
| D-001 | 2026-11-24 | **No model vendor is fixed.** Each model task (judge, report, practice partner, offline labelling) is chosen by a bake-off on our own data when its milestone builds it; vendors may differ per task | 10.3 |
| D-002 | 2026-11-24 | **The backend is TypeScript**, on Node.js or Deno, chosen by a spike in M0 | 10.1 |
| D-003 | 2026-11-24 | **AWS** is the cloud | 10.10 |
| D-004 | 2026-11-24 | **Amazon RDS for PostgreSQL**, not Supabase: leaving Supabase later means unwinding its sign-in, storage and functions; RDS is plain Postgres | 10.10 |
| D-005 | 2026-11-24 | The 18-month plan in `AGENTS.md` 5.9 (base case ≈ US$575k ARR) is the team's working target | 5.9 |
| D-006 | 2026-11-25 | **The backend runs on Node.js 22 LTS** (spike inconclusive between Node and Deno, so the default). Libraries: `ws`, Fastify, Ajv, `pg`, `iovalkey`, `@discordjs/opus` (fallback `opus-decoder`), `onnxruntime-node`, Vitest. Conditions below | 10.1, `bench/runtime-spike/REPORT.md` |
| D-007 | 2026-11-25 | **The backend runs on Deno 2**, replacing the runtime in D-006. Decided by Luís after seeing the spike: for Deno's other qualities (TypeScript with no build step, built-in test, lint and format tools, permission sandbox), not speed; the spike found the two tied. Server: `Deno.serve`. Clients and `packages/contracts` stay on the pnpm workspace | 10.1, D-006 |
| D-008 | 2026-11-25 | **The backend runs on Bun**, replacing D-007 and the runtime in D-006. Decided by Luís from their own research (best fit for this use case). Bun was not measured with the M0 spike. `AGENTS.md` updated to 1.2 to match. Clients and `packages/contracts` stay on the pnpm workspace | 10.1, D-002 |
| D-009 | 2026-11-25 | **M1 signs in with minted development tokens** pasted into the app; no sign-in endpoints in M1. Email magic link arrives with M6, when users and members exist; its endpoints are defined by a contracts task then | 10.9, 13.5, 15 |
| D-010 | 2026-11-25 | **System-audio lines go to the session owner's own panel**, `user_id` null, labelled "Other speaker N", not stored. Reads 13.2's "speaker's own socket" as applying to people on Ignis (F2, M1) | 8.4, 8.5, 13.2 |
| D-011 | 2026-11-25 | **Ids are UUIDs** in the database and in real data; prefixed ids such as `usr_ana` in 13 are readable examples only. Section 11 stays as written | 11, 13 |
| D-012 | 2026-11-25 | **Reply formats** for `/me/words` and `/me/reports` (`{items, next_cursor}`; words keep `?state=`), `/me/reports/{id}` (`{report_id, session_id, created_at, body}`) and `/me/digest` (`{week, meetings, words_needed, moved:[{expression, language, from, to}], encouragement}`). No scores | 13.5 |
| D-013 | 2026-11-25 | **On the desktop only the microphone is the user.** Call audio never creates hints or saved words, except `not_understood`. The shared transcription of others' audio per meeting is the spec's 9.4 (M6) | 7.3, 8.5, 9.4 |
| D-014 | 2026-11-25 | **Opt-in voice recognition, room and desktop, built in M7.** People, including external guests, register beforehand (name, email) and opt in; the calendar supplies who was invited. Unrecognised voices are left out and never stored (they are still analysed momentarily). **Legal review before any real use** (changes 8.5; BIPA, LGPD, GDPR) | 8.1, 8.5, F15 |
| D-015 | 2026-11-25 | **A recognised guest's sentences are kept for them** (30 days), read on the website after email magic-link sign-in; an email link may be sent to them | 8.4, 10.9 |
| D-016 | 2026-11-25 | **Web transcript page, M8:** original text; hover on key words, culture-bound expressions, language switches and company terms shows the meaning, in English unless the reader switches translation on. Never shows hints or practice data | new feature |
| D-017 | 2026-11-25 | **Shared transcript, M8**, always on for registered, opted-in participants; readable by participants of that meeting, which may include managers who attended; deleted after 30 days; no audio recorded; no model training on audio; transcribed words may feed only that company's glossary, never other companies. Decided by Luís over the recommendation of per-meeting consent. Changes rule 3 (6.3), F2, 8.2, 8.4 and the "out of scope" list in 15 | 6.3, 8, 15 |
| D-018 | 2026-11-25 | **Deleting one's data, or withdrawing consent, removes one's lines** from every shared transcript | F16, 8 |
| D-019 | 2026-11-25 | After stop and at launch the app **fetches** reports and words; no always-open socket | 13.2, 13.5 |
| D-020 | 2026-11-25 | Down audio uses the same frame header; a **new event `ignis.speaking.ended`** marks the end or interruption of a spoken line (M5 contracts task) | 13.1, 13.2 |
| D-021 | 2026-11-25 | The load balancer routes practice streams straight to the `practice` service | 10.10 |
| D-022 | 2026-11-25 | Undefined request and reply formats are **drafted and approved per milestone**, when it starts | 13.5 |
| D-023 | 2026-11-25 | Domain and email sender are configuration with placeholders; development uses a fake sender. The team registers the domain before real use | 10.9 |
| D-024 | 2026-11-25 | **Nango (hosted)** behind an `IntegrationPort`, listed as a subprocessor; fake in development | 10.8, 20.2 |
| D-025 | 2026-11-25 | The room audio source is named `room` | 13.1 |
| D-026 | 2026-11-25 | Room device pairing issues a revocable token; a device certificate before selling; the printed code resolves to the room's current meeting | F15 |
| D-027 | 2026-11-25 | Phone cards are **pushed**, encrypted so Apple and Google cannot read them, and **shown on the lock screen** (chosen knowing others may see it) | 6.3, 8.3, F15 |
| D-028 | 2026-11-25 | Python is allowed but not settled for the room device: a Python / Rust / C++ study is written before M7 device code, and Luís chooses | 10.1, 20.2 |
| D-029 | 2026-11-25 | WorkOS for SSO and SCIM, behind a port, fake in development; no account yet | 10.9 |
| D-030 | 2026-11-25 | Pragmatics catalogue: model drafts marked unreviewed; a named team member approves each entry; unapproved entries are never shown | 7.6, F5 |
| D-031 | 2026-11-25 | Defaults, changeable: digest by UTC ISO week; storage disk encryption suffices for sentences; practice sentences kept 30 days; mandatory notice means the person ticks "I posted it"; Slack glossary reads admin-chosen channels; meetings grouped by calendar id and join code (fingerprint later); listener-help cap a setting, off, and non-users get nothing; the interpreter never speaks into a remote call; data export is a zip of JSON; stream error codes stay free strings | various |
| D-032 | 2026-11-25 | M5 formats: `POST /v1/me/practice` takes `{}` and replies `{session_id, stream_url}`; event `ignis.speaking.ended {reason, interrupted}` (reason as in `ignis.speaking`); "say asked words in my ear" is a local app setting, off by default | 13.2, 13.5, 7.11 |
| D-033 | 2026-11-25 | For asked words on the desktop the server **always sends the spoken audio** down the meeting socket; the app plays it only if "say asked words in my ear" is on, and keeps it out of call capture | 7.8, 7.11 |
| D-034 | 2026-11-25 | Spoken practice feedback is in the **person's own language**, quoting words and example sentences in the practised language | 7.5 |
| D-035 | 2026-11-26 | Practice connects on its own path, **`/v1/practice/stream`** (same host, auth and framing as `/v1/stream`), so the load balancer can route it (refines D-021) | 13.1 |
| D-036 | 2026-11-26 | Sign-in and profile formats: `POST /auth/magic-link`, `/auth/magic-link/exchange`, `GET /me`, `PATCH /me` (`docs/plans/M6-formats.md`); link single-use, 15 minutes; same reply for unknown emails | 13.5, 10.9 |
| D-037 | 2026-11-26 | Company administration formats: members, terms, approval, CSV import, integration connect, `GET/PUT /company/settings` (`docs/plans/M6-formats.md`) | 13.5 |
| D-038 | 2026-11-26 | Grouped users: another user's lines are **not** shown in your private panel (until the M8 shared transcript); listener cards are still delivered | 9.4, 13.2 |
| D-039 | 2026-11-26 | **Each person connects their own calendar** (`/me/integrations/…`); **Enterprise** companies may also connect a shared team calendar (admin). A meeting is yours if you are invited in either | 10.8, F1 |
| D-040 | 2026-11-26 | A company and its first admin are created with an operator script | 10.9 |
| D-041 | 2026-11-26 | One email belongs to one company | 11.1 |
| D-042 | 2026-11-26 | Listener-help cap (off by default): hours per person per calendar month; when several users share a meeting, its time is **split between them** (a new counter table) | 5.3, 11 |
| D-043 | 2026-11-26 | Added requests: `PATCH /company/members/{id}` (role, status; never remove the last admin), `POST /company/terms/{id}/reject`, `GET /integrations`, `DELETE /integrations/{provider}`, `POST /integrations/webhook` (signature checked), `POST/GET/DELETE /me/integrations/…`. Admin and CSV terms are approved at once; Slack terms are proposed | 13.5 |
| D-044 | 2026-11-26 | **No server sign-in page.** The emailed link opens the web app, which asks for a click and then calls `POST /auth/magic-link/exchange`; the desktop receives the session code from there | 10.9, D-036 |
| D-045 | 2026-11-26 | Cards gain **`meaning_source`: `glossary` \| `model` \| null** (null when not a listener explanation), so screens can mark model-written meanings (7.6) | 13.3 |
| D-046 | 2026-11-26 | `GET /me` (and `PATCH /me` reply) gains **`notice_required`**, from the company setting, so the app asks for the "I posted it" tick before Start | 13.5, F1 |
| D-047 | 2026-11-26 | **Verified company domains:** a company records its email domains when created; admins may add only addresses on them; other addresses (contractors) are added with the operator script | 10.9, D-041 |
| D-048 | 2026-11-26 | **One gateway instance during pilots** (10.10 says two or more); route by meeting before scaling | 10.10, 9.4 |
| D-049 | 2026-11-26 | **The room device service is Rust; Python only off-device** to train the wake phrase. If Rust cannot run the model well on real hardware, a Python wake-word process is added. 20.2 #18: Python in `bench/` and tooling | 10.1, `docs/studies/room-device-language.md` |
| D-050 | 2026-11-26 | Mute: a switch cuts power to the array (spec 8.3); the status ring is driven by the Pi, with a sense line telling mute from fault | 8.3, 10.6 |
| D-051 | 2026-11-26 | Room speaker audio is played through the array (for its echo cancellation); the ring's light count is configuration; hardware bring-up confirms | 10.6, 7.11 |
| D-052 | 2026-11-26 | M7 phone is a **web page** (`apps/web`) while open; native app and push (D-027) follow once accounts and a Mac exist | 6.1, 15 |
| D-053 | 2026-11-26 | Join: the printed code is the room's stable `join_code`; `POST /rooms/{join_code}/join {}` → `{session_id, stream_url, meeting_id, profile}`, 409 `no_active_meeting`; signed-in users | 13.5 |
| D-054 | 2026-11-26 | New role **`guest`** (reads only their own 30-day lines, manages their voice consent); `POST /company/guests` by any member, any email domain | 13.4, D-047 |
| D-055 | 2026-11-26 | Voice enrolment: `GET/POST/DELETE /me/voiceprint`; session mode `voice_enrol`; only the embedding is kept; consents table with text version and withdrawal | 8.1, 13.4 |
| D-056 | 2026-11-26 | Recognised voices in desktop call audio: their lines are kept for that person only; never cards or words from call audio | D-013, D-015 |
| D-057 | 2026-11-26 | Voice recognition is off outside development until the legal review | D-014 |
| D-058 | 2026-11-26 | Room profile, interpreter permission and greeting set by admins (`PATCH /rooms/{id}`); organiser changes later | 6.2 |
| D-059 | 2026-11-26 | Interpreter mode (F8) in M7 is **room only**; the desktop card version later | F8 |
| D-060 | 2026-11-26 | Room invitees come from the calendars of the people who joined | 8.5 |
| D-061 | 2026-11-26 | M7 technical choices: `rooms` table; device serial+secret with admin pairing code, revocable device tokens (`DELETE /devices/{id}`); device `POST /sessions` reply adds `meeting_id` and `profile`; seat by "This is me" (`seat.claim`, `seat.state`); source `room`; `POST/GET /rooms`, `POST /devices/room/pair`, `POST /devices/room/token`; the audio crate moves to `crates/ignis-capture`; open ECAPA voice model on our server after a licence check; wake phrase is button-only until a hardware test | 11, 13, 12 |
| D-062 | 2026-11-26 | The room ring shows a **faint waiting light** while the device listens locally for the wake phrase; off means not listening at all | 8.3, 6.2 |
| D-063 | 2026-11-26 | Web clients authenticate the stream socket with `Sec-WebSocket-Protocol: ignis.v1, ignis.token.<token>`; the server replies `ignis.v1`. Desktop and room keep the `Authorization` header | 13.1 |
| D-064 | 2026-11-26 | The voice model is chosen with the legal review; a stand-in meanwhile, recognition off | 8.5, D-014 |
| D-065 | 2026-11-26 | Deleting a voiceprint (withdrawing voice consent) also deletes the lines attributed by recognising that voice | D-018, 8.4 |
| D-066 | 2026-11-26 | A guest invitation never reserves an email: when the owning company (verified domain) adds the person, the guest account is closed and its guest data deleted | D-041, D-047, D-054 |
| D-067 | 2026-11-26 | A phone joining a room is **admitted by a press of the room button** within 30 s: the device is told `join.requested {count}` and answers `join.accept`; otherwise 403 | 13, D-053 |
| D-068 | 2026-11-26 | Room button while a phone is waiting: **short press admits, holding 2 s stops**; with nothing waiting, a press behaves as before | D-067, F1 |
| D-069 | 2026-11-26 | Shared transcript: one-time, revocable consent per person; lines only from opted-in users' own microphones; others shown as "Someone not on Ignis spoke" with no text; recognised voices later | D-017 |
| D-070 | 2026-11-26 | Readable only by opted-in people whose own session was in the meeting (`GET /me/meetings`, `GET /meetings/{id}/transcript`, `PUT /me/consents/shared_transcript`) | D-017 |
| D-071 | 2026-11-26 | Live panels unchanged; the shared transcript is read on the web after the meeting | D-038 |
| D-072 | 2026-11-26 | Shared lines kept for the shorter of company retention and 30 days; retention 0 means no shared transcript | 8.4 |
| D-073 | 2026-11-26 | `DELETE /me/data` removes personal data (shared lines too), account stays; admins may delete a member's data, never export or read it; export/delete jobs per `docs/plans/M8-formats.md` | F16 |
| D-074 | 2026-11-26 | Team view strict: hidden under 3 active people; every figure needs 3; no team filter | F14 |
| D-075 | 2026-11-26 | Audit log records admin, operator and SCIM actions only | F16 |
| D-076 | 2026-11-26 | Pragmatics catalogue is a reviewed file in the repository (proposed approvers Tasnim and Matheus); `meaning_source` gains `catalogue` | F5, D-030, D-045 |
| D-077 | 2026-11-26 | SSO Enterprise only; a company may require it (magic links off for its domains); SCIM creates and deactivates; roles stay in Ignis | 10.9 |
| D-078 | 2026-11-26 | M8 technical defaults: hover spans computed at save; translation on demand, cached with the transcript; export via 24 h presigned link and email, jobs kept 7 days; aggregates keep anonymous counts after deletion; insights 7–90 days; audit 24 months; misreading alerts to listeners with another native language; error codes `confirm_required`, `job_not_found`, `sso_required`, `insufficient_people` | various |
| D-079 | 2026-11-26 | The team view is built from **whole ISO weeks frozen a day after they end**; ranges sum those cells, so no range comparison isolates a person; lag up to ~8 days and conservative counts accepted | F14, D-074 |
| D-080 | 2026-11-26 | Guests may export and delete their own data (nothing else opens to them) | D-054, D-073 |
| D-081 | 2026-11-26 | SSO sign-in is bound to the browser that started it, enforced by the server: the start reply gains `flow_secret`, the exchange request gains `state` and `flow_secret`; single use | 13.5, D-029, D-077 |
| D-082 | 2026-11-26 | An identity-provider admin being able to sign in as a member is documented (privacy page, security answers, contractual ban for legal review) and the person is emailed on each SSO sign-in; no second factor for pilots | 6.3 rule 3, 8, D-029 |
| D-083 | 2026-11-27 | Shared-transcript consent can be read (`GET /me/consents/shared_transcript`) and carries the wording version; the `PUT` sends the version the person saw and a stale one is refused (409 `stale_consent_text`) | 13.5, D-016, D-069 |
| D-084 | 2026-11-27 | A person reads a meeting's shared transcript only if they had shared-transcript consent on when the meeting ended; opting in later applies to later meetings | D-016, D-069 |
| D-085 | 2026-11-27 | Until echo cancellation works on Windows, the server keeps no sentences from Windows clients (no stored lines, no quoted sentences in reports, no shared lines); live help still works | 8.4, 10.4 |
| D-086 | 2026-11-27 | The team view also hides any figure that covers all, or all but one, of the people active in that period | 6.4 F14, 8.2 |
| D-087 | 2026-11-27 | The meeting chat notice adapts: when the person shares, it says their words are shared as text with attendees who also share, and drops "private"; wording needs legal review | 6.4 F1, 8.3 |
| D-088 | 2026-11-27 | With sentence retention 0, reports quote none of the person's sentences and word moments do not store what was heard | 8.4, 7.7 |
| D-089 | 2026-11-27 | A deactivated member may sign in by email link only to export and delete their own data | D-080, 8.4 |
| D-090 | 2026-11-27 | Session, meeting, attendance and listener-help records are deleted 12 months after the session ends, and unused devices after 12 months; anonymous weekly counts remain | 8.4, 11 |
| D-091 | 2026-11-27 | Build the guest reading page of D-015: `GET /me/lines` (a guest's own kept sentences, newest first) and a web page | 13.5, D-015, D-054 |
| D-092 | 2026-11-27 | A deactivated member's data-only sign-in allows deletion only, not export; copies are requested from Ignis or the company with identity checked | D-089, D-073 |
| D-093 | 2026-11-27 | Data residency means stored data stays in the company's region; each vendor's processing location is listed in the subprocessor list | 5.1, 8 |
| D-094 | 2026-11-27 | M9 builds for any region (tests: `sa-east-1` and `us-east-1`); a region is deployed only when a customer asks | 10.1, 15, 20.2 |
| D-095 | 2026-11-27 | A small global region directory (email domain to region, no personal data) lets one client build reach the right region | 9, 13.5 |
| D-096 | 2026-11-27 | Companies may set report retention (0-12 months) and audit retention (12-84 months), besides sentence retention | 5.1, 8.4 |
| D-097 | 2026-11-27 | The security answer sheet follows CSA CAIQ v4 question ids, in our own short wording, mapped to SOC 2 criteria | 15 M9 |
| D-098 | 2026-11-27 | Draft security policies name Luís as proposed owner; no SOC 2 tool is chosen yet | 15 M9, 20.2 |
| D-099 | 2026-11-27 | M9 formats approved (`docs/plans/M9-formats.md`): directory request, two retention settings (Enterprise only), 403 `wrong_region` | 13.5 |
| D-100 | 2026-11-27 | IgnisTalks is the company; Ignis is the product being built. Brand guide and files in `docs/design/` apply: product text says Ignis, company identity (logo, icons) is IgnisTalks; the spoken name stays Ignis | 1, docs/design |
| D-101 | 2026-11-27 | An Electron desktop app for Linux only is to be added to the backlog, not started now; this reopens the Electron rejection in 10.1 for Linux only | 10.1, 6.1 |
| D-102 | 2026-11-27 | Shortening audit-log retention takes effect 30 days after the change; lengthening takes effect at once | 8.4, D-096 |
| D-103 | 2026-11-28 | ElevenLabs (Starter plan, bought by Luís) will be used for the MVP, in development mode only. This does not choose the speech engine of M2: that stays with the benchmark | 10.2, 7.11 |
| D-104 | 2026-11-28 | The MVP uses Deepgram for speech recognition; ElevenLabs (D-103) is a fallback only. The M2 engine choice still waits for the benchmark | 10.2 |
| D-105 | 2026-11-28 | The MVP demo (2026-12-02) runs locally until everything works; cloud hosting only if time remains. A move from AWS to GCP is a backlog item to assess, and D-003 stands until a new decision | 10.10, 20.1 |
| D-106 | 2026-11-28 | Audio bake-off benchmarks `elevenlabs:scribe_v3_live` only (`scribe_v2_realtime` dropped; keeps benchmark at five engines within the US$20 cap) | 10.2, 16.1, #15 |
| D-107 | 2026-11-28 | Model vendor retention and training terms verified (2026-11-28) for Anthropic, OpenAI, and Google Gemini Paid Services; commercial customer rollout requires contracted ZDR/DPA (evaluate upcoming Gemini 4 Helium once launched) | 8.2, 8.4, 10.3, #17 |
| D-108 | 2026-11-28 | Provisional dev judge: `google:gemini-3.5-flash-lite` over `google:gemini-3.6-flash` (full multi-vendor bake-off and upcoming Gemini 4 Helium remain open in #16) | 10.3, 16.2, #16 |
| D-109 | 2026-11-28 | ASR vendor retention, training, and ZDR terms verified (2026-11-28) for Soniox, Gladia, AssemblyAI, and ElevenLabs; commercial rollout requires contracted ZDR, signed DPA, and regional enforcement | 8.2, 8.4, 10.2, #13 |
| D-110 | 2026-11-28 | Add `POST /v1/auth/sign-out` (204 No Content) with single-token `jti` revocation in Valkey (TTL = remaining token lifetime) | 13.5, #92 |
| D-111 | 2026-11-28 | Add `candidates` (2–3 `{expression, meaning}` options) to the judge output schema, `JudgeResult`, `parseJudge`, `decide()`, and `judge.v2.md` for `trails_off`, `talks_around`, `restarts`, and `says_unknown` (extends `AGENTS.md` 13.3 by human decision) | 7.2, 13.3, #21 |
| D-112 | 2026-11-28 | **Replace placeholder desktop app identifier `com.ignis.desktop` with `com.ignistalks.ignis`** (aligned with `D-100`: IgnisTalks company, Ignis product), pending Luís's domain ownership confirmation before signing/notarization | 10.1, `docs/STATUS.md`, #5 |
| D-113 | 2026-11-28 | Lock `practice` per-task cap at `MAX_SESSIONS = 10` (`MAX_WAITING_CALLS = 20`) in `services/core/src/practice/voice.ts`, and size `practice` containers at `1 vCPU / 1 GiB` (GCP) or `1024` CPU / `2048 MiB` (ECS Fargate) (`2 vCPU / 2 GiB` GCP or `2048 / 4096 MiB` Fargate if ever raised to `20`; `0.5 vCPU` / `512` is capped at `5` sessions). IaC edits deferred to `#109` | 10.5, 10.10, #30 |
| D-114 | 2026-11-28 | **Stay on AWS (Option A): reaffirm D-003 (AWS) and D-004 (Amazon RDS PostgreSQL) and decline full GCP migration** after Phase 1 assessment (`docs/plans/gcp-migration-assessment.md`); keep Dec 2 MVP local (`D-105`) and apply AWS Activate credits for staging/pilots | 10.10, 20.1, #109 |
| D-115 | 2026-11-28 | **Defer Soniox from M2 audio benchmark**: remove `soniox` from `--engine all` and drop the Soniox requirement from `#11`/`#12` (US$100 minimum prepaid deposit exceeds the US$20 build cap); M2 benchmarks the 4 working engines (`deepgram`, `gladia`, `elevenlabs:scribe_v3_live`, `assemblyai`) | 10.2, 16.1, #11 |
| D-116 | 2026-11-29 | Close `D-006` conditions 4–5 with measured Bun M9 gateway load (`bench/reports/2026-11-29-gateway-load-tls-vendor.md`): target **`100` concurrent streams** (`150` burst ceiling) per `1 vCPU / 2 GiB` gateway task; `opus-decoder` WASM throws `RangeError: Out of memory` above ~`210` decoders in `2 GiB` (`300`-stream run crashed at `210` sessions) | 10.1, `D-006`, #8 |

**D-006 conditions** (from the Advisor review). Under D-008, condition 1 no longer applies. Conditions 2 and 3 stand; conditions 4 and 5 are closed by `D-113` (`onnxruntime-node` in M5) and `D-116` (Opus decode, TLS, outbound vendor streams, and >200-stream ceiling on Bun).
1. Node 22 reaches end of life on 2027-04-30. Before then, rerun the spike on the next LTS line and move to it (a human decision).
2. Smart Turn takes about 81 ms per call: in `practice` it runs off the main thread (M5).
3. Row-level security (M6): every query runs inside a transaction with `set_config(..., true)`, never session-level on pooled connections. An unset company raises error 22P02 (fails closed) unless the policy uses `nullif(...)`.
4. `@discordjs/opus` ships a prebuild only for Node 22's ABI. Another Node major, ARM or another glibc needs a source build or the WASM fallback (M1).
5. Not measured and due in M1: TLS sockets, outbound vendor streams, more than 200 streams.

## Provisional defaults (not decisions)

Values used so that development can proceed while a question in `AGENTS.md` 20.2 is open. Changing one needs no decision entry; making one final does.

| Open item (20.2) | Provisional default | Where it is set |
|---|---|---|
| 1 Speech recognition engine | `fake` | `IGNIS_ASR_ENGINE` |
| 2 Speech synthesis engine | `fake` | `IGNIS_TTS_ENGINE` |
| 3 Model per task | fake model adapter | `IGNIS_*_MODEL` |
| 5 First AWS region | `sa-east-1` | `AWS_REGION` |

## Dependencies added

One line per new dependency, service or build step (`AGENTS.md` 17.7).

| Date | Dependency | Version | Why |
|---|---|---|---|
| 2026-11-24 | pnpm (via corepack) | 11.29.0 | workspace; corepack could not launch 12.x |
| 2026-11-24 | TypeScript | 7.0.2 | type-check |
| 2026-11-24 | Biome | 2.6.8 | lint and format |
| 2026-11-24 | Vitest (+ vite 8.3.8) | 5.1.1 | tests for contracts and client packages |
| 2026-11-24 | ajv, ajv-formats | 8.20.0, 3.0.1 | contract validators. Needs CSP `unsafe-eval` in browser clients as built (revisit in M1: precompiled validators) |
| 2026-11-24 | json-schema-to-typescript | 16.0.0 | generated contract types |
| 2026-11-24 | @types/node | 22.20.5 | types |
| 2026-11-24 | Images `pgvector/pgvector:pg17`, `valkey/valkey:8.1` | pg 17, Valkey 8.1 | local services |
| 2026-11-24 | `hashicorp/terraform` image, provider `hashicorp/aws` | 1.17.2, 6.74.0 | validate and mocked tests only; nothing applied |
| 2026-11-24 | Compose-only variables `IGNIS_PG_PORT`, `IGNIS_VALKEY_PORT` | — | change local host ports (not in section 14) |

Backend on Bun (after D-008):

| Date | Dependency | Version | Why |
|---|---|---|---|
| 2026-11-25 | Bun (npm `bun`, only its install script approved), `oven/bun` image | 1.4.5 | backend runtime, test runner |
| 2026-11-25 | `@types/bun` | 1.4.5 | types |
| 2026-11-25 | `pg`, `iovalkey`, `@types/pg` | 8.23.1, 0.4.0, 8.23.1 | Postgres and Valkey clients |
| 2026-11-25 | Variables outside section 14: `PORT`, `HOST`, `IGNIS_API_URL`, `IGNIS_SAY_TIMEOUT_MS`, `DO_NOT_TRACK` | — | server binding, dev scripts, Bun telemetry off |

`ws`, `fastify` and Vitest in `services/core`, listed under D-006, were removed with D-008.
| 2026-11-25 | Build-only images and actions: `node:22.23.5-slim`, `actions/checkout` v7.0.1 and `actions/setup-node` v7.1.0 (pinned by commit), `rhysd/actionlint` 1.7.12, runner `ubuntu-24.04`; `NODE_ENV=production` in the image (outside section 14) | — | Docker build and CI |

## Provisional behaviour, awaiting a human (M0)

1. **One socket per session:** a new socket replaces the old one, which is closed with code 4001. Not in 13.1.
2. **Stream error codes** (free strings in the contracts, but clients will depend on them): `already_started`, `asr_unavailable`, `bad_body`, `bad_request`, `conflict`, `forbidden`, `internal`, `too_many_sessions`, `invalid_body`, `invalid_event`, `invalid_frame`, `invalid_message`, `not_active`, `not_found`, `not_ready`, `unauthorized`.
3. **Session limits** (constants, not in section 14): 5 live sessions per company and user, then 429; stopped sessions kept 60 s (at most 5 per user); sessions with no socket evicted after 5 minutes, including dropped connections, which then answer 404 (matters for client reconnect in M1).

## Provisional, M1 (not decisions)

- Binary frames (13.1 is silent): sequence unsigned big-endian, per source per session, continuing across reconnects; duplicates and older numbers dropped; gaps concealed; one socket per session.
- macOS system audio is our own Core Audio process tap (10.4, minimum 14.2); `cpal` loopback was dropped because it cannot capture from devices that also have inputs, such as most headsets. Never linked or run.
- Opus decoding on the gateway: `opus-decoder` (WASM).

| Date | Dependency | Version | Why |
|---|---|---|---|
| 2026-11-25 | `serde`; dev-only `typify`, `schemars`, `serde_json`, `syn`, `prettyplease`; build step: `generate`/`check:generated` need cargo | 1.0.229; 0.10.1, 0.8.22, 1.0.154, 2.0.119, 0.2.37 | Rust contract types from the same JSON Schema |
| 2026-11-25 | `react`, `react-dom`, `@types/react`, `@types/react-dom`, `@tauri-apps/api`, `jsdom` | 19.3.1, 19.3.1, 19.3.0, 19.3.0, 2.12.5, 26.1.0 | desktop UI and its tests |
| 2026-11-25 | `opus-decoder` (WASM; pulls `@wasm-audio-decoders/common`, `simple-yenc`, `@eshaz/web-worker`); dev-only `opusscript` | 0.7.12; 0.1.1 | gateway Opus decoding on Bun (verified to decode; load not yet measured: D-006 condition 4) |
| 2026-11-25 | Capture library: `cpal` 0.18.2, `webrtc-audio-processing` 2.1.0 (bundled), `ort` 2.0.0-rc.15, Silero VAD v6.2.1 model (2.3 MB, committed), `opus` 0.4.0, `rubato` 5.1.0, `tokio` 1.54.1, `tokio-tungstenite` 0.30.0, `reqwest` 0.13.5, `rustls` 0.23.46, `futures-util` 0.3.34, `serde_json` 1.0.154, `hound` 3.5.1 (dev), `windows` 0.62.2, `objc2-core-audio` / `objc2-foundation` 0.3.2; image `rust:1.92-trixie`. **The build downloads prebuilt ONNX Runtime (from pyke) and Abseil** | — | desktop capture; review the downloaded binaries before any release |

Provisional, M1 capture: `session.stop.reason` values sent are `call_ended`, `app_closing`, `error` besides `user`; `vad.at_ms` counts from capture start.
| 2026-11-25 | Desktop shell: `tauri`, `tauri-build`, `@tauri-apps/cli`, `keyring`, `url`; check-image packages for webkit2gtk-4.1, appindicator, rsvg, ssl, xdo, dbus, xvfb | 2.12.7, 2.7.6, 2.12.6, 4.2.0, 2.5.9 | Tauri 2 app. Originally used placeholder `com.ignis.desktop`; updated to `com.ignistalks.ignis` in D-112 |
- Deepgram `endpointing=100` is hard-coded and may cut sentences at short pauses; decide in M2.
- Mic transcript lines use the user id as `label` until display names exist (M6).
- ASR default: `fake` is allowed only when `IGNIS_ENV=dev`; staging uses `deepgram`.

| Date | Dependency | Version | Why |
|---|---|---|---|
| 2026-11-25 | `objc2`, `objc2-core-audio`, `objc2-core-audio-types`, `objc2-core-foundation`, `objc2-foundation` | 0.6.2, 0.3.2 | macOS process tap |
| 2026-11-25 | CI runners `macos-15`, `windows-2025`; Rust 1.92; Homebrew `meson`, `ninja`; jobs `desktop-linux`, `desktop-macos`, `desktop-windows` | — | never run |
| 2026-11-25 | Load result, Bun: 200 mic streams, 1 CPU / 2 GB, 5 min, fake recogniser: latency p50 0.41, p95 0.73, p99 4.46 ms; memory median 313, peak 572 MiB; no drops (`bench/gateway-load/results/`). Satisfies the `AGENTS.md` 10.1 M1 load check; it is not a comparison with Node or Deno | — | D-008, D-006 conditions 4 and 5 |
| 2026-11-25 | Variables `IGNIS_ELEVENLABS_MODEL`, `IGNIS_ELEVENLABS_ZERO_RETENTION`, `IGNIS_ASSEMBLYAI_MODEL` (keys as in section 14); defaults `stt-rt-v6` (Soniox), `solaria-1`, `scribe_v2_realtime`, `universal-3-6-pro`; no new dependency for the four adapters | — | M2 adapters. Staging and prod still accept only `deepgram` until an engine is chosen |
| 2026-11-25 | Package `@ignis/bench-audio` (dev only: `bun`, `@types/bun`, `typescript`, as already pinned); CI steps: reject committed benchmark audio and labels, run benchmark tests | — | M2 audio benchmark. Reports go to `bench/reports/`; provisional thresholds: neighbour accuracy ≥ 80%, false switches ≤ 5%, ≥ 10 recordings |

M2 benchmark: variable `IGNIS_BENCH_LEDGER` (live-spend ledger, default `~/.ignis/bench-audio-spend.json`); the bench gives every engine the same finalisation timing (500 ms idle, 2000 ms cap).

M3 desktop cards (provisional): card lifetime is `expires_at` minus the envelope `at`, counted from receipt (tolerates clock skew); at most 3 cards; `listener_explain` and `misread_alert` are ignored until M6/M8; feedback is best-effort and dropped while reconnecting or stopping; local shell command `send_feedback` and three `ignis://` events; macOS `acceptFirstMouse` on. Focus safety (cards not taking focus from the call app) is inferred from source, never run.
| 2026-11-25 | Package `@ignis/bench-fixtures` (dev only; run by CI) | — | frozen, synthetic M3 fixtures with a held-out split |

M3 models: `IGNIS_JUDGE_MODEL=fake:<file>` selects a scripted fake (dev); live model tests need the key plus `IGNIS_LIVE_<VENDOR>_MODEL`; no new dependency (plain fetch). Gate defaults: confidence threshold 0.5; serious talk is held by a small cue list.
| 2026-11-25 | Package `@ignis/bench-text` (dev only, pinned bun/types/typescript); CI text benchmark; `scripts/bench.sh` defaults to `text`; baseline prompt `bench/text/prompts/baseline.v1.md`; audio spend ledger shared | — | M3 text benchmark and bake-off runner. Adapters do not stream, so latency is to the complete answer |

M4 report writing: new dev package `@ignis/bench-report`; `IGNIS_REPORT_MODEL=<vendor>:<model>` (fake in dev only, no fallback); provisional `MIN_WORD_CONFIDENCE=0.7` (words without a confidence count as low); 8192 output tokens, 60 s budget. Learning rules (provisional): a state never moves down; only shown hints add moments; the hinted sentence does not count as one of the "next three"; a `not_understood` hint saves nothing; the 13.6 functions take context arguments.

M4 storage: `scripts/migrate.sh` (run with the database owner's URL; `--dev-login` in dev only); roles `ignis_owner` and `ignis_app`, dev login `ignis_app_dev`; the backend must connect as an `ignis_app` login. Additions to section 11: `utterances.mode`, `interventions.language` and `candidates`, a unique `expression_key`, `(company_id, id)` keys, `utterances.user_id` not null, one report per session, no foreign keys to M6 tables yet. No new dependency.

M4 slow path (provisional): Valkey streams `ignis:turns` and `ignis:turns:dead`, channel `ignis:notify`; entries trimmed after 24 h; dead letter after 5 deliveries; `/me` page size 50; digest `meetings` counts sessions with a word moment or a report; encouragement from templates; "Hint shown" is written live, the other states at stop; a report is not retried when the model fails; hourly retention purge.

M4 screens: report retries after stop span about 2 minutes (provisional).

M4 gate fixes: interventions without a target are never stored or queued; stored ones expire like own sentences (`interventions.expires_at`, target required); staging uses `APP_DATABASE_URL` for the app login and a migration step; the backend image downloads the AWS RDS certificate bundle at build.

| 2026-11-25 | `onnxruntime-node` in a Bun worker thread; Silero VAD (MIT) and Smart Turn v3.2 (BSD-2-Clause) models, checksums in `bench/voice-spike/models.json` | 1.31.1 | M5 practice turn-taking. Spike on 1 CPU: Smart Turn p50 ≈ 80 ms, p95 ≈ 81 ms; Silero ≈ 0.14 ms; main thread stays responsive. Satisfies the `AGENTS.md` 10.1 onnxruntime check (synthetic inputs; feature extraction not timed) |
| 2026-11-25 | `libopus-wasm` (MIT, `openclaw/libopus-wasm`, single maintainer, first published 2026-05, no install scripts) for Opus encoding; `opusscript` kept only for tests (it crashed with 300 streams) | 0.4.1 | speech output. **Review before any release** |

M5 speech: variables `IGNIS_TTS_VOICE_EN`, `IGNIS_TTS_VOICE_PT_BR`, `IGNIS_TTS_VOICE_ES_419`, `CARTESIA_API_KEY`, `BENCH_TTS_<ENGINE>_VOICE_{EN,PT_BR}`, `IGNIS_BENCH_TTS_LEDGER`; outside dev ElevenLabs requires `IGNIS_ELEVENLABS_ZERO_RETENTION=true` (Enterprise); Cartesia zero retention is an account setting a human must confirm.

M5 practice: `IGNIS_PRACTICE_MODEL` (none chosen; no fallback variable exists in section 14 although 10.3 wants a second vendor); new table `practice_scenes` (own rows only, 30 days), an addition to sections 8.4 and 11.

M5 practice loop (T3a): new variables `IGNIS_PRACTICE_URL` (gateway; the practice service address when no load balancer routes to it), `IGNIS_VOICE_MODELS_DIR` (practice) and `IGNIS_PRACTICE_PORT` (dev.sh, default PORT+1); practice sessions are recorded in Valkey (ids only, 5 min unconnected, 1 h connected); each spoken clause is one `ignis.speaking` and one `ignis.speaking.ended`; `onnxruntime-node` install script not run.

M5 timers and routing (provisional): a second practice start ends the first (no 429); the session ends after the feedback, and talking over audible feedback also ends it; a reconnect keeps the seven-minute clock, and after four minutes goes straight to feedback; Valkey keys `ignis:practice:user:*` and `…:started`, channel `ignis:practice:ended`; practice sockets receive `learning_event.updated`; Terraform runs zero practice tasks until `practice_model` and `tts_engine` are set; practice CPU is 512 units while the voice-model spike used 1 CPU (to be checked under load).

M5 desktop practice: local shell commands `start_practice`, `set_say_asked_words`; event `ignis://speaking`; the ear switch is kept in a local marker file; `interrupt` is also sent on meeting sockets.

M5 fixes: dev-only proxy `scripts/dev-proxy.mjs` on `PORT` (gateway moves to `IGNIS_GATEWAY_PORT`, `PORT`+3) so the app can practise locally; provisional caps of 20 practice sessions and 40 model calls per practice task; practice targets match exact words only (an inflected form such as "postponed" does not count).

M6 data (additions to section 11): `companies.region`, `users.status`, `terms.source` values `admin`, `csv`, `slack`; tables `integration_connections`, `sign_in_tokens`, `listener_help_usage`; `sessions.device_id` nullable; M4 rows without a user are backfilled as deactivated placeholders; a company's `retention_days` applies to stored sentences and interventions. Operator script `scripts/create-company.sh` (D-040).

M6 identity (provisional): new error codes `rate_limited`, `admins_only`, `last_admin`, `email_taken`; variables `IGNIS_DEV_MAIL_FILE`, `IGNIS_SIGN_IN_URL` (web app sign-in address; the token travels in the URL fragment); CORS for that origin only; session tokens last 12 hours; outside dev no email sender exists yet, so sign-in answers 503; deactivation closes gateway sockets but not a running practice (ends within 7 minutes); lowering retention is not retroactive; the recogniser language pair stays `en__pt-BR`.

M6 glossary and integrations: variables `NANGO_SECRET_KEY`, `NANGO_WEBHOOK_SIGNING_KEY`, `IGNIS_NANGO_{GOOGLE,MICROSOFT,SLACK}_ID`; internal method `ModelPort.extractTerms` added (13.6), run with the report model; Slack channels are set by an operator as `channels` in the Nango connection metadata and extraction run with `scripts/slack-terms.sh`; Slack may connect on any plan, extraction is Enterprise only; CSV limit 256 KiB and 1000 rows; reconnecting revokes the old grant first. Known: disconnecting while a connection is pending can leave a later grant at Nango. Nango is a subprocessor to list.

M6 grouping and packs (provisional): new table `term_usage` and function `ignis_colleagues_by_email` (additions to section 11); two sessions group only when each user's calendar event lists the other; grouped colleagues' lines feed context and listener cards, never panels; a grouped user's own microphone also gates their own call audio (overlapped speech there is lost); calendar read at session creation (start may wait 4 s); constants: look-ahead 15 min, early start 5 min, speaker RMS 500, hangover 700 ms, silence 1 s with 3 s keepalive, timeouts 2.5 s and 4 s, prefetch 60 s, pack lifetime 4 h. Limits: grouping works only within one gateway task; a Google user and a Microsoft user are not grouped; guests are transcribed once per member's system stream; `meeting_id` does not prove invitation (the M8 shared transcript must check again).

M6 listener help (provisional): the model finds idioms and jargon (`explain.v2` prompt); when there is no meeting the session id keys the cap; not offered without system audio, in room audio, or when the gate fired or the judge ran for that sentence; the cap counts time with listener help enabled, split by group size; settings are read at session start; company terms in the listener's own language are not explained.

M6 clients: new package `apps/web` (no new third-party dependency); hosting must serve `index.html` for `/sign-in` and set `VITE_API_URL` when the API is on another origin; the desktop treats a 43-character code without dots as an emailed sign-in code and anything else as a session token.

M6 mail and infrastructure (provisional): new dependency `@aws-sdk/client-sesv2` 3.1166.0 (`services/core`) for the SES `EmailPort`, with `AWS_REGION` and the new variable `IGNIS_EMAIL_FROM`; outside dev the sign-in link address must be https; Terraform gains `email_domain` (placeholder `ignis.example`, no SES resources while it stands), `sign_in_url`, `integrations_enabled`, the empty Nango secrets, a gateway task role limited to `ses:SendEmail` from one identity, and `IGNIS_REPORT_MODEL` with its key on the gateway; the web app has no hosting in Terraform; new check step `scripts/demo-m6.sh`.

| Date | Dependency | Version | Why |
|---|---|---|---|
| 2026-11-26 | `@aws-sdk/client-sesv2` | 3.1166.0 | sign-in mail through SES behind `EmailPort` |

M6 gate fixes: a person's own calendar counts only when they are the `self` attendee (Google) or calendar owner (Microsoft; an alias address stops own-calendar grouping); the webhook binds company and user; rate-limit keys are HMACs; only session holders end or reopen meetings; a deactivated person's practice ends. A team integration connection binds to any admin of the company (no starter stored).

D-047 as built: `companies.email_domains`; `scripts/create-company.sh --domain`; `scripts/add-member.sh` for contractors; companies created earlier took their active admins' domains. D-048 as built: gateway count is at most `gateway_desired_count` (1); a rolling deploy briefly runs two, so grouping can miss during a deploy.

M7 rooms (provisional): table `room_units` (company null until paired), migration 0008; device tokens last 12 h; pairing and join codes carry 80 bits; limits 120 per IP and 20 pairings per admin per 15 minutes, none per serial (lockout risk); re-pairing after revoke needs a new code (`scripts/register-device.sh --new-code`).

M7 room sessions (provisional): migration 0009; speech in a claimed seat is stored and reported as that person's own (a direction error could misattribute it); unattributed, two-voice or seat-changing sentences go nowhere (7.3 rule 3 is not applied in rooms, in line with D-013); a seat claimed twice releases both; seat width 20 degrees, 2 s live window, 2/3 dominance, 16 tracks; a new device session replaces the room's meeting; room recognition has only "Ignis" as a keyterm for now; room state lives on the one gateway instance.

M7 Boardroom and interpreter (provisional): switching a room to Boardroom resets `interpreter_allowed` to false unless given; asked words are spoken only for seat-attributed askers; translation uses the judge model with a 5 s deadline; follow-up window 10 s; unrecognised sentences naming Ignis are flagged on `utterances` (migration 0010; nothing kept at 0 retention days); language pair fixed en/pt-BR; greeting in both languages, once per meeting; translations go to the device and the latest attributable asker's phone.

M7 device: crate `ignis-roomd` (`device/roomd`), `tokio` signal handling, and two container images for its checks; the audio library moved to `crates/ignis-capture` (D-061). Provisional: mute stops the session with reason `user`; the ring is off while the device only listens locally for the wake phrase; direction-of-arrival energy gain; a room never sends `interrupt`. Hardware adapters (array audio and direction over USB, speaker, ring, button, mute sense, wake model) are not written.

M7 voice recognition (provisional): variables `IGNIS_VOICEPRINTS` (off by default), `IGNIS_VOICEPRINT_KEY`, `IGNIS_VOICEPRINTS_LEGAL_REVIEW=completed` (required outside dev), `IGNIS_VOICE_MATCH_THRESHOLD` (0.75); voiceprints stored as encrypted bytes, not `vector(192)`; new column `utterances.recognised`; error codes `consent_version`, `consent_missing`, `not_enough_speech`; enrolment 8–30 s, matching on 1.5 s, guest invites rate limited. SpeechBrain ECAPA not shipped: Apache-2.0 weights but VoxCeleb research training data; commercial use not clearly allowed.

D-065 and D-066 as built (migration 0013): `recognised_lines` keeps ids and times of sentences attributed by voice; withdrawal deletes those sentences, any cards about them, their word moments, the learning-state steps they caused (a card with no other moment goes, with practice scenes built on it) and the reports of those sessions; anonymous term counts are kept. Deactivation withdraws the consent and does the same; the three-year expiry of a voiceprint does not. A guest invitation to an address in use answers 201 with an id that names nobody.

M7 gate fixes: company domains are unique and public webmail domains refused (migration 0014); guest release applies only to a company's own non-public domain; room invitees count only from calendar events that name the room; voice matching needs current consent. Pilot: one gateway instance (D-048) also keeps room state in one place.

M8 team view as built: every figure needs 3 distinct people within a week; `people` and `active_seats` are the largest week's value; `meaning` empty unless 3 share it; `learning_states` null unless all four qualify; `terms_explained` undercounts under about 8 days retention; error code `insufficient_people` unused. Residual risk: outside knowledge across weeks, or colluding insiders.

M8 shared transcript and data jobs: new dependencies `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` 3.1166.0 (the zip writer is ours); variables `IGNIS_EXPORTS_BUCKET`, `IGNIS_DEV_EXPORT_DIR`. The email only says an export is ready (presigned links die with task credentials; `GET /me/jobs/{id}` signs a fresh one). Reading needs the reader's session to have been open while the lines were spoken; rooms and recognised voices add no lines or markers; consent text is a `-draft`; kept after deletion: the account, audit entries, job rows (7 days), id tombstones (2 days); a failed calendar revocation leaves its connection row; admins can follow the status of a delete job they started.

M8 T5 reading and translation (provisional): hover meanings use the translation language, else English; a missing meaning shows in its original language (English-word switches omitted); meeting titles are null and only ended meetings are listed; translation limit 600 calls per 15 minutes per person, 100 lines per request; no culture spans until the catalogue has approved entries; migrations 0019 (guest data rights, D-080) and 0020.

M8 T6 misreading alerts as built (provisional): catalogue `intelligence/data/pragmatics/en-US__pt-BR.yaml`, 32 unapproved drafts (Portuguese unreviewed), read with `Bun.YAML`; only `approved` entries reviewed by "Tasnim" or "Matheus" are used, from the next process start; raising `version` hides older spans; internal `ModelPort.matchMisread` (beside 13.6) with prompt `misread.v1`, which only picks an entry or none, threshold 0.5; five-word minimum; needs listener help on; glossary wins and a catalogue fit skips the F4 explanation; earlier lines gain no spans. Following D-078, a listener with the sentence's native language is never alerted, so a Brazilian's English hedge does not alert Brazilians or Americans. Scripted benchmark only; no real model measured. Migration 0021 (`orphaned_exports`): export files of deleted job rows are removed by the workers, retried.

M8 T7 SSO and SCIM as built (provisional): migration 0022; variables `WORKOS_API_KEY`, `WORKOS_CLIENT_ID`, `WORKOS_WEBHOOK_SECRET`; `IGNIS_SIGN_IN_URL` is also the redirect URI; magic links answer 403 `sso_required`; requiring SSO before a connection is active answers 409 `sso_not_configured`; enforced only while a connection is active; SCIM members start as pt-BR learning en; SCIM never reactivates a member or changes email, role or name; a refused last-admin removal is not retried; no IdP-initiated sign-in; domain changes are not synced; other gateway tasks close sockets at their next sweep. Not verified in WorkOS docs: `client_secret` is the API key, request encoding, 180 s webhook tolerance, bearer key on organization calls. Never called live.

D-081 and D-082 as built (provisional): migration 0023 `sso_flows` (hashes only, 10 minutes, single use; spent before the provider is called, so a provider failure means starting again; a wrong state or secret spends nothing); `state` and `flow_secret` 1-512 characters; the email gives the time in UTC and failures log codes only. Residual: the provider's code itself is not bound to a flow (no PKCE).

M8 demo and infra (provisional): `scripts/demo-m8.sh` backdates rows as superuser of its own throwaway local database (refuses unless dev and 127.0.0.1); Terraform `sso_enabled` is off by default and requires `sign_in_url` and `email_domain`; `export_expiry_days` limited to 1-7; the demo runs in the CI `dev-scripts` job. Nothing applied.

D-083 as built (provisional): a withdrawal (`granted: false`) is accepted with any `text_version`; the export email links to the web data page with the job id (no token), readable only by its owner.

M8 gate fixes (provisional): the D-069 marker reads "Someone who isn't sharing spoke", also true of Ignis users who do not share; migration 0024 caps guest sentences and cards at min(company retention, 30 days).

D-084 to D-090 as built (provisional): migrations 0025-0028; 5 s grace at meeting end; 30 s consent poll in the app; data-only session lasts 12 h and the web relies on `&for=data` in the link (the server enforces the limit). D-085: unknown desktop OS treated as Windows; no transcript markers either; cards keep expression and meaning, and mistake counts and learning states may still come from echoed voices; queued text still passes through Valkey to the report model. D-086: also needs two active people outside each figure, so under 5 active only totals show; `min_people: 3` understates it. D-088: unquoted reports also drop `why`, `went_well`, `focus_next`. D-089: an employer controlling a leaver's mailbox could export or delete their data. D-090: attendance is the session rows; voice-recognition ids are kept (D-065); listener time may be purged up to a month early; unused paired room devices are unpaired. Deploy workers before the gateway.

D-091 as built (provisional): the lines page is the guest's landing page; 600 reads per 15 minutes per person; data-only (deactivated) sessions get 401; no new migration.

D-092 as built (provisional): migration 0029; data-only sessions get 401 on export and 404 on export jobs; pending exports of a deactivated member fail with no email; an already-issued download link works until the next worker sweep (about 5 s). How a manual copy is requested and identity checked is not defined.

M9 T3 Terraform (provisional): one stack per environment and region with example variable files and an account guard; IAM role names carry the region; secrets, SES identity, URLs and image push are per region; S3 state backend per region; the region directory is an off-by-default module behind a WAF rate limit (429). Nothing applied. Webhooks (WorkOS, Nango, Slack) need per-region setup.

M9 T1 and directory as built (provisional): the deployment region is `AWS_REGION` (required outside dev, `sa-east-1` in dev; `create-company.sh` operators need it); session tokens carry a region claim, so tokens issued before this are invalid; email-only requests for another region answer as for unknown addresses; non-default retention needs Enterprise, and after a downgrade chosen months can be kept or reset only; migration 0030. `services/directory`: 400 `bad_request` for an invalid domain or one with `@`; variables `IGNIS_DIRECTORY_FILE`, `IGNIS_DIRECTORY_ORIGINS`, `IGNIS_DIRECTORY_PROXY_HOPS`, `IGNIS_DIRECTORY_RATE_LIMIT`; its own image and CI build.

M9 T4 as built (provisional): `docs/security/subprocessors.yaml` and `answers.src.txt` generate `docs/SUBPROCESSORS.md`, the vendor table of `docs/PRIVACY.md` and `docs/security/CAIQ-ANSWERS.md`; new build step `scripts/security-docs.sh --check` (CI `check` job, pinned Bun, `Bun.YAML`, no new dependency). The sheet uses CAIQ **4.1.0** ids (CSA's bundle downloads without an account; no 4.0.x ids were obtained), 283 questions in our own words. The SOC 2 criteria mapping is our proposal and unchecked against AICPA's publication (account needed). "yes" means built and tested with stand-ins, never deployed. Policies, penetration-test scope and gap list are drafts; no test or audit has happened.

M9 client lookup as built (provisional): only magic-link and SSO starts use the directory's answer on the web, so cross-region web SSO needs a restart on the home app; a desktop pasted code is refused when the directory cannot be asked; variables `VITE_DIRECTORY_URL`, `VITE_API_HOST_SUFFIXES`, `IGNIS_CLIENT_API_URL`, `IGNIS_CLIENT_DIRECTORY_URL`, `IGNIS_CLIENT_API_HOST_SUFFIXES`; `IGNIS_SIGN_IN_ORIGINS` (default empty) allows other regions' web apps on the two sign-in starts only. Hosting needs one web host per region, listed in `directory_allowed_origins`.

M9 vendor safeguards (provisional): mail goes through SES configuration set `ignis-<env>-mail` with TLS required (`IGNIS_EMAIL_CONFIGURATION_SET`; without it no mail outside dev), so a receiving server without TLS gets nothing and the person silently gets no link; ElevenLabs, Gladia, AssemblyAI and Google need `IGNIS_<VENDOR>_TRAINING_OFF=confirmed` outside dev (Google: paid key), because training opt-outs are account settings.

Brand applied (D-100, provisional): new dependency `@fontsource/space-grotesk` 5.3.0 (OFL-1.1), self-hosted so no request goes to Google Fonts; `apps/web/biome.json` skips the supplied favicon; desktop icons use the dark rounded app icon.

M9 demo (provisional): `scripts/demo-m9.sh` runs in CI; `IGNIS_DEMO_TERRAFORM=skip` skips its Terraform step; Cartesia needs `IGNIS_CARTESIA_TRAINING_OFF=confirmed` outside dev.

M9 gate fixes as built (provisional): migration 0031 (D-102); `IGNIS_API_URL` builds `stream_url` when set (http or a port only in dev); the directory refuses ports and non-https origins; session tokens carry environment and region, so earlier tokens are refused. The Docker load test (`bench/gateway-load/run.mjs`) was repaired on 2026-11-28 (#100): it now runs migrations with `--dev-login` in a Bun container, seeds `usr_load_*` members of the development company, gives the gateway the non-owner `ignis_app_dev` login (row-level security applies), passes the same `AWS_REGION` to gateway and load generator, and falls back to smaller cpusets on hosts with fewer than 16 threads.

D-103 constraints (provisional): Starter has no zero retention (Enterprise only), so ElevenLabs keeps audio and text, which `AGENTS.md` 8.2 does not allow for real use: only consenting team voices until this is decided; the account's "Improve the models for everyone" toggle must be off before any audio is sent (nothing in the code checks this in dev). Outside dev the configuration refuses ElevenLabs as recogniser, and refuses its speech output without zero retention. `scripts/dev.sh` forces fake speech output.

D-104 constraints (provisional): Deepgram official pages checked 2026-11-28 (`your-data`, `keyterm`, `redact-usage`, `terms`, `privacy`, `privacy/subprocessors`): docs say `mip_opt_out=true` gives zero retention for audio and transcripts and `redact_usage=true` replaces `keyterm` values with `[REDACTED]` in 90-day usage records (both now sent by `services/core/src/asr/deepgram.ts`). However, self-serve Terms of Service (`2026-08-06`) only cover per-request training opt-out, exclude Your Content from Confidential Information (§10.1), restrict competitive benchmarking (§2.4), and include no public DPA; `api.deepgram.com` carries no residency guarantee (US today, may route outside US after `2027-01-31`). Acceptable for consented internal MVP testing only; contractual actions (DPA with SCCs/LGPD review, contractual ZDR/confidentiality, account-wide opt-out, regional endpoint, §2.4/§12.10 legal review) are deferred until real investors or customers.

D-106 notes (#15, `bench/audio/src/engines.ts`, `bench/audio/CORPUS.md`): `scribe_v2_realtime` documents no mid-sentence code-switching, whereas `scribe_v3_live` does; dropping `scribe_v2_realtime` keeps the audio benchmark at five engines (~US$14) within the US$20 build cap.

D-107 constraints (#17, `docs/security/subprocessors.yaml`, `bench/text/src/pricing.ts`, `docs/STATUS.md`): official vendor pages checked 2026-11-28 across Google Gemini API (Paid Services: no training, 55-day abuse-monitoring logs, ZDR via Vertex AI + Cloud DPA; unpaid keys allow training and human review and are forbidden), Anthropic Commercial API (no training by default, 30-day retention, ZDR via sales), and OpenAI API (no training by default, `store=false` sent, up to 30-day abuse logs, ZDR via prior approval). Acceptable for synthetic benchmarks and internal dev with paid keys; commercial customer rollout requires contracted ZDR/DPA. Upcoming Gemini 4 Helium will launch soon and is expected to be faster and cheaper than current candidates, so evaluate it once released.

D-108 notes (provisional, progress on `#16`, `README.md`, `docs/STATUS.md`, `bench/reports/2026-11-28-text-bakeoff.md`): bounded live checks showed `google:gemini-3.5-flash-lite` answered at `1062 ms` single probe (`p50 739 ms`, `p95 1644 ms` across 27 answered calls of 127 in `bench/reports/2026-11-28-text-bakeoff.md`; 100 burst calls failed unmetered due to back-to-back rate limits, while standalone retries succeeded) vs `6615 ms` on `google:gemini-3.6-flash`. Recommend `IGNIS_JUDGE_MODEL=google:gemini-3.5-flash-lite` for fast local dev while `#16` remains open for the full multi-vendor bake-off (with request pacing/429 retry handling) and upcoming Gemini 4 Helium.

D-109 constraints (#13, `docs/security/subprocessors.yaml`, `docs/SUBPROCESSORS.md`, `docs/PRIVACY.md`, `bench/audio/src/pricing.ts`, `docs/STATUS.md`): official docs checked 2026-11-28: (1) **Soniox**: real-time/streaming processes audio transiently with zero retention of raw audio and transcripts by default (Async API stores only when configured, auto-deleted after 30 days), operational/billing metadata logs are content-free, customer audio/transcripts/metadata are never used for training, Data Residency / Sovereign Cloud covers US/EU/JP/IN (`stt-rt.soniox.com` region and signed customer DPA unconfirmed); (2) **Gladia**: paid plans (Starter, Growth, Enterprise) store audio/transcripts 3 weeks by default (core API metadata 1 year) and ZDR is Enterprise-only (conflicts with `AGENTS.md` 8.4 on non-Enterprise plans), Growth/Enterprise never train by default while Starter/Free pricing vs security pages conflict on self-serve opt-out, processing in EU (France/OVH) & US clusters, code runs best-effort session DELETE; (3) **AssemblyAI**: streaming ZDR (minimal ops/billing metadata kept) applies only to accounts opted out of training (paid Owner/Admin in Dashboard -> Data Controls, future requests only; EU servers and HIPAA BAA excluded by default; non-opted-out files may train after PII redaction); (4) **ElevenLabs**: retains by default, Zero Retention Mode (`enable_logging=false`, sent only when `IGNIS_ELEVENLABS_ZERO_RETENTION=true`) is Enterprise-only, self-serve trains unless Data use toggle "Improve the models for everyone" is off (Enterprise off by default). **Benchmark vs commercial use:** synthetic/consented M2 benchmarks may run with account training opt-outs active and explicit retention acceptance (Gladia/ElevenLabs Starter retain data; `AGENTS.md` 8.2/8.4 forbid real customer audio on non-ZDR tiers); commercial rollout requires contracted ZDR, signed DPA, and regional endpoint enforcement.

D-110 notes (#92, `services/core/src/auth.ts`, `services/core/src/gateway/revocation.ts`, `apps/web`, `apps/desktop`): `signToken` includes a UUID `jti` claim. Calling `POST /v1/auth/sign-out` with a valid bearer token (including deactivated `data`-only tokens) revokes that token's `jti` in Valkey with a TTL equal to its remaining lifetime (checked by gateway and practice on HTTP/socket auth; user deactivation still revokes all sessions immediately via `users.status`). Both `apps/web` and `apps/desktop` call `POST /v1/auth/sign-out` best-effort when signing out before clearing local state.

D-111 notes (#21, `services/core/src/intelligence/types.ts`, `services/core/src/models/tasks.ts`, `services/core/src/intelligence/decide.ts`, `services/core/src/intelligence/prompts/judge.v2.md`, `bench/text/src/score.ts`): `SCHEMAS.judge` adds nullable `candidates` (`{ expression, meaning }[]`) while keeping `intervene` first and `packages/contracts/` unchanged (`CardCandidate` and `Card.candidates` already exist). Judge prompt bumped to `judge.v2.md` (`PROMPT_VERSIONS.judge = 2`, fixing the ambiguity rule for 2–3 plausible candidates). `CANDIDATE_SIGNALS` restricts `candidates`-based interventions (and single-candidate promotion) to `trails_off`, `talks_around`, `restarts`, and `says_unknown` (including `says_unknown` extends `AGENTS.md` 13.3 by human decision). `parseJudge` keeps omitted/null `candidates` backward-compatible, filters/trims/deduplicates/caps at 3, promotes a single candidate to `expression` + `meaning`, clears `candidates` when `expression` is set, and rejects null `expression` with 0 valid candidates or a disallowed signal. `decide()` enforces `CANDIDATE_SIGNALS`, suppresses Tier-2 self-recovery when any candidate appears in the sentence, filters `used_as_is` terms individually per candidate (0 remaining -> `used_as_is` drop; 1 remaining -> promoted to `expression` + `meaning`; 2+ -> filtered `candidates`), and `bench/text/src/score.ts` scores `candidates` cards by checking `candidates` when `expression` is null.

D-112 notes (#5, `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/src/vault.rs`, `crates/ignis-capture/platform/src/macos_tap.rs`): replaced placeholder `com.ignis.desktop` with `com.ignistalks.ignis` (matching `D-100`, IgnisTalks company / Ignis product). Pre-signing prototype/dev builds stored keychain entries under `com.ignis.desktop`; Luís must confirm `ignistalks.com` domain ownership before signing/notarization.

D-113 notes (`#30`, `services/core/src/practice/voice.ts`, `bench/practice-cpu/run.ts`, `bench/reports/2026-11-28-practice-cpu-sizing.md`): Measured real Silero VAD + Smart Turn v3.2 (`turnFeatures` included) on Bun `1.4.5` (`intraOpNumThreads: 1`). End-to-end Smart Turn takes ~`125 ms` p50 (`~43 ms` pure-JS `turnFeatures` DFT + `~82 ms` ORT), saturating the single `voice-worker.ts` thread near `1.0 vCPU` at `20` worst-case sessions (`~0.66 vCPU` at 55% speech; peak RSS < `200 MiB`). Locked `MAX_SESSIONS = 10` (`MAX_WAITING_CALLS = 20`) in `voice.ts` so `1 vCPU / 1 GiB` (GCP) or `1024` / `2048 MiB` (ECS Fargate) leaves headroom for Bun main-thread Opus encoding and I/O. Keep `infra/terraform/ecs.tf` unchanged until `#109` (AWS->GCP migration).

D-114 notes (`#109`, `docs/plans/gcp-migration-assessment.md`): Phase 1 assessment found managed GCP in `southamerica-east1` costs `~$331–416/mo` per stack (`~$465–711/mo` Prod + Staging, burning `366.00 BRL` credits in ~4.5–6 days; dominated by `$104/mo` Memorystore `standard-small` Valkey and `~$156/mo` Cloud SQL HA), Cloud Run caps WebSockets at `60 min` vs `180-min` meetings (`apps/web/src/room.ts` lacks auto-reconnect), and GCP has no native transactional email equivalent to Amazon SES. Luís selected **Option A**: stay on AWS, reuse the existing `3,640`-line Terraform stack (`infra/terraform/`, updating `practice` ECS task sizing per `D-113` before deploy), keep Dec 2 local (`D-105`), and target AWS Activate credits. (If a temporary demo URL is ever wanted without migrating, an ephemeral `$35/mo` GCE VM remains an unimplemented contingency.)

D-115 notes (`#11`, `bench/audio/src/engines.ts`, `bench/audio/src/bench.ts`, `bench/audio/src/report.ts`, `bench/audio/CORPUS.md`): Soniox live smoke test (`bench/reports/2026-11-29-audio.md`) returned HTTP `402` (`recogniser_refused`) because free API credits are discontinued and prepaid activation requires a US$100 minimum deposit (5× the repository's US$20 live build cap). Exported `ACTIVE_ENGINES` (excluding `soniox`) for `--engine all` and missing-engine reporting in `report.ts`, while keeping `services/core/src/asr/soniox.ts`, `VENDORS`, and explicit `--engine soniox` intact if funded after seed/customer rollout.

D-116 notes (`#8`, `bench/gateway-load/{mock-deepgram.ts,loadgen.ts,run.mjs}`, `bench/gateway-load/results/`, `bench/reports/2026-11-29-gateway-load-tls-vendor.md`): Measured Bun `1.4.5` gateway (`--cpus=1 --memory=2g --memory-swap=2g`, `cpuset 2,10` on Ryzen 7 3700X) with `opus-decoder`, inbound `Bun.serve` TLS, outbound `DeepgramAsr` TLS to `mock-deepgram.ts`, and `mic+system` dual sources. Adding M3–M9 fast-path/stage-logging raised `200`-stream plain/fake CPU from `59.6%` (`313 MiB` M1) to `67.9%` (`546 MiB`), and adding inbound+outbound TLS + `DeepgramAsr` raised `200`-stream usage to `91.4%` CPU (`14.3%` throttled, `p95 = 184 ms`, `max = 1269 ms`, tripping `finalizeIdleMs = 500 ms` with `108` mismatches / `19` unexpected events). `100` streams ran cleanly (`valid: true`, `65.4%` CPU, `p95 = 1.13 ms`, `p99 = 8.72 ms`, `348 MiB` RSS); `150` streams remained `valid: true` (`70.2%` CPU, `p95 = 9.47 ms`, `p99 = 210.3 ms`); `100×2` dual-source (`200` streams) hit `84.1%` CPU / `416 MiB` RSS with `26` unexpected / `212` mismatched; `300` streams crashed at `socket_opened=220` / `session_started=210` with `fatal: RangeError` (`opus-decoder` WASM `RangeError: Out of memory` inside `2 GiB`, reproduced standalone). Set per-task `1 vCPU / 2 GiB` gateway target to `100` streams (`150` max burst); scaling higher needs `#91` multi-instance routing and pooling/replacing per-stream WASM `opus-decoder`. (`IGNIS_DEEPGRAM_URL` and `IGNIS_DEV_TLS_CERT`/`KEY` load hooks are refused outside `IGNIS_ENV=dev`.)
