# Build status

States: **planned**, **building**, **built**. "Built" means everything that can be tested on the build machine passes. It does not mean "seen working" (`AGENTS.md` 15): that needs real people, machines, calls or hardware.

Build machine: Pop!_OS 24.04 (Linux x86_64). No AWS credentials are present. Live Deepgram streaming checks (`nova-3` and `flux-general-multi`), a short self-consented ElevenLabs Starter probe (`scribe_v3_live` / `scribe_v2_realtime`), bounded Google Gemini judge checks (`gemini-3.6-flash` and `gemini-3.5-flash-lite`, see `bench/reports/2026-11-28-text-bakeoff.md`), and a 1-recording 5-engine M2 ASR smoke test (`bench/reports/2026-11-29-audio.md`) ran on 2026-11-28/29. **Live spend: ~US$0.062 estimated/metered of US$20** (Deepgram streams + 4 ElevenLabs Starter streams + US$0.0027 metered Gemini + US$0.0386 M2 audio smoke run; US$0.1179 total reserved in `~/.ignis/bench-audio-spend.json`).

| Milestone | State |
|---|---|
| M0 Skeleton | seen working (2026-11-27) |
| M1 It hears | built (not yet seen working) |
| M2 It keeps the switch | built (no engine chosen) |
| M3 It helps | built (not yet seen working) |
| M4 It remembers | built (not yet seen working) |
| M5 It practises | built (not yet seen working) |
| M6 It knows the company | built (not yet seen working) |
| M7 The room | built (not yet seen working) |
| M8 The company sees | built (not yet seen working) |
| M9 Enterprise ready | built (not yet seen working) |

**CI (2026-11-27):** notes below that say CI never ran are out of date. All seven jobs passed on commit `e18e76b` (`m9-built`). The Actions minutes are used up until 2026-12-01.

## M0 Skeleton

- **Built:** pnpm workspace and `packages/contracts` (13.1–13.5); backend skeleton on Bun in `services/core` (health, ready, sessions, stream socket, dev `say`, fake recogniser and model); `infra/compose.yaml`, `infra/docker/`, `infra/terraform/` (staging, validated and mock-tested only); `scripts/{dev,say,reset}.sh`; `.github/workflows/ci.yml`; runtime spike in `bench/runtime-spike/`.
- **Demo:** `scripts/dev.sh` in one terminal, then `scripts/say.sh "hello"` in another; `scripts/reset.sh` afterwards. Needs Docker and Node 22.13 or newer. Other ports: `PORT`, `IGNIS_PG_PORT`, `IGNIS_VALKEY_PORT`.
- **Tests (2026-11-25):** 120 contract tests; 34 backend tests with live Postgres and Valkey; 3 mocked Terraform tests; lint has warnings only (from the spike code).
- **Seen working (2026-11-27, Pop!_OS 24.04 LTS x86_64):** `scripts/dev.sh` started Postgres, Valkey, migrations and the backend with fakes, and `scripts/say.sh "hello"` printed a `transcript.line` event for `"hello"`.
- **A human must:** (1) run the demo and watch the `transcript.line` ("Seen working") — done 2026-11-27; (2) push a branch and get a green CI run: **CI has only been linted, never run**, because nothing is pushed.
- **Measured under load (D-113, D-116):** Bun gateway measured in Docker (`1 vCPU / 2 GiB`) with `opus-decoder`, inbound/outbound TLS, dual sources, and mock Deepgram (`bench/reports/2026-11-29-gateway-load-tls-vendor.md`: `100` streams clean, `150` max burst, `210`-decoder WASM OOM ceiling); `onnxruntime-node` Silero VAD + Smart Turn measured in `bench/practice-cpu/` (`D-113`, `MAX_SESSIONS = 10`). (Not yet run: 3-hour multi-instance WAN tests with live Deepgram.)
- **Debt for M1, before staging takes traffic:** sessions are held in gateway memory while ECS plans two or more tasks (needs stickiness or Valkey-backed sessions); dev tokens last 12 hours and cannot be revoked; no device token yet; Bun's idle WebSocket behaviour during long silences is unmeasured.
- **Provisional defaults and behaviour:** see `docs/DECISIONS.md`.

## M1 It hears

- **Built:** Rust contract types and frame codec; gateway audio path with Opus decode and a Deepgram adapter; capture library (mic, system audio, echo cancellation except on Windows, Silero VAD, Opus, socket); desktop UI (`packages/ui`, `apps/desktop/src`) with home view (`HomeCards`), floating card overlay window above other apps (`D-134`), and `"I'm sharing my screen"` switch (`D-135`); Tauri shell; `scripts/e2e.sh`.
- **Demo:** `scripts/e2e.sh` (fake recogniser, generated audio). App: `scripts/dev.sh`, then `corepack pnpm --filter @ignis/desktop tauri dev` and paste a development token (`corepack pnpm --filter core run dev-token --user usr_ana`).
- **Compiled and tested:** Linux only. macOS: platform crate type-checked, nothing linked or run. Windows: platform crate type-checked, capture and shell never compiled.
- **Never run:** any real call on macOS or Windows, real microphone capture on this Linux host (blocked on local headphone mic hardware), the keychain on macOS/Windows, call detection, the 1.5 s F2 latency target in a real call.
- **Live Deepgram check (2026-11-28, Pop!_OS 24.04 LTS x86_64, issue #106):** Tauri desktop app built and launched locally. Streamed a 15.90 s real-voice Ogg/Opus clip (133 packets, Luís's voice only) in real time through local `scripts/dev.sh` to live Deepgram (`nova-3`, `language=multi`, `mip_opt_out=true`, `redact_usage=true`). First run billed **US$0.00191**; Deepgram Console confirmed `mip_opt_out: true` and `keyterm=%5BREDACTED%5D`. Follow-up probes tested `nova-3` parameters/keyterms, Deepgram `flux-general-multi` (`/v2/listen`, which translated `desconto` to `"discount"`), and ElevenLabs (`scribe_v3_live` preserved `3/4` verbatim + `"adia"`, Starter retains logs). After adding `spokenLanguage()`, `isForeign()` function-word priority, PT→EN cognate/skeleton recovery, `EN_COMMON` OOV escalation, and personal `WordCard` keyterms, an end-to-end live Deepgram `nova-3` replay achieved **3/4 Tier-1 `FIRE`** (`umbrella` shown live on partial from `"guadashuva"`; `spreadsheet` from `"planilla"` and `discount` from `"desconto"` fired and held by 2-sentence cooldown, even when Deepgram tagged S4 `es-419`) + **1/4 Tier-2 `ESCALATE`** (`"ajar"` escalated cleanly; `google:gemini-3.6-flash` timed out at `1,858 ms` — judge model latency/selection tracked in `#16`).
- **A human must:**
  1. Push, and get `desktop-macos` and `desktop-windows` CI jobs green (first real compile).
  2. Set `DEEPGRAM_API_KEY` and `IGNIS_ASR_ENGINE=deepgram`; Deepgram terms checked 2026-11-28 (docs say `mip_opt_out=true` gives zero retention for audio and transcripts and `redact_usage=true` redacts keyterms from 90-day usage records, both sent by code; self-serve ToS does not contractually bind zero retention and no DPA is signed — acceptable for consented internal MVP testing only; DPA, regional endpoint and legal review deferred until real investors or customers).
  3. On macOS (14.2–14.5 and current) and Windows, in a real Zoom call: both sides' sentences in the panel within 1.5 s; nothing sent before start or after stop.
  4. On a Mac with a headset: other side heard, mic not duplicated, call audible; first-start permission prompt; denied state shows a warning; no leftover audio device after stop, quit or `kill -9`; switching output mid-call.
  5. Confirm `ignistalks.com` domain ownership before signing/notarization (app identifier updated from placeholder `com.ignis.desktop` to `com.ignistalks.ignis` in D-112).
- **Known gaps:** no echo cancellation on Windows (the app warns; without headphones, others' voices can be shown as the user's own); no single-instance guard; placeholder icons and English-only tray; gateway `1 vCPU / 2 GiB` load tests (`#8`, `D-116`) cap clean TLS + outbound vendor capacity at `100` streams (`150` burst) and hit an `opus-decoder` WASM `RangeError: Out of memory` near ~`210` decoders in `2 GiB`.

## M2 It keeps the switch

- **Built:** adapters for Deepgram, Soniox, Gladia, ElevenLabs and AssemblyAI (`services/core/src/asr/`); audio benchmark `bench/audio/` (corpus format in `bench/audio/CORPUS.md`), switch-point recall report.
- **Demo:** `scripts/bench.sh audio` (synthetic sample, fake engine, no keys).
- **Smoke-tested (2026-11-29 UTC, issue `#11`, `bench/reports/2026-11-29-audio.md`):** 1 external real-voice recording (`15.90 s`, `4` draft switch points, without and with `"Ignis"` keyterms; **1 recording recommends no engine**, `US$0.0386` reserved). **All 4 active engines passed:** AssemblyAI (`75.0%` strict/lenient recall), ElevenLabs `scribe_v3_live` (`75.0%`), Gladia (`75.0%` bare / `50.0%` +keyterms), Deepgram `nova-3` (`25.0%` exact word match; phonetic variants handled separately by M1 downstream recovery). **Deferred (`D-115`):** Soniox returned HTTP `402` (`recogniser_refused`) due to a US$100 minimum prepaid balance requirement (>US$20 build cap), so `--engine all` now targets the 4 active engines. Full 3-hour M2 benchmark not yet run.
- **A human must:** record at least 3 hours and 300 switch points (10 or more recordings, both directions) with verified word times, languages and plausible translations; get written consent from everyone audible naming the active vendors, retention and how to withdraw; keep audio and labels out of the repository; run the full 4-engine benchmark (`scripts/bench.sh audio <folder> --engine all ...`, within the US$20 build cap, `elevenlabs:scribe_v3_live` per D-106, `soniox` deferred per D-115) and record the engine as a decision.
- **Open (`#14` decided by `D-138`):** lenient (accent-insensitive) switch-point recall decides when strict and lenient disagree (`bench/audio/src/report.ts`). Full 3-hour M2 corpus (`#9`, `#12`) still pending.

## M3 It helps

- **Built:** gate and quiet rules (`services/core/src/intelligence/`), model adapters for Anthropic, Google and OpenAI (`src/models/`), fast path wiring, desktop cards with feedback buttons, text benchmark and bake-off runner (`bench/text/`), frozen fixtures.
- **Demo:** `scripts/demo-m3.sh` (scripted judge; both demo sentences, the other six cases, 10 minutes of ordinary talk). `scripts/bench.sh text`.
- **Measured with a scripted judge and live Gemini bake-offs:** scripted offline: visible cases 209/209 (the rules were written seeing these); held-out 84/91, precision 93.2%, recall 87.2%, 1 card on 44 silent cases. Earlier unpaced burst probe on `2026-11-28` (`bench/reports/2026-11-28-text-bakeoff.md`, `127` calls on `google:gemini-3.5-flash-lite`) suffered `100` burst failures. Full paced live bake-off on `2026-12-01` (`bench/reports/2026-12-01-text-bakeoff.md`, `--delay-ms 300 --max-retries 3`, total metered `US$0.2555`, ledger reserved `US$3.01`): `ignis google:gemini-3.5-flash-lite` (`126` calls, `0` failed, `0` retries, `0` late cards, `p50 828 ms`, `p95 1014 ms`, `US$0.0167`) scored visible `94.0%` precision / `78.2%` recall (`1/92` silent cards, `0.0` false/hr) and held-out `87.9%` precision / `67.4%` recall (`1/40` silent cards), vs `ignis google:gemini-3.6-flash` (`126` calls, `0` failed, `0` retries, `2` late cards, `p50 1368 ms`, `p95 1807 ms`, `US$0.1231`: visible `95.3%` / `81.2%` with `2/92` silent cards; held-out `83.3%` / `69.8%` with `1/40` silent cards), and plain-prompt baselines (`455` calls each: `3.5-flash-lite` `3.4%`/`2.3%` held-out & `60.2` false/hr; `3.6-flash` `16.7%`/`11.6%` held-out & `6.0` false/hr). Issue `#16` is closed by `D-137` (`IGNIS_JUDGE_MODEL=google:gemini-3.5-flash-lite` locked; Anthropic/OpenAI comparison declined; re-evaluate **Gemini 4 Helium** on release).
- **A human must:** write the 200 real moments for the benchmark (16.2), confirm contracted ZDR/DPA for Google (`D-107`) before commercial rollout, review the word lists, false friends and asking patterns, and re-evaluate **Gemini 4 Helium** on release; then try the two demo sentences and 10 minutes of ordinary talk in a real call (this also needs the M2 recogniser choice, since an engine that translates "adiar" away makes the hint impossible).
- **Open:** stale judge calls are discarded but not aborted; `candidates` added to judge schema (`judge.v2.md`, `CANDIDATE_SIGNALS`, `decide()`, `bench/text/src/score.ts`) per D-111 (#21); held-out failures listed in the benchmark report. (Issue `#22` fixed: end-of-sentence switched words now fire on punctuated partials immediately and on unpunctuated partials after `SETTLED_MS` quiet.)

## Decided on 2026-11-25 before further building

D-013 to D-031 in `docs/DECISIONS.md` answer the open questions for M4 to M9. Still asked per milestone: request and reply formats (D-022). Before M7: the device language study (D-028).

**Legal review needed before any real use:** opt-in voice recognition, including the momentary analysis of non-registered voices (D-014); the always-on shared transcript, readable by attending managers (D-017); cards shown on lock screens (D-027).

## M4 It remembers

- **Built:** learning rules (`services/core/src/memory/`), Postgres storage with row-level security (`src/storage/`), private report writing (`src/workers/report/`), slow path on Valkey streams, `/v1/me/words`, `/me/reports`, `/me/digest`, words, report and digest screens.
- **Demo:** `scripts/demo-m4.sh` (two cards with the right states, a report, a digest; a second user sees nothing). Migrations: `scripts/dev.sh` runs them.
- **Never run:** a live report model; staging.
- **A human must:** after a real meeting, see two cards with the right states and a report, and check a colleague sees none of it. (`IGNIS_REPORT_MODEL` is locked to `google:gemini-3.5-flash-lite` per `D-129` / `#24`; commercial ZDR/DPA is still required before customer rollout, and Gemini 4 Helium will be re-evaluated when launched.)
- **Known:** every user is treated as a pt-BR speaker learning English until the users table (M6), so another tester gets the wrong language; "Recalled in practice" arrives with M5; card feedback is only logged, not stored; mid-meeting shutdown drains active sessions (`Sessions.close`) and hard-crash recovery closes orphaned meetings (`#25`, PR `#150`), though reports for hard-killed gateway tasks still require completed transcript lines in Postgres.

## M5 It practises

- **Built:** speech output (Cartesia, ElevenLabs, fake, asked-word cache), practice scenes and model adapters, the voice loop (Silero VAD and Smart Turn on Bun), time limits, "Recalled in practice", the desktop practice screen and "say asked words in my ear", Terraform and image for the practice service.
- **Demo:** `scripts/demo-m5.sh` (scripted: a target word said moves its card to "Recalled in practice"). App: `scripts/dev.sh`, then the desktop app.
- **Never run:** any live speech or model vendor; real audio playback; macOS or Windows.
- **A human must:** fetch the voice models (`corepack pnpm --filter @ignis/core models` — required on fresh clones because `services/core/models/` is gitignored; verified locally `2026-11-28` with `silero_vad.onnx` `2,327,524` bytes and `smart-turn-v3.2-cpu.onnx` `8,679,182` bytes SHA-256 verified, and real ONNX `vad()` + `turn()` inference passed on Bun via `services/core/test/practice-loop.test.ts`); do a live five-minute practice by voice and test real audio playback / talking over Ignis / echo on speakers and headphones. (`IGNIS_TTS_ENGINE` is locked to `elevenlabs` `eleven_flash_v2_5` per `D-130` / `#27` with Enterprise ZDR required for commercial customers, and `IGNIS_PRACTICE_MODEL` is locked to `google:gemini-3.5-flash-lite` per `D-131` / `#28` with commercial ZDR/DPA required.)
- **Known:** Windows has no echo cancellation, so practise with headphones there; macOS tap exclusion and Windows muting of asked words never run (Windows meetings mute the other side during an asked word plus 400 ms); speech-end features not compared with the reference implementation; practice CPU sizing verified under load (`bench/reports/2026-11-28-practice-cpu-sizing.md`, D-113): `MAX_SESSIONS` locked at `10` (`MAX_WAITING_CALLS = 20`) in `services/core/src/practice/voice.ts`, and `infra/terraform/ecs.tf` now sets `practice_task_cpu = 1024` / `practice_task_memory = 2048` (`>= 1024` enforced) alongside `gateway_task_cpu = 1024` / `gateway_task_memory = 2048` (`D-116`).

## M6 It knows the company

- **Built:** companies, members, roles and row-level security; magic-link sign-in (SES adapter, never sent); glossary with CSV upload and Slack extraction; Nango-based Google/Microsoft calendar and Slack connections; context packs; meeting grouping with each voice transcribed once; listener help; `es-419 ↔ en` support (`D-119`, `#144`/`#145`: intelligence pack, gateway/worker/TTS/email/migration `0032`, UI/web i18n); `GET /v1/me/next-meeting` and `GET /v1/company/plan` (`D-136`); web app (`apps/web`: sidebar with `Overview`, `My words`, `Reports`, `Practice` in browser, `Plan`, `Getting started`, planned connectors) and desktop sign-in; public website (`apps/site`, `D-132`, not yet deployed); Terraform (nothing applied).
- **Demo:** `scripts/demo-m6.sh` (fakes: two members of one calendar meeting; a CSV glossary term passed as a keyterm and explained to the listener; each voice transcribed once).
- **Never run:** Nango, calendars, Slack, SES, any live vendor; the web or desktop screens in a real browser or window.
- **A human must:** register the domain and DNS, get SES production access, create the Nango account and integrations (with provider app reviews), list subprocessors, choose recogniser and model; then see a glossary term recognised and explained in a real meeting, and two members in one call each transcribed once.
- **Known:** calendar grouping and rooms now coordinate across multiple gateway tasks through Valkey (`D-117`, `#91`; verified offline with two gateways over `MemoryClusterHub` and code for `valkeyClusterTransport`, not yet exercised live across multiple ECS tasks); grouping does not join a Google and a Microsoft calendar; own-calendar grouping stops if the Microsoft owner address differs from the Ignis email; tokens last 12 hours and can be revoked individually via `POST /v1/auth/sign-out` (D-110); deactivation revokes all of a person's sessions; web hosting for `/sign-in` is a note only.

## M7 The room

- **Built:** rooms, device pairing and tokens; room meetings, phones joining by web page, admission by room button (short press admits, hold 2 s stops); "This is me" seats; Boardroom rules; interpreter mode (room only); `device/roomd` (Rust) with simulated array, ring, button, mute sense and speaker; shared audio library in `crates/ignis-capture`; guests, consent and voice enrolment (off by default, stand-in model).
- **Demo:** `scripts/demo-m7.sh` (simulated room: four people, private cards to the right phones, silent Boardroom, interpreter, "Ignis, stop").
- **Not written / never run:** real hardware adapters (array audio and direction over USB, speaker, ring, button and mute wiring), wake-phrase model (button only), iOS/Android apps and push (deferred), any real browser microphone test, a voice-recognition model.
- **A human must:** hire or contract a hardware engineer (5.10); bring up the Raspberry Pi and array (study steps 0–e); decide the voice model and consent text with a lawyer before turning voiceprints on; find a safe way to register a device in staging; then four people around a table: cards reach the right phones, ring and mute behave, interpreter works both ways.
- **Known:** room state and grouping now share across gateway tasks via Valkey (`D-117`, `#91`); recognition in rooms has only "Ignis" as keyterm; a claimed seat can be misattributed by direction errors.

## M8 The company sees

**Built:** team view (weekly, 3-person minimum, near-everyone figures hidden), admin audit log with CSV, data export and deletion (members and guests), shared transcript with consent, hover meanings and translation, guest reading page, misreading alerts from a curated catalogue, SSO and SCIM behind a WorkOS adapter and fake, web screens, `docs/PRIVACY.md` (draft). Decisions D-069 to D-092; provisional behaviour is in `docs/DECISIONS.md`.

**Demo:** `scripts/demo-m8.sh` (fakes, backdated data): an admin sees the month's meetings and needed expressions without names; an expression needed by two people is absent; export, deletion and audit entries run.

**Not seen / not working yet:**
- No misreading alert appears: all 46 catalogue entries (`32` in `en-US__pt-BR.yaml`, `14` in `en-US__es-419.yaml`) are unapproved drafts.
- Never called live: WorkOS, S3, SES, any model for alerts or translation. Terraform was not applied.
- Windows keeps no sentences until echo cancellation exists (D-085).
- The desktop app has no single sign-on of its own; the web code is pasted into it.

**A human must:**
1. Run the demo, then "Seen working": an admin looks at a real month.
2. Luís reviews and approves catalogue entries (`D-133`).
3. Legal review of the privacy page, consent and deletion texts, chat notice, and the identity-provider impersonation clause.
4. A real WorkOS round trip and a real export download; set `VITE_PRIVACY_URL` and host the privacy page; web hosting must serve `/sign-in` with a query.
5. Check hover meanings on phones, Safari and WebView2, with a screen reader; check the misreading card in the desktop panel; review pt-BR and es-419 wording.
6. Define how a deactivated person asks for a copy of their data and how identity is checked (D-092).
7. Deploy workers before the gateway (D-085 behaviour).

**Known limits:** team figures under 5 active people show totals only; words echoed on Windows can still shape learning states and mistake counts; the export omits the cards a person was shown and their session list.

## M9 Enterprise ready

**Built:** a deployment serves only its own region's companies; session tokens carry region and environment; a region directory service and client lookup; per-region Terraform (never applied); report and audit retention settings (Enterprise; a shorter audit period waits 30 days); mail over TLS only; vendors that train on inputs by default are refused outside dev until a human confirms the opt-out; subprocessor list, CAIQ v4 answer sheet mapped to SOC 2, penetration-test scope, SOC 2 gap list and draft policies. Decisions D-093 to D-102.

**Demo:** `scripts/demo-m9.sh` (fakes): another region's company and token are refused, the directory answers listed domains only, retention purges, Terraform tests and the security-document check pass.

**Not seen / not working yet:**
- Nothing is deployed; no second region exists; no penetration test or SOC 2 audit has happened.
- The answer sheet at the gate had 1 "yes" of 283; most answers are "planned" or "no".
- SOC 2 criteria ids were proposed without access to the AICPA text; vendor pages were read through a summarising tool.
- Zero data retention is confirmed with no vendor.
- Cross-region web single sign-on needs a restart on the home app; webhooks and mail need per-region setup; moving a company between regions is not possible.

**A human must:**
1. Answer a real security questionnaire from `docs/security/` without engineering changes ("Seen working").
2. Reread the vendor pages behind each "verified" fact; check the CAIQ and SOC 2 ids.
3. Adopt or edit the draft policies (proposed owner Luís); commission a penetration test; choose the SOC 2 compliance tool from pre-seed quotes before the Month 12–15 Type I target (`D-127`, `#63`).
4. Before a real deployment: SES production access and DKIM per region, WorkOS and Nango webhooks per region, web hosting per region, directory entries, Terraform inputs.
5. Legal review (see the M8 list), including the customer agreement.

## Open questions

1. **Runtime (D-008, Bun).** `AGENTS.md` 1.2 now names Bun. `onnxruntime-node` Silero VAD + Smart Turn inference ran and was load-benchmarked on Bun (`D-113`, `bench/reports/2026-11-28-practice-cpu-sizing.md`), and `opus-decoder` WASM, inbound `Bun.serve` TLS, outbound `DeepgramAsr` TLS, dual sources (`mic+system`), and `>200`-stream limits are now measured on Bun (`D-116`, `bench/reports/2026-11-29-gateway-load-tls-vendor.md`: `100`–`150` streams clean on `1 vCPU / 2 GiB`; `opus-decoder` WASM hits `RangeError: Out of memory` near ~`210` decoders in `2 GiB`). Node 22 (end of life 2027-04-30) is still pinned in `.nvmrc` for client tooling; move it in M1.
2. *(Closed by D-009.)*
3. **Room beam has no source name** in `sources` / `vad.source` (13.1); contracts allow only `mic` and `system` (needed in M7).
4. **Unspecified bodies:** `/me`, `/company/*`, `/health`, `/ready`, the `POST /sessions` request, the `/dev/.../say` response, the `DELETE /me/data` job-id field. (`/me/words`, `/me/reports`, `/me/digest`: closed by D-012.)
5. *(Closed by D-011: UUIDs.)*
6. **Contract choices made in T1, to confirm:** `Card.expression`, `meaning`, `example`, `said` and `meeting_id` are nullable; every field shown in an example is required (including `meeting_hint`); `card.feedback.verdict` values come from 11.3; `client.kind`, `session.stop.reason` and `error.code` are free strings; frame sequence byte order and the down-audio header are not specified by 13.1; `doa.energy` range and the `at_ms` clock are undefined.
7. **Housekeeping:** the worktree `.claude/worktrees/agent-af93f6d8b2a5be50a` holds uncommitted formatter changes to copies of `AGENTS.md` and `docs/` (not on main). Safe to discard by hand.
8. **Infrastructure, before any real plan or apply (human — `#35`, `#77`):** Terraform now covers the non-owner `ignis_app` role (`migrate.tf` + `migrate.ts --app-login`), `scripts/aws-provision-secrets.sh` (bootstraps empty `DATABASE_URL` / `SESSION_SIGNING_KEY`, runs the migration task, and rotates the DB login password cleanly), S3 state backend examples (`infra/terraform/envs/*.s3.tfbackend.example`), ALB path routing to `practice` (`alb_listener_rule.practice`), `D-113`/`D-116` task sizing (`1024/2048` for `practice` and `gateway`), `tts_voice_es_419`, and `vpc_interface_endpoints_enabled` (`false` in staging examples to save NAT/endpoint hours). Still awaiting the human first AWS `plan`/`apply`: register domain and create ACM TLS certificate (`certificate_arn`), create the per-stack S3 state bucket, populate empty vendor API secrets and run `scripts/aws-provision-secrets.sh --init-secrets --run-migrate`, and confirm live AWS availability of the Valkey `8.1` engine, PostgreSQL `17` parameter group, and `db.t4g.medium` / `cache.t4g.micro` instance types in `sa-east-1`.
9. *(Closed in M1 T1.)*
10. *(Closed by D-010.)*
11. *(Closed by D-009.)*
12. **macOS tap, still to do before real use:** it records everything playing, not only the call app (as Windows loopback does; 10.4 accepts this); Ignis's own sound played through the webview would be captured (matters before F6 "in my ear" and M5); switching output device mid-call can silence it without a warning; on a real Mac check that the audio indicator does not light before the session is accepted, and that system audio does not shut itself off because excluding Ignis's own process failed. On Windows a missing chosen output device still falls back to the default silently.
13. **Recogniser findings that affect the M2 choice (official vendor docs verified 2026-11-28, #13 / D-109; full M2 benchmark not yet run):**
    - ElevenLabs: resolved (D-106, #15) — benchmark `elevenlabs:scribe_v3_live` only (documents mid-sentence code-switching; `scribe_v2_realtime` dropped).
    - Gladia switches language per utterance only; paid plans (Starter, Growth, Enterprise) store audio/transcripts for 3 weeks by default (core API metadata 1 year) and ZDR is Enterprise-only (conflicts with 8.4 "zero or minimal retention" on non-Enterprise plans); Growth and Enterprise are never trained on by default while Starter/Free pricing vs security pages conflict on self-serve opt-out; EU (France/OVH) and US clusters; code sends a best-effort session DELETE.
    - Soniox processes streaming audio transiently with zero retention of raw audio and transcripts by default (Async API stores up to 30 days only when configured), keeps content-free ops/billing metadata, never trains on customer audio/transcripts/metadata, and offers US/EU/JP/IN residency (`stt-rt.soniox.com` region and signed DPA unconfirmed); AssemblyAI provides streaming ZDR (minimal ops/billing metadata kept) only on accounts opted out of model training (paid Owner/Admin Dashboard -> Data Controls for future requests; EU servers and HIPAA BAA excluded by default; non-opted-out files may train after PII redaction); ElevenLabs retains by default with Enterprise-only Zero Retention Mode (`enable_logging=false` sent only when `IGNIS_ELEVENLABS_ZERO_RETENTION=true`) and trains on self-serve unless "Improve the models for everyone" is toggled off in Data use (Enterprise excluded by default); Deepgram docs (2026-11-28) say `mip_opt_out=true` gives zero retention for audio/transcripts and `redact_usage=true` redacts keyterms from 90-day usage logs (both sent by code), but self-serve ToS does not contractually bind zero retention, excludes Your Content from confidentiality (§10.1), restricts competitive benchmarking (§2.4; needs a lawyer before the M2 benchmark), and has no public DPA (deferred until real investors or customers). Commercial customer use requires contracted ZDR and signed DPAs across whichever vendor wins M2; synthetic/consented M2 benchmarks may run with account opt-outs enabled.
    - Soniox and AssemblyAI bill for open-stream time, so per-audio-hour prices understate them.
14. **Spec points found while writing the M3 fixtures** (provisional readings in `bench/fixtures/README.md`): the judge output schema now supports `candidates` (`judge.v2.md`, `CANDIDATE_SIGNALS`, D-111 / #21, extending 13.3 to include `says_unknown`); the spec still has no separate signal for an asked or switched word outside the lexicon, and an ask that names nobody has no signal.
15. **Model vendors, data retention (#17, D-107; official docs verified 2026-11-28):** Anthropic Commercial API does not train by default and deletes within 30 days (ZDR via sales); OpenAI API does not train by default (`store=false` sent) and keeps abuse-monitoring logs up to 30 days (ZDR via prior approval); Google Gemini API (Paid Services) does not train and keeps abuse-monitoring logs 55 days (ZDR requires Vertex AI under Cloud DPA; **unpaid Gemini keys allow training and human review, which 8.2 forbids** — `IGNIS_GOOGLE_TRAINING_OFF=confirmed` is enforced outside dev). Acceptable for synthetic benchmarks and internal dev with a paid key; commercial customer use requires contracted ZDR/DPA. Also note upcoming **Gemini 4 Helium** (expected faster and cheaper than current candidates).
16. **Word lists, false friends and asking patterns (#19, reviewed 2026-11-28):** initial review and fixes applied to `services/core/src/intelligence/data/` (`false_friends.ts`, `languages.ts`, `concepts.ts`, `dev_glossary.ts`); full human native-speaker review and 200 real moments (16.2) still pending.
