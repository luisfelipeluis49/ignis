# Phase 1 Assessment: Migrating Cloud Infrastructure from AWS to GCP (Issue #109)

- **Date:** 2026-11-28 (Phase 1 assessment; outcome recorded in `D-114`)
- **Outcome (`D-114`, `2026-11-28`):** **Option A selected — Stay on AWS.** Reaffirms `D-003` (AWS) and `D-004` (Amazon RDS PostgreSQL); declines full GCP migration (`#109` closed); keeps Dec 2 MVP local (`D-105`).
- **Context:** `D-105` (2026-11-28) keeps the Dec 2, 2026 MVP demo running locally first while evaluating an AWS-to-GCP move (`D-003` stands until a new decision is approved). Available GCP billing credit context: **`366.00 BRL`** (~US$61–66 at late-Nov 2026 USD/BRL `5.55–6.00`).
- **Scope:** Complete audit of every AWS touchpoint in the repository, WebSocket 180-minute session vs. Cloud Run 60-minute limit audit, GCP service mapping & `southamerica-east1` pricing/constraints (checked `2026-11-28`), three-option cost & runway comparison, reversibility plan, recommendation, and open Phase 1 approval questions for Luís.

---

## 1. Complete Inventory of AWS Touchpoints in the Repository

Every file below was inspected directly on `main` (`7cf67dc`).

### 1.1 Application, Database, & Directory Code

| Path | Lines | Current AWS Dependency / Constraint | Migration Impact |
|---|---:|---|---|
| `services/core/src/integrations/s3.ts` | 58 | `S3Objects` implements `ObjectStore` with `@aws-sdk/client-s3` (`PutObjectCommand`, `DeleteObjectCommand`, `GetObjectCommand`) and `@aws-sdk/s3-request-presigner` (`getSignedUrl`, capped at `1..86_400` s). | Add a sibling `GcsObjects` adapter behind `ObjectStore` (keep `S3Objects` for reversibility). |
| `services/core/src/integrations/objects.ts` | 56 | `createObjects()` checks `IGNIS_ENV`, `IGNIS_EXPORTS_BUCKET`, and `AWS_REGION` to construct `S3Objects`. | Dispatch by provider/env (`GCS`/`S3`, `IGNIS_REGION` or `AWS_REGION`). |
| `services/core/src/integrations/ses.ts` | 43 | `SesEmail` implements `EmailPort` with `@aws-sdk/client-sesv2` (`SESv2Client`, `SendEmailCommand` naming `ConfigurationSetName` with `TlsPolicy: REQUIRE`). | GCP has no native SES equivalent; add a new `EmailPort` adapter (or keep standalone SES). |
| `services/core/src/integrations/email.ts` | 150 | `createEmail()` requires `IGNIS_ENV`, `IGNIS_EMAIL_FROM`, `AWS_REGION`, and `IGNIS_EMAIL_CONFIGURATION_SET` to construct `SesEmail`. | Dispatch by configured mail provider; preserve TLS-required semantics (`D-023`). |
| `services/core/src/config.ts` | 305 | `loadRegion()` (lines 55–62) requires `AWS_REGION` outside `dev` and enforces `/^[a-z]{2}(-[a-z]+)+-[0-9]$/` (`"AWS_REGION must be an AWS region name"`). **Rejects `southamerica-east1`**. `TRAINING_OFF_VARIABLES` already includes `google: "IGNIS_GOOGLE_TRAINING_OFF"` for Gemini paid keys. | Introduce provider-neutral `IGNIS_REGION` (accepting `AWS_REGION` fallback) and allow both AWS and GCP region names (`^[a-z]+-[a-z]+[0-9]$` alongside `^[a-z]{2}(-[a-z]+)+-[0-9]$`). |
| `services/core/src/region.ts` | 13 | Sets `DEV_REGION = "sa-east-1"`; header comment states each deployment serves one AWS region (`D-093`, `D-099`). | Update comment/default strategy while preserving `sa-east-1` dev compatibility if desired. |
| `services/core/src/storage/operator.ts` | 386 | `companyCommand()` (line 295) reads `loadRegion(process.env, ...)` (`// The deployment's region (AWS_REGION)`); `seedDev()` defaults to `DEV_REGION`. | Automatically follows `loadRegion()` update. |
| `services/core/src/storage/db.ts` | 118 | `openDb()` connects as non-owner, non-superuser, `NOBYPASSRLS` role (`IN ROLE ignis_app`) and fails closed via `checkRole()` (`rolsuper OR rolbypassrls OR pg_has_role(current_user, 'ignis_owner', 'MEMBER')`). | Standard PostgreSQL; verify Cloud SQL `postgres` (`cloudsqlsuperuser`) creates `ignis_owner`/`ignis_app` identically. |
| `services/core/src/storage/migrate.ts` | 155 | Runs as DB master/owner (`rds` master secret on AWS), creates `ignis_owner` and `ignis_app` (`NOLOGIN NOSUPERUSER NOBYPASSRLS`), applies SQL under `SET LOCAL ROLE ignis_owner`, and `--app-login` creates/updates backend `LOGIN` role `IN ROLE ignis_app`. | Standard PostgreSQL; works identically on Cloud SQL via `postgres` (`cloudsqlsuperuser`). |
| `services/core/src/storage/migrations/0004_companies.sql` | 425 | Line 58 backfills M4 rows into `companies` with `'sa-east-1'`. | Existing historical migration SQL stays untouched; `0030_region_and_retention.sql` (113 lines) matches `companies.region = deployment` dynamically as `text`. |
| `services/core/src/storage/migrations/0012_voice.sql` | 158 | Line 2 notes `voiceprints.embedding` is AES-256-GCM encrypted `bytea` rather than `vector(192)`. **No migration currently executes `CREATE EXTENSION vector;`** (`pgvector` is documented as available for future use). | Cloud SQL PostgreSQL 17 natively supports `pgvector`; no migration break today. |
| `services/directory/src/` | 293 | 6 files (`config.ts` 57, `domain.ts` 29, `entries.ts` 63, `limit.ts` 26, `main.ts` 20, `server.ts` 98). **`entries.ts:32` hard-codes `const REGION = /^[a-z]{2}(-[a-z]+)+-[0-9]$/;` — rejects GCP regions like `southamerica-east1`!** `server.ts:71-75` uses `IGNIS_DIRECTORY_PROXY_HOPS` with `x-forwarded-for`. | Update `REGION` regex in `entries.ts` and verify `X-Forwarded-For` proxy-hop behavior behind GCP External ALB (`2` IPs appended or client+LB IP — check hop count!). |
| `services/core/package.json` | 36 | Pins `@aws-sdk/client-s3: "3.1166.0"`, `@aws-sdk/client-sesv2: "3.1166.0"`, `@aws-sdk/s3-request-presigner: "3.1166.0"`. | Keep or conditionally retain alongside GCP/email dependencies; check `docs/DECISIONS.md` dependency rule (`AGENTS.md` 17.7). |
| Tests & scripts (`.env.example`, `scripts/*.sh`, `bench/gateway-load/*`, `services/core/test/*`, `services/directory/test/*`) | — | `.env.example`, `scripts/dev.sh`, `scripts/e2e.sh`, `scripts/create-company.sh`, `scripts/demo-m3..m9.sh`, `bench/gateway-load/{loadgen.ts,run.mjs}`, and unit/region/datajobs/identity/directory tests pass `AWS_REGION` and `"sa-east-1"` / `"us-east-1"`. | Keep `AWS_REGION` supported as fallback to `IGNIS_REGION` so existing tests and scripts remain intact. |

### 1.2 Container & Build Files

| Path | Lines | Current AWS Dependency | Migration Impact |
|---|---:|---|---|
| `infra/docker/Dockerfile` | 41 | Line 32 fetches `https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem` into `/etc/ssl/rds-global-bundle.pem` for RDS `sslmode=verify-full`. | On GCP: Cloud SQL uses per-instance CA (`server-ca.pem` injected at runtime/secret) **or** Cloud SQL Auth Proxy (Unix socket / localhost TCP, where TLS is terminated by the proxy). `Dockerfile` should not bake RDS-only CA as the sole DB truststore. Also note `subprocessors.yaml:374` lists `truststore.pki.rds.amazonaws.com`. |
| `infra/docker/directory.Dockerfile` | 17 | Generic `oven/bun:1.4.5`; expects `/bin/sh` to materialize `IGNIS_DIRECTORY_ENTRIES` into `IGNIS_DIRECTORY_FILE` at start. | Fully cloud-agnostic; note Cloud Run / GKE supports custom entrypoint/args or passing entries via secret/volume mount. |

### 1.3 Infrastructure as Code & Tests (`infra/terraform/` — 31 files, 3,640 lines total)

| File(s) | Lines | Resources / Role |
|---|---:|---|
| `infra/terraform/versions.tf` | 29 | Terraform `~> 1.17`, `hashicorp/aws ~> 6.0`, partial `s3` backend, `allowed_account_ids` prod/staging guard. |
| `infra/terraform/variables.tf` | 461 | Stack variables, AWS region regex, 12-digit `aws_account_id`, `D-048` `gateway_desired_count` in `{0,1}`, `D-001` no-default model/TTS checks, training-off gates, `certificate_arn`, `export_expiry_days` `1..7`, `directory_*` validation. |
| `infra/terraform/network.tf` | 117 | 2-AZ VPC, 2 public + 2 private subnets, IGW, 1 NAT Gateway + EIP, S3 Gateway Endpoint, Interface Endpoints (`ecr.api`, `ecr.dkr`, `secretsmanager`). |
| `infra/terraform/security.tf` | 123 | Security groups & ingress/egress rules for ALB, `gateway`, `workers`, `practice`, RDS (`5432`), ElastiCache (`6379`), VPC endpoints (`443`). |
| `infra/terraform/data.tf` | 174 | Parameter group (`rds.force_ssl=1`, zero user-text logging), RDS PG17 (`db.t4g.medium`, 20–100 GB gp3 encrypted, `manage_master_user_password=true`, 7d PITR, Multi-AZ toggle), Valkey 8.1 (`cache.t4g.micro`, `maxmemory-policy=noeviction`, transit+at-rest TLS, `snapshot_retention_limit=0`), S3 exports bucket (public access blocked, AES256, 1–7d lifecycle, `DenyInsecureTransport`). |
| `infra/terraform/ecs.tf` | 160 | ECR (`IMMUTABLE`, `scan_on_push`), CloudWatch log groups (30d), ECS cluster, task definitions & Fargate services (`gateway` capped at `min(desired_count, gateway_desired_count)`, `workers`, `practice` gated on `practice_model` + `tts_engine`). Note: `task_cpu=512, task_memory=1024` predates `D-113` (`1024 / 2048` Fargate or `1 vCPU / 1 GiB` GCP). |
| `infra/terraform/alb.tf` | 99 | ALB (`idle_timeout = 4000` s max for WebSockets), target groups (`/v1/health`), path rule `/v1/practice/*` -> `practice`, HTTPS listener (`ELBSecurityPolicy-TLS13-1-2-2021-06`), HTTP->HTTPS redirect. |
| `infra/terraform/email.tf` | 60 | SESv2 configuration set (`tls_policy = "REQUIRE"`), domain identity, `gateway_task` + `workers_task` IAM policies scoped to `ses:SendEmail` from `no-reply@<email_domain>`. |
| `infra/terraform/iam.tf` | 158 | Empty Secrets Manager secrets (`DATABASE_URL`, `SESSION_SIGNING_KEY`, `DEEPGRAM_API_KEY`, model keys, TTS keys, Nango, WorkOS), ECS execution role + secrets policy, `gateway_task` (`s3:GetObject` on `exports/*`), `workers_task` (`s3:PutObject`, `s3:DeleteObject` on `exports/*`). |
| `infra/terraform/migrate.tf` | 83 | One-off Fargate migration task definition (`src/storage/migrate.ts --app-login`) reading RDS master secret (`PGUSER`/`PGPASSWORD`) and `APP_DATABASE_URL`, verifying TLS via `/etc/ssl/rds-global-bundle.pem`. |
| `infra/terraform/directory.tf` | 21 | Optional `module.directory` toggle (`directory_enabled = true`). |
| `infra/terraform/outputs.tf` | 71 | Outputs ALB DNS, ECR URL, RDS address & master secret ARN, Valkey endpoint, exports bucket, ECS migration args, SES DKIM tokens, webhook URLs, directory outputs. |
| `infra/terraform/modules/directory/{main,variables,outputs}.tf` | 341 | Directory ECR (`258`+`76`+`7`), ALB (HTTPS only, **no access logs**), target group, **AWS WAFv2 regional rate-based rule** (429 per IP, `sampled_requests_enabled=false`), Fargate task (`256/512`, writes `IGNIS_DIRECTORY_ENTRIES` via `/bin/sh`). |
| `infra/terraform/envs/*.example` | 115 | 8 example files (`{prod,staging}-{sa,us}-east-1.{s3.tfbackend,tfvars}.example`). |
| `infra/terraform/tests/*.tftest.hcl` | 1,495 | 4 mocked Terraform test suites (`directory` 87, `regions` 333, `secrets` 965, `staging` 110). |
| `infra/terraform/{check.sh,residency-check.sh,.gitignore,.terraform.lock.hcl}` | 133 | `check.sh` (`28`) runs `residency-check.sh` (`66`), `fmt`, `init -backend=false`, `validate`, `test` in `hashicorp/terraform:1.17.2`. `residency-check.sh` greps for AWS cross-region replication/copy resources and `region != var.region`. |

### 1.4 Documentation, Security Artifacts, & Decisions

- **`AGENTS.md` (1,290 lines):** Section 5.3/5.9/5.10, Section 10.1 (RDS PG17, ElastiCache Valkey, AWS ECS Fargate), Section 10.3 (Bedrock note), Section 10.10 (AWS service table, `D-003` AWS rationale, `D-004` RDS rationale, monthly platform cost estimate `$550–850` pilot / `$1.5–2.4k` at 1,000 seats), Section 14 (`AWS_REGION`).
- **`infra/README.md` (362 lines):** Documents AWS account separation, `AWS_REGION`, ECR pushes, SES sandbox/DKIM/TLS `REQUIRE`, `ecs run-task` migration with `rds-global-bundle.pem`, ALB `/v1/practice/*` routing (`D-021`), single gateway (`D-048`), and `practice` `task_cpu=512`.
- **`docs/security/subprocessors.yaml` (562 lines):** Lists `aws` (`status: decided`, `hosts: [truststore.pki.rds.amazonaws.com]`, `sdk: ["@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"]`) and `aws-ses` (`status: decided`, `sdk: ["@aws-sdk/client-sesv2"]`). Note: `scripts/security-docs.ts` (`scripts/security-docs.sh --check`) fails CI if any outbound host or vendor SDK called in `services/`, `apps/`, `packages/ui/src/`, `crates/`, `device/`, or `infra/docker/` is missing from `subprocessors.yaml`.
- **`docs/security/answers.src.txt` (399 lines):** Uses `@aws` alias and 16+ CAIQ v4.1.0 answers citing `infra/terraform/*` (`$rds`, `$backup`, `$cache`, `$s3`, `$dbssl`, `$private`, `$tls`, `$ecr`, `$immut`, `$logs`, `$secrets`, `$accounts`, `$sg`, `$multiaz`, `$waf`, `email.tf`).
- **`docs/DECISIONS.md` (328 lines):**
  - `D-003`: AWS is the cloud (10.10).
  - `D-004`: Amazon RDS for PostgreSQL (not Supabase — plain Postgres).
  - `D-021` / `D-035`: Load balancer routes `/v1/practice/stream` to `practice`.
  - `D-023`: Domain/SES sender placeholders; TLS enforced.
  - `D-048`: One gateway instance during pilots (stateful in-memory grouping/rooms).
  - `D-078`: Export via 24h presigned link, jobs kept 7 days.
  - `D-093`–`D-099`: Per-region residency, build any region (`sa-east-1`/`us-east-1`), global region directory, retention policies, CAIQ 4.1.0, draft policies, `403 wrong_region`.
  - `D-105`: Dec 2 MVP demo runs locally first; AWS->GCP move is a backlog item to assess; `D-003` stands until a new decision.
  - `D-113`: Locks `practice` `MAX_SESSIONS = 10` (`MAX_WAITING_CALLS = 20`) in `services/core/src/practice/voice.ts`, sized at **`1 vCPU / 1 GiB` (GCP)** or `1024 CPU / 2048 MiB` (ECS Fargate); IaC edits deferred to `#109`.

---

## 2. WebSocket 180-Minute Session vs. Cloud Run 60-Minute Limit Audit

### 2.1 Observed Server & Client Behavior

1. **Server Session Limits (`services/core/src/config.ts:162`, `services/core/src/gateway/sessions.ts:55-70, 249-257, 1344-1368`):**
   - `IGNIS_SESSION_MAX_MINUTES` defaults to **`180` minutes** (`10_800_000 ms`), measured from `session.startedAt` (first `session.start`).
   - All live meeting state (`Sessions.all`, `Capture`, `FastPath`, `RoomMeeting`, `SessionRecord`) lives **in gateway process memory only** (`sessions.ts:2`).
   - When a WebSocket disconnects unexpectedly (including Cloud Run killing the connection at 60 minutes), `Connection.closed(code)` immediately runs `this.endCapture()`:
     - Closes `FastPath` (discards sliding context window & pending Tier-2 judge timers),
     - Closes all Deepgram ASR WebSocket connections (`Source.close()`),
     - Stops `ListenerMeter`, leaves `meetings.join()` group, calls `leaveRoom()`, and deletes the Valkey pack (`forgetPack()`).
   - `Session` stays in gateway memory for **`UNCONNECTED_SESSION_TTL_MS = 5 * 60_000` (5 minutes)** preserving `startedAt`, `sequences`, `shown`, `listened`, `meetingId`, `room`, and `record` (`SessionRecord`).
   - Crucially, while `SessionRecord` (`record.ts`) publishes `sentence` and `intervention` jobs to Valkey Streams incrementally, **`stopped` (which triggers the post-meeting `conversation_report` and `usedOnYourOwn` learning transitions) is ONLY emitted by `SessionRecord.finish()` from in-memory arrays**. If the session is evicted or routed to another container instance, the report and `usedOnYourOwn` updates are permanently lost.

2. **Desktop & Room Device Clients (`crates/ignis-capture/src/{net.rs,driver.rs,session.rs,config.rs}`, `apps/desktop/src-tauri/src/controller.rs`, `device/roomd/src/service.rs`):**
   - `net.rs:406-413` treats any socket close other than `4001` (`Replaced`) or `1000` with reason `"expired"` (`SessionLost`) as `Failure::Retry("socket_closed")`.
   - `driver.rs:107-120, 274-338` emits `ConnectionState::Reconnecting` (desktop UI shows `"reconnecting"` warning in `controller.rs:737-738`; room LED ring pulses `Light::Paused` and clears pending phone `knock` in `roomd/src/service.rs:402-406`), resets voice playback, **discards all audio packets captured while disconnected** (`driver.rs:324`), backs off from `500 ms` to `8 s` (up to `reconnect_window = 4 min`), reconnects to `stream_url`, and **re-sends `session.start`**.
   - **If reconnect hits the SAME gateway instance within 5 minutes:** `sessions.ts:653-794` accepts `session.start` (`capture` is `null`), preserves `sequences` and `SessionRecord`, re-opens Deepgram ASR streams, builds a **fresh empty `FastPath`** (losing prior conversation context in the fast-path ring buffer), re-runs `planner.plan()`, and emits `session.state: active`. (`Connection.seq` and `Inner.seq` both reset to `0`, so event sequencing works.)
   - **If reconnect hits a DIFFERENT Cloud Run instance (or a rolled/restarted container):** `Sessions.find()` returns **`404 not_found`**. `net.rs:62` maps `404` to `Failure::SessionLost` (`is_fatal() == true`), immediately killing the desktop or room meeting with `not_found` and losing the post-meeting report!

3. **Room Phone Web Client (`apps/web/src/room.ts`):**
   - **CRITICAL GAP:** `apps/web/src/room.ts:157` sets `closed: () => finish("lost")` (`over = true`, wipes `panel` back to `JOINING`, sets `phase: "lost"`). **The phone web client has zero auto-reconnect logic.** Any 60-minute Cloud Run disconnect kicks every phone participant out of the room meeting, requiring a manual click to rejoin AND a physical room button press within 30 seconds (`D-067`) to re-admit them.

4. **Browser Voice Enrolment (`apps/web/src/voice.ts`) & Practice (`services/core/src/practice/server.ts`):**
   - Voice enrolment takes 8–30 seconds (unaffected by 60-min timeout).
   - Practice sessions have `HARD_STOP_MS` = ~7 minutes (`services/core/src/practice/loop.ts`) and store session metadata in Valkey (`practice/registry.ts`), so Cloud Run's 60-minute limit does not affect `practice` (though `prompted` targets in `practice/server.ts:434` are process-local).

### 2.2 Cloud Run Constraint & Compute Comparison

Official Cloud Run documentation (`https://cloud.google.com/run/docs/tutorials/websockets`, `https://cloud.google.com/run/docs/configuring/request-timeout`, checked `2026-11-28`) confirms:
- Cloud Run treats WebSockets as long-lived HTTP requests capped at a **60-minute (3,600 s) hard timeout** (default 5 min). Cloud Run **forcefully closes** even healthy WebSockets at 60 minutes.
- `--session-affinity` is best-effort only; rolling revisions or scale events still break single-instance pinning.

| Compute Option (for `gateway`, `workers`, `practice`) | >60-Min WebSockets (180 min) | Stateful `D-048` Single `gateway` | `workers` (`XREADGROUP` loop, no HTTP server) | `practice` (`D-113`: `1 vCPU / 1 GiB`, `MAX_SESSIONS=10`) |
|---|---|---|---|---|
| **Cloud Run (Services + Worker Pools)** | **Fails natively at 60 min** (forced close; breaks `room.ts` phones, drops ~1–3s audio & `FastPath` context, fatal `404` if routed to new revision/instance). | Fragile (`min=1, max=1`, rolling deploy briefly creates 2 revisions -> `404` on reconnect). | Supported via **Cloud Run Worker Pools** (continuous non-HTTP workers) or Cloud Run Service with `--cpu-allocation=always` + synthetic `/v1/health`. | **Great fit**: max session ~7 min; `1 vCPU / 1 GiB` supported; can run `min=0` (idle $0) or `min=1` (`~$63/mo`). |
| **Compute Engine (Single VM or 1-instance MIG + External ALB)** | **Supported** (External ALB backend timeout configurable far beyond 3,600 s; WebSocket stays open 180+ min). | **Exact match** for `D-048` stateful `gateway` (zero 60-min disconnects). | Runs as systemd/container alongside or on dedicated small VM. | Runs as container (`--cpus=1 --memory=1g` per `D-113`). |
| **GKE Autopilot (+ External ALB)** | **Supported** (Gateway API / Ingress `BackendConfig` timeout > 3,600 s). | Supported (`replicas: 1`, `Recreate` strategy avoids split-brain). | Native Kubernetes `Deployment` (no HTTP endpoint needed). | Native `Deployment` (`1 vCPU / 1 GiB` Pod requests). |

---

## 3. GCP Service Mapping, Constraints & Pricing (`southamerica-east1`)

All GCP documentation and pricing verified against `cloud.google.com` on **`2026-11-28`**.
Note: `southamerica-east1` (Osasco / São Paulo, Brazil) carries a Tier 2 / regional pricing premium (~30–50% above `us-central1`) and satisfies Ignis `D-093` data-at-rest residency (`https://cloud.google.com/about/locations`, `https://cloud.google.com/terms/data-processing-addendum`, checked `2026-11-28`).

### 3.1 Compute

- **Cloud Run (`https://cloud.google.com/run/pricing`, checked `2026-11-28`):**
  - `southamerica-east1` is **Tier 2**:
    - Instance-based / always-allocated CPU (`--cpu-allocation=always`, `min-instances >= 1`): **`$0.00002160 / vCPU-sec`** (`$0.07776/vCPU-hr` ≈ **`$56.76/vCPU-mo`** at 730 h) + **`$0.00000240 / GiB-sec`** (`$0.00864/GiB-hr` ≈ **`$6.31/GiB-mo`**).
    - Request-based billing: **`$0.00003360 / vCPU-sec`** + **`$0.00000350 / GiB-sec`**.
  - **1 × `1 vCPU / 1 GiB` always-on service (`practice` per `D-113` or `gateway`):** **`$63.07/mo`** (plus `$6.31/mo` per extra GiB RAM).
  - **Worker Pools (`workers`):** Dedicated continuous Cloud Run resource without HTTP ingress (`https://cloud.google.com/run/docs/deploying-worker-pools`, checked `2026-11-28`); otherwise a Cloud Run Service requires adding a health HTTP server + `--min-instances=1 --cpu-allocation=always`.
- **Compute Engine (`https://cloud.google.com/compute/pricing`, checked `2026-11-28`):**
  - `e2-small` (2 shared vCPUs = 50% physical CPU, 2 GiB RAM): **`$0.016752855/hr`** ≈ **`$12.23/mo`**.
  - `e2-medium` (2 shared vCPUs = 100% of 1 physical CPU, 4 GiB RAM): **`$0.03350571/hr`** ≈ **`$24.46/mo`**.
  - Disks in `southamerica-east1` (`pd-balanced` `~$0.15/GB-mo`, `pd-standard` `~$0.06/GB-mo`); in-use external IPv4 `$0.005/hr` (`$3.65/mo`). (Note: GCP Always Free `e2-micro` applies only to `us-west1`/`us-central1`/`us-east1`, **NOT** `southamerica-east1`.)
- **GKE Autopilot (`https://cloud.google.com/kubernetes-engine/pricing`, checked `2026-11-28`):**
  - Cluster management fee: `$0.10/hr` (**`$73.00/mo`**), offset by a `$74.40/mo` GKE free-tier credit for **1 cluster per billing account** (a 2nd cluster for staging pays `$73.00/mo`).
  - Autopilot pods in `southamerica-east1`: **`$0.0445/vCPU-hr`** (`$32.49/vCPU-mo`) + **`$0.0049225/GiB-hr`** (`$3.59/GiB-mo`) + `$0.0001389/GiB-hr` ephemeral SSD.

### 3.2 Cloud SQL for PostgreSQL 17 (`southamerica-east1`)

Verified via `https://cloud.google.com/sql/pricing`, `https://cloud.google.com/sql/docs/postgres/extensions`, `https://cloud.google.com/sql/docs/postgres/users`, `https://cloud.google.com/sql/docs/postgres/configure-ssl` (checked `2026-11-28`):
- **PG 17 + `pgvector`:** Both supported (`CREATE EXTENSION vector;` available when needed).
- **Non-owner app role + RLS (`db.ts`, `migrate.ts`):** Supported. Cloud SQL `postgres` belongs to `cloudsqlsuperuser` (not `SUPERUSER`, no `BYPASSRLS` unless explicitly set), and `CREATE ROLE ignis_owner/ignis_app NOLOGIN NOSUPERUSER NOBYPASSRLS` + `SET ROLE` + `ALTER TABLE ... FORCE ROW LEVEL SECURITY` work as standard PostgreSQL.
- **Networking & TLS:** Supports Private IP (VPC peering) and Private Service Connect (PSC). With `sslmode=verify-full`, the client must use `server-ca.pem` (per-instance CA) **and** connect via the matching `.sql.goog` SAN/DNS name (raw private IPs fail `verify-full` hostname verification unless DNS/SAN matches), or connect via Cloud SQL Auth Proxy (`Unix socket` or local TCP proxy, which handles TLS + IAM verification automatically).
- **Pricing in `southamerica-east1` (Enterprise edition, 730 h/mo):**
  - **Shared-core (Zonal only, no SLA, no CUDs, demo/staging only):**
    - `db-f1-micro` (shared vCPU, 0.6 GiB RAM): `~$0.016–0.018/hr` (**`~$12–13/mo`** compute; too tight for Postgres 17 + 3 service pools).
    - `db-g1-small` (shared vCPU, 1.7 GiB RAM): `~$0.035/hr` (**`~$25.55/mo`** compute + 20 GB SSD `~$3.40–3.80/mo` + backups `~$0.80/mo` ≈ **`~$30/mo`**).
  - **Dedicated-core (`us-central1` base `$0.0413/vCPU-hr + $0.007/GiB-hr`, `southamerica-east1` ~1.5× verified against `db-standard-4` at `~$296/mo` Zonal):**
    - `db-custom-1-3840` (1 vCPU / 3.75 GiB): Zonal **`~$74/mo`**, **HA (Regional Multi-Zone) `~$148/mo`** + 20 GB HA SSD & backups `~$8/mo` = **`~$156/mo`**.
    - `db-custom-2-7680` (2 vCPU / 7.5 GiB, closest to `db.t4g.medium`): Zonal **`~$148/mo`**, **HA `~$296/mo`** + HA storage ≈ **`~$305/mo`**.

### 3.3 Memorystore for Valkey (`southamerica-east1`)

Verified via `https://cloud.google.com/memorystore/docs/valkey/pricing`, `https://cloud.google.com/memorystore/docs/valkey/cluster-mode`, `https://cloud.google.com/memorystore/docs/valkey/in-transit-encryption` (checked `2026-11-28`):
- **Availability & Capabilities:** Available in `southamerica-east1`. Supports Valkey Streams (`XADD`/`XREADGROUP`), `maxmemory-policy = noeviction`, and TLS (`rediss://`, port 6379, regional CA bundle `southamerica-east1.pem`) with **no persistence/snapshots** (`D-084` / `AGENTS.md` 8.4).
- **Critical Client Constraint (`Cluster Mode Disabled`):** `services/core` uses `new Redis(redisUrl)` (`iovalkey` standalone client, not `Redis.Cluster`). Therefore, Memorystore for Valkey **must** be created with **`cluster-mode-disabled` (standalone single-shard)** unless `services/core` is refactored to cluster mode with `{hash_tag}` key co-location.
- **Pricing in `southamerica-east1` (730 h/mo):**
  - `shared-core-nano` (1.4 GB, **no SLA**, dev/staging only): **`$0.0318/hr` = `$23.21/mo`** (1 node).
  - `standard-small` (6.5 GB, production SLA): **`$0.1425/hr` = `$104.03/mo`** (1 primary, 0 replicas) or **`$208.05/mo`** (with 1 HA replica).
  - *Cost impact:* Smallest SLA-backed Memorystore Valkey (`$104/mo`) is **~7× AWS ElastiCache `cache.t4g.micro` (`~$12–15/mo`)**.

### 3.4 Storage, Registry, Secrets, Networking, & Observability

- **Cloud Storage (`https://cloud.google.com/storage/pricing`, `https://cloud.google.com/storage/docs/authentication/v4-signing-custom`, checked `2026-11-28`):**
  - `southamerica-east1` regional Standard storage: `~$0.026–0.04/GB-mo` (exports < 1 GB/mo ≈ `<$0.10/mo`).
  - **V4 Signed URL caveat (`D-078`):** `S3Objects.link()` caps expiry at `86_400` s (24h). IAM Credentials **`signBlob`** (`roles/iam.serviceAccountTokenCreator` — keyless, zero static secrets) uses Google-managed SA keys that rotate frequently, limiting signed URLs to **12 hours max**. Because `GET /me/jobs/{id}` generates a fresh link on request (`docs/DECISIONS.md:272`), capping GCS `signBlob` links at ≤ 12 hours (or ≤ 1 hour) works without storing keys; alternatively, GCS HMAC keys support up to 7 days.
- **Artifact Registry (`https://cloud.google.com/artifact-registry/pricing`, checked `2026-11-28`):**
  - `0.5 GB-mo` free, then **`$0.10/GB-mo`** (`~$0.000136986/GiB-hr`). Same-region pulls to Cloud Run/GCE/GKE are free. (Vulnerability scanning via On-Demand Scanning API incurs extra per-scan charges vs ECR's free basic scan-on-push.)
- **Secret Manager (`https://cloud.google.com/secret-manager/pricing`, checked `2026-11-28`):**
  - 6 active secret versions & 10,000 access ops/mo free; then **`$0.06/active version/mo`** + `$0.03/10,000 ops` (`<$1/mo` for Ignis). Supports regional replication restriction (`southamerica-east1` user-managed replication for `D-093`).
- **Networking (`https://cloud.google.com/vpc/docs/cloud-nat#pricing`, `https://cloud.google.com/vpc/docs/load-balancing#pricing`, checked `2026-11-28`):**
  - **External Application Load Balancer:** `~$18.25/mo` base (up to 5 forwarding rules @ `$0.025/hr`) + `~$0.008–0.012/GB` processed + standard egress (`~$0.12–0.19/GB` from `southamerica-east1`).
  - **Cloud NAT:** `$0.0014/hr/VM` (`~$1.02/mo` for 1 VM, or `$0.044/hr` = **`$32.12/mo`** when handling >32 VMs or serverless/LB allocation) + `$0.005/hr` external IP (`$3.65/mo`) + `$0.045/GiB` processed. (Cloud Run Direct VPC Egress can route private ranges to VPC and internet egress directly without NAT if `private-ranges-only` is used, saving NAT cost when static outbound IP is unnecessary.)
  - **Cloud Armor Standard (for `directory_enabled = true` WAF rate limit, `https://cloud.google.com/armor#pricing`, checked `2026-11-28`):** `$5.00/policy/mo` + `$1.00/rule/mo` + `$0.75/million requests`.
- **Cloud Logging (`https://cloud.google.com/stackdriver/pricing`, checked `2026-11-28`):**
  - First **`50 GiB/mo` free** (with **30-day** default retention included — matches `var.log_retention_days = 30`); `$0.50/GiB` thereafter.

### 3.5 Transactional Email (`EmailPort`, `D-023`)

GCP has **no native Amazon SES equivalent** and blocks outbound SMTP port `25` by default (`https://cloud.google.com/free/docs/free-cloud-features` / GCP SMTP docs, checked `2026-11-28`). Apps must use HTTPS APIs or ports `587`/`465` via a third-party provider (or standalone AWS SES).

| Provider | Entry Pricing | Enforced TLS (`REQUIRE` equivalent) | DPA / Subprocessor (`D-023`, `D-093`) | Assessment |
|---|---|---|---|---|
| **Resend** | Free: 3,000/mo (100/day); Pro: `$20/mo` (50k) | Explicit **`tls: 'enforced'`** option (drops if recipient lacks TLS) + TLS 1.3 API. | Self-serve pre-signed GDPR DPA in dashboard (`Settings -> Documents`), public subprocessor list (US/AWS). | **Best GCP-native fit** (simple `fetch()` adapter, zero SDK bloat, enforces TLS like SES `REQUIRE`, free up to 3k/mo for pilots). |
| **Twilio SendGrid** | 60-day trial (100/day); Essentials: `$19.95/mo` (50k) | Explicit **Enforced TLS** setting (returns *"TLS required but not supported"* drop event). | Covered by Twilio DPA + public subprocessor list. | Mature alternative, but 60-day trial ends quickly and costs `$20/mo` minimum thereafter. |
| **Postmark** | Dev: 100/mo; Basic: `$15/mo` (10k) | Outbound TLS is opportunistic by default (confirm strict fail-closed TLS per stream). | Standard online GDPR DPA + subprocessor list (US AWS). | High deliverability, `$15/mo`, opportunistic outbound TLS requires verification before replacing `REQUIRE`. |
| **Mailgun** | Free: 100/day; Basic: `$15/mo` (10k), Foundation: `$35/mo` (50k) | Configurable domain TLS enforcement + strict cert check. | GDPR DPA + EU residency option (Frankfurt). | Good if EU residency becomes an Enterprise requirement, higher cost at 50k. |
| **Keep standalone AWS SES** | `$0.10–0.16 / 1,000` emails (`~$0/mo` at pilot scale) | Already implemented (`ses.ts` + `ConfigurationSet` `TlsPolicy: REQUIRE`). | Already in `docs/security/subprocessors.yaml` (`aws-ses`). | Zero code change and pennies/month, **but** forces keeping an AWS account + static IAM keys or OIDC federation just for email. |

---

## 4. Three-Scenario Cost & `366.00 BRL` Credit Runway Comparison

Reference FX (`2026-11-27/28`): `1 USD ≈ 5.58 BRL` (Nov 2026 range `5.43–6.01`). **`366.00 BRL ≈ US$61–66`**.
**Important Free Trial Caveats (`https://cloud.google.com/free/docs/gcp-free-trial-terms-conditions`, `https://cloud.google.com/free/docs/free-cloud-features`, checked `2026-11-28`):**
If the `366.00 BRL` is remaining Google Cloud Free Trial credit (rather than Startup / promotional billing credit):
1. It **expires 90 days after sign-up** regardless of remaining balance.
2. It **cannot** pay for GCP Marketplace SaaS add-ons (e.g., Marketplace email providers), GPUs, quota increases, or Gemini/Vertex AI platform usage (post-Nov 16, 2026 exclusion; `GEMINI_API_KEY` in AI Studio uses its own billing).
3. If not upgraded to a paid billing account before exhaustion/expiry, VMs and data are suspended and marked for deletion.

### Monthly Infrastructure Cost Comparison (`southamerica-east1` / `sa-east-1`, 730 h/mo)

| Component | Option A — Smallest Demo VM (GCP, **Demo-Only**) | Option B — Pilot / Prod Managed GCP (1 stack, `southamerica-east1`) | Option B2 — Managed GCP Prod + Staging (2 stacks) | Option C — Stay on AWS (`sa-east-1`, Prod + Staging) |
|---|---|---|---|---|
| **Compute (`gateway`, `workers`, `practice` @ `D-113` `1 vCPU / 1 GiB`)** | 1 × `e2-medium` (2 shared vCPU / 4 GiB, Docker Compose + Caddy): **`$24.46`** *(or `e2-small` 2 GiB: `$12.23`, tight for `practice` ONNX)* | **GCE/MIG** (`gateway`+`workers` on `e2-medium` + `practice` on Cloud Run `min=0` or `e2-medium`): **`~$40–88`** *(or GKE Autopilot 1 cluster w/ `$74.40` credit: `~$96`; or Cloud Run all-3 always-on: `~$155–170` with 60-min WS caveat)* | Prod GKE/GCE + Staging GCE/Cloud Run (`~$60–170` incl. 2nd GKE `$73` fee if GKE): **`~$100–250`** | ECS Fargate `sa-east-1`: Prod (`0.5/1G` gw + `0.5/1G` wk + `1/2G` pr per `D-113` = `$94`) + Staging (`~$94` or scale-to-0 when idle): **`~$140–190`** *(or `$200–300` per `AGENTS.md` 10.10)* |
| **PostgreSQL 17** | Local container on VM disk (`$0` extra) | Cloud SQL `db-custom-1-3840` **HA** + 20 GB HA SSD: **`~$156`** *(`db-custom-2-7680` HA: `~$305`)* | Prod HA (`~$156–305`) + Staging `db-g1-small` Zonal (`~$30`): **`~$186–335`** | RDS PG17 `db.t4g.medium`: Prod Multi-AZ (`~$105`) + Staging Single-AZ (`~$52`): **`~$157`** |
| **Valkey 8.1** | Local tmpfs container (`$0` extra) | Memorystore Valkey `standard-small` (6.5 GB, SLA, 1 node, cluster-mode-disabled): **`$104.03`** *(HA replica: `$208`)* | Prod `standard-small` (`$104`) + Staging `shared-core-nano` (`$23.21`): **`$127.24`** | ElastiCache Valkey `cache.t4g.micro`: Prod (`~$13–15`) + Staging (`~$13–15`): **`~$26–30`** |
| **LB, NAT, IPs & Egress** | 1 VM external IPv4 (`$3.65`) + 20 GB `pd-balanced` (`$3.00`) + ~15 GB egress (`~$2–3`): **`~$9`** | External ALB (`$18.25`) + Cloud NAT (`~$4–36`) + egress (`~$5–15`): **`~$30–65`** | Prod + Staging LB/NAT/egress: **`~$50–100`** | ALB (`~$28–35`) + NAT GW (`$68` × 1–2) + 3 VPC Interface Endpoints (`~$45–65`): **`~$140–210`** |
| **Storage, Registry, Secrets, Logs** | Local/Free (`<$1`) | GCS + Artifact Registry + Secrets + Logging (<50 GiB free): **`~$1–3`** | **`~$2–6`** | S3 + ECR + Secrets Manager + CloudWatch Logs: **`~$15–30`** |
| **Email (`EmailPort`)** | Resend Free (`$0`, ≤3k/mo) | Resend Free (`$0` ≤3k/mo) or Pro (`$20`) | Resend (`$0–20`) | Amazon SES (`$0.10–0.16/1k` = `<$1`) |
| **Monthly Total (USD)** | **`~$33–35/mo`** *(`~$21/mo` on `e2-small`)* | **`~$331–416/mo`** *(`~$480–565/mo` w/ `2-7680` DB)* | **`~$465–711/mo`** | **`~$480–618/mo`** *(matches `AGENTS.md` 10.10 `$550–850`)* |
| **Monthly Total (BRL @ 5.6–6.0)** | **`~185–210 BRL/mo`** | **`~1,850–2,500 BRL/mo`** | **`~2,600–4,265 BRL/mo`** | **`~2,690–3,710 BRL/mo`** |
| **Runway on `366.00 BRL` (~US$61–66)** | **~1.7–2.0 months** (`e2-medium`) / **~2.9 months** (`e2-small`), capped at 90d if Free Trial | **~4.5–6 days** (3–4 days w/ `db-custom-2-7680`) | **~2.5–4 days** | **N/A** (0 BRL GCP credits used; AWS Activate credits `$1k–5k+` applicable) |

### Key Economic Takeaway

1. **`366.00 BRL` cannot fund a managed production GCP stack (Option B)** — it covers only **3–6 days** of Option B because **Memorystore for Valkey's minimum SLA node (`$104/mo`)** and **Cloud SQL HA (`$156–305/mo`)** dominate fixed baseline cost in `southamerica-east1`.
2. **`366.00 BRL` CAN comfortably fund Option A (single `e2-medium` demo VM) for ~1.7–2.0 months** (or ~3 months on `e2-small`), which is useful strictly as a temporary live demo host if needed after Dec 2.
3. **At full managed Prod+Staging scale (`Option B2` vs `Option C`), GCP (`~$465–711/mo`) is roughly comparable to AWS (`~$480–618/mo`)**: GCP saves on Cloud Run/GCE compute, NAT, and Cloud Logging (`50 GiB` free), while AWS is dramatically cheaper on Valkey (`~$14/mo` vs `$104/mo`) and native SES (`~$0.10/1k`).

---

## 5. Reversibility Analysis

Keeping AWS compatibility low-cost and `< 1 day` reversible requires four clean boundaries in Phase 2/3 (not implemented in Phase 1):

1. **Dual-stack IaC (`infra/terraform-gcp/` beside `infra/terraform/`):** Keep `infra/terraform/` intact (frozen or maintained for `AWS` option) and place GCP Terraform in `infra/terraform-gcp/` with its own `residency-check.sh` (checking GCP regional location bindings, preventing multi-region buckets/cross-region Cloud SQL replicas/Cloud Run cross-region ingress).
2. **Provider-neutral `IGNIS_REGION` (`config.ts`, `directory/entries.ts`, `operator.ts`):** Read `IGNIS_REGION || AWS_REGION` and accept both AWS (`sa-east-1`, `us-east-1`) and GCP (`southamerica-east1`, `us-east1`) patterns. Zero database schema changes needed (`companies.region` is plain `text`).
3. **Adapters behind existing ports (`ObjectStore`, `EmailPort`):**
   - Keep `S3Objects` and `SesEmail` untouched; add `GcsObjects` (signed via IAM `signBlob` or HMAC, selectable via `IGNIS_OBJECT_STORE=gcs|s3`) and `ResendEmail` (selectable via `IGNIS_EMAIL_PROVIDER=resend|ses`).
4. **Standard Postgres & Valkey protocols:** Keep using `pg` against standard Postgres 17 (no Cloud SQL proprietary SQL) and `iovalkey` against Cluster Mode Disabled Valkey (`REDIS_URL`). Switching clouds is then a pure IaC + env-var switch, taking **< 1 day** to revert to AWS vs **~3–5 engineering days** to build and test the GCP adapters + `infra/terraform-gcp/` + `subprocessors.yaml` updates.

---

## 6. Recommendation: Now vs. After the Dec 2 Demo

**Do NOT migrate to managed GCP (Option B) before the Dec 2, 2026 MVP demo.**

1. **Honor `D-105` for Dec 2:** Run the Dec 2 MVP demo locally (`scripts/dev.sh` + local desktop build). With 4 days to Dec 2, migrating IaC, adapting `Dockerfile` TLS certs, implementing `GcsObjects` + `EmailPort`, verifying `southamerica-east1` quotas/PSC networking, and debugging `room.ts` reconnects introduces high schedule risk for zero demo benefit.
2. **If a remote demo URL is unexpectedly required on or shortly after Dec 2:** Deploy **Option A (single `e2-medium` Compute Engine VM in `southamerica-east1` with Docker Compose + Caddy TLS)** as an explicitly **demo-only** endpoint. It takes ~2–3 hours to stand up, avoids the 60-minute Cloud Run WebSocket timeout, runs Postgres 17 + Valkey 8.1 + all 3 Bun services in one box without code rewrites, and consumes only ~`US$34/mo` (`~190–205 BRL/mo`) of the `366.00 BRL` credits.
3. **For Pilot / Production infrastructure (post-Dec 2):** Only proceed with **Phase 2–3 GCP migration (`Option B`)** if GCP Startup Credits (e.g., Google for Startups Cloud Program) are secured *or* if AWS Activate is not pursued. Without multi-thousand-dollar credits, **Option C (existing validated AWS Terraform in `sa-east-1`)** is cheaper at pilot scale because of ElastiCache (`$13/mo` vs `$104/mo`), native SES (`$0.10/1k`), and 3,640 lines of already-tested Terraform (`infra/terraform/`).

---

## 7. Open Phase 1 Approval Questions for Luís

Before Phase 2 edits `docs/DECISIONS.md`, adapters, or `infra/terraform-gcp/`, please decide:

1. **Timing & `D-105` confirmation:** Confirm keeping Dec 2 local (or Option A single `e2-medium` demo VM only if remote access is needed) and deferring any Option B managed migration until after Dec 2.
2. **Cloud & Credit Strategy (`D-003` vs GCP):** What type are the `366.00 BRL` credits (90-day Free Trial with Marketplace/expiration restrictions vs. Startups/promotional billing credits), and are you applying to **Google for Startups** vs **AWS Activate**? (Without additional GCP credits, `366.00 BRL` covers < 1 week of Option B.)
3. **Gateway Compute Architecture on GCP (`>60-min` WebSockets):** If moving to Option B on GCP, do you approve:
   - **(Preferred)** **Compute Engine (single VM / 1-instance MIG behind External ALB)** or **GKE Autopilot** for `gateway` (keeps WebSockets alive for the full 180-min `IGNIS_SESSION_MAX_MINUTES` without 60-min drops), plus Cloud Run (`min=0`) for `practice` (`1 vCPU / 1 GiB` per `D-113`), **OR**
   - **Cloud Run for everything** (requires fixing `apps/web/src/room.ts` auto-reconnect and accepting forced 60-min WebSocket drops with ~1–3s audio/context loss on desktop & room devices)?
4. **Transactional Email Provider (`D-023`):** Approve adding **Resend** (free ≤3k/mo, `$20/mo` Pro, explicit `tls: 'enforced'`, self-serve DPA) as the GCP-native `EmailPort` subprocessor, or prefer **SendGrid** / keeping standalone **AWS SES**?
5. **Pilot Valkey Cost Trade-off:** On GCP Option B, approve **$104/mo** for SLA-backed Memorystore for Valkey (`standard-small`), **`$23.21/mo`** non-SLA `shared-core-nano` for staging only, or self-managed Valkey on a private GCE VM (`~$12/mo`) for early pilots?
6. **GCS Signed URL TTL (`D-078`):** Approve reducing data-export signed link TTL from `24h` (`86_400` s) to **`≤ 12h` (e.g., 1h or 12h)** so `GcsObjects` can use keyless IAM `signBlob` (`GET /me/jobs/{id}` still mints a fresh link on every request for 7 days), rather than managing static HMAC keys.
7. **Region Naming Strategy:** Approve accepting both `AWS` (`sa-east-1`) and `GCP` (`southamerica-east1`) identifiers behind provider-neutral `IGNIS_REGION` (keeping `AWS_REGION` fallback for reversibility).

---

## 8. Verified Official Reference URLs (Checked `2026-11-28`)

- Cloud Run WebSockets: `https://cloud.google.com/run/docs/tutorials/websockets`
- Cloud Run Request Timeout: `https://cloud.google.com/run/docs/configuring/request-timeout`
- Cloud Run Worker Pools: `https://cloud.google.com/run/docs/deploying-worker-pools`
- Cloud Run Pricing (Tier 2 `southamerica-east1`): `https://cloud.google.com/run/pricing`
- Cloud SQL Pricing: `https://cloud.google.com/sql/pricing`
- Cloud SQL PostgreSQL Extensions (`pgvector`): `https://cloud.google.com/sql/docs/postgres/extensions`
- Cloud SQL PostgreSQL Users & Roles (`cloudsqlsuperuser`): `https://cloud.google.com/sql/docs/postgres/users`
- Cloud SQL PostgreSQL SSL/TLS Configuration: `https://cloud.google.com/sql/docs/postgres/configure-ssl`
- Memorystore for Valkey Pricing: `https://cloud.google.com/memorystore/docs/valkey/pricing`
- Memorystore for Valkey Cluster Mode: `https://cloud.google.com/memorystore/docs/valkey/cluster-mode`
- Memorystore for Valkey In-Transit Encryption (TLS): `https://cloud.google.com/memorystore/docs/valkey/in-transit-encryption`
- Compute Engine VM Pricing: `https://cloud.google.com/compute/pricing`
- GKE Autopilot Pricing: `https://cloud.google.com/kubernetes-engine/pricing`
- Cloud Storage Pricing: `https://cloud.google.com/storage/pricing`
- Cloud Storage V4 Signed URLs (`signBlob` / HMAC): `https://cloud.google.com/storage/docs/authentication/v4-signing-custom`
- Artifact Registry Pricing: `https://cloud.google.com/artifact-registry/pricing`
- Secret Manager Pricing: `https://cloud.google.com/secret-manager/pricing`
- Cloud NAT Pricing: `https://cloud.google.com/vpc/docs/cloud-nat#pricing`
- Cloud Load Balancing Pricing: `https://cloud.google.com/vpc/docs/load-balancing#pricing`
- Cloud Armor Pricing: `https://cloud.google.com/armor#pricing`
- Cloud Logging Pricing: `https://cloud.google.com/stackdriver/pricing`
- Google Cloud Free Tier Features & Free Trial Terms: `https://cloud.google.com/free/docs/free-cloud-features` and `https://cloud.google.com/free/docs/gcp-free-trial-terms-conditions`
- Google Cloud Data Processing Addendum & Locations: `https://cloud.google.com/terms/data-processing-addendum` and `https://cloud.google.com/about/locations`
- Google Cloud Pricing Calculator / AWS Pricing Calculator: `https://cloud.google.com/products/calculator` and `https://calculator.aws/`

