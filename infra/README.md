# infra

## Local services

```sh
docker compose -f infra/compose.yaml up -d --wait   # PostgreSQL 17 + pgvector, Valkey 8.1
docker compose -f infra/compose.yaml down           # add -v to delete the database
```

Both listen on 127.0.0.1 only. The credentials are **for development only**.

```sh
DATABASE_URL=postgresql://ignis:ignis_dev_only@127.0.0.1:5432/ignis
REDIS_URL=redis://127.0.0.1:6379
```

If a port is taken, set `IGNIS_PG_PORT` or `IGNIS_VALKEY_PORT` and change the URL to match.

Migrations (`dev.sh` runs them) take the owner's URL; the backend uses the application's:

```sh
DATABASE_URL=<owner URL> IGNIS_ENV=dev scripts/migrate.sh --dev-login
DATABASE_URL=postgresql://ignis_app_dev:ignis_app_dev_only@127.0.0.1:5432/ignis   # the backend
```

Outside dev, `--app-login` makes the backend's login (`IN ROLE ignis_app`) from the user and
password in the backend's own URL; running it again sets the password again:

```sh
DATABASE_URL=<owner URL> APP_DATABASE_URL=<backend URL> scripts/migrate.sh --app-login
```

Storage refuses to work as an owner, superuser or BYPASSRLS role. The storage tests need the
superuser URL: they make and drop their own database.

pgvector is available but not enabled: run `CREATE EXTENSION vector;` (a migration will).
Valkey keeps nothing across restarts.

## Full local Docker simulation

To run the complete production topology locally in Docker (`postgres`, `valkey`, `migrate`,
`gateway`, `workers`, `practice`, Nginx `alb` routing `/v1/practice/*` vs `*`, built `web` SPA,
and region `directory`), bound to `127.0.0.1` only (`infra/compose.full.yaml`):

```sh
scripts/sim-stack.sh up                       # build and start all services, run migrations
scripts/sim-stack.sh smoke                    # verify health, directory, web SPA, magic-link, practice routing
scripts/sim-stack.sh magic-link               # print clickable sign-in URL for usr_ana@dev.invalid
scripts/sim-stack.sh logs gateway             # tail a service's logs
scripts/sim-stack.sh down -v                  # stop containers and remove volumes and scripts/.sim
```

By default, all AI/speech services run in `dev` fake mode with no external API keys (`http://localhost:5173`
for web, `http://localhost:8080` for the ALB API, and `http://localhost:8081` for the directory). To test
with real vendors or avoid port collisions with `infra/compose.yaml`, pass env vars such as
`IGNIS_SIM_PG_PORT=5433`, `IGNIS_SIM_VALKEY_PORT=6380`, or vendor keys via `.env` or the shell.

## Other variables

Names not described elsewhere on this page (`.env.example` and `AGENTS.md` 14 list more).

| Variable | Meaning |
|---|---|
| `IGNIS_CARTESIA_TRAINING_OFF`, `IGNIS_ELEVENLABS_TRAINING_OFF`, `IGNIS_GLADIA_TRAINING_OFF`, `IGNIS_ASSEMBLYAI_TRAINING_OFF`, `IGNIS_GOOGLE_TRAINING_OFF` | Outside dev only: `confirmed`, once a person has checked that training on our data is off for that vendor's account (Google: that the key is on the paid service). Without it the service using the vendor does not start. Terraform sets the Cartesia, ElevenLabs and Google ones from `*_training_off_confirmed`; other recognisers than Deepgram stay refused outside dev |
| `IGNIS_ELEVENLABS_ZERO_RETENTION` | `true` or `false`; must be `true` to use ElevenLabs speech output outside dev. Terraform: `elevenlabs_zero_retention` |
| `IGNIS_TTS_VOICE_EN`, `IGNIS_TTS_VOICE_PT_BR`, `IGNIS_TTS_VOICE_ES_419` | The speech engine's voice ids; the first two are required with a real engine |
| `IGNIS_ELEVENLABS_MODEL`, `IGNIS_ASSEMBLYAI_MODEL` | Recogniser model, for development and the benchmark |
| `IGNIS_DIRECTORY_FILE`, `IGNIS_DIRECTORY_ORIGINS` | Region directory server: the entries file (required) and the browser origins that may read it |
| `IGNIS_DIRECTORY_PROXY_HOPS` | Region directory server: proxies in front that append to `X-Forwarded-For` (default 0; 1 behind one load balancer) |
| `IGNIS_DIRECTORY_RATE_LIMIT` | Region directory server: requests per address in 60 seconds (default 100) |
| `IGNIS_DIRECTORY_ENTRIES` | Set by Terraform only: the list, written to `IGNIS_DIRECTORY_FILE` at start |
| `IGNIS_NANGO_GOOGLE_ID`, `IGNIS_NANGO_MICROSOFT_ID`, `IGNIS_NANGO_SLACK_ID` | Nango integration ids, when they differ from the defaults |
| `IGNIS_DEV_MAIL_FILE` | Dev only: sign-in mail is appended to this file instead of being sent |
| `IGNIS_SAY_TIMEOUT_MS` | `scripts/say.sh`: how long it waits (default 5000) |
| `IGNIS_VOICE_MODELS_DIR` | Practice service: the folder of the voice models |
| `IGNIS_ROOM_IDENTITY` | Room device: the path of its identity file |
| `VITE_PRIVACY_URL` | Web build: where the privacy page is published |

## Voice recognition (off)

Voiceprints are biometric data. **Nothing here switches them on, and nobody should outside
development until the legal review of D-014 and D-057 is done.**

| Variable | Meaning |
|---|---|
| `IGNIS_VOICEPRINTS` | `true` or `false` (default). Off: no voice route, enrolment or matching |
| `IGNIS_VOICEPRINT_KEY` | 32 bytes as 64 hex characters, sealing voiceprints. Not the signing key. Losing it makes every voiceprint useless |
| `IGNIS_VOICEPRINTS_LEGAL_REVIEW` | Operator statement, **only after the legal review**: `completed`. Without it the gateway refuses to start with voiceprints on unless `IGNIS_ENV=dev` |
| `IGNIS_VOICE_MATCH_THRESHOLD` | Cosine similarity a voice must reach (default 0.75, provisional, never measured) |

Terraform sets `IGNIS_VOICEPRINTS=false` on the gateway and none of the others, and has no
variable that turns it on. There is no embedding model: the image carries none. The only embedder is a development fake that never recognises anybody, so outside `dev` the
gateway refuses to start with voiceprints on even with the statement. The ECAPA weights looked at
are trained on VoxCeleb, which its publishers offer for research purposes; commercial use is not
clearly allowed.

In development: `IGNIS_VOICEPRINTS=true scripts/dev.sh`.

## Room devices

A room device needs nothing of its own from Terraform: it calls the same API
(`POST /v1/devices/room/token`, `POST /v1/sessions`, the stream socket) over TLS, so
`certificate_arn` must be set.

1. At assembly: `DATABASE_URL=<owner URL> scripts/register-device.sh --serial <serial>` prints the
   device's secret and a single-use pairing code, once (or `--out <file>` writes mode `0600` JSON
   without printing credentials to stdout). Write `{"serial": "...", "secret": "..."}` to
   `/etc/ignis-roomd/identity.json` (mode 0600) and give the code to the company's admin.
2. Against staging or production (where RDS is private): open an SSM/bastion port-forward tunnel to
   RDS and run `DATABASE_URL=<tunnel owner URL> scripts/aws-register-device.sh --serial <serial>`
   (`--out <file>` or default AWS Secrets Manager `ignis/room-devices/<serial>`). Because it never
   runs inside an ECS task or echoes credentials to stdout, nothing is written to CloudWatch Logs.
3. On the device: `IGNIS_SERVER_URL=https://<api>`, optionally `IGNIS_RING_LEDS`; the unit is
   `device/roomd/systemd/ignis-roomd.service`. Only `--fake` runs: no hardware adapter exists.
4. The admin creates the room and pairs it in the web app. The room's printed code or link
   (`/join#code=...`) is how phones join.

`device/roomd/check/check.sh` builds and tests the service in a container (CI runs it, and
`cross.sh` for aarch64). `scripts/demo-m7.sh` shows a room end to end with a scripted device.

## Terraform

```sh
infra/terraform/check.sh   # residency check, fmt -check, init -backend=false, validate, test (mocked provider)
```

Needs Docker and network access to the Terraform registry. No AWS credentials.

**A real `terraform plan` or `apply` is a human step.** Nothing here has been planned or applied
against an AWS account, so quotas, engine versions, instance types, regional availability and IAM
have not been checked by AWS.

### One stack per environment and region

The same code makes every deployment (D-094: any region builds, one is deployed only when a
customer asks; the tests use `sa-east-1` and `us-east-1`). Each stack has its own state and var
file. **Staging and production are separate AWS accounts**; `aws_account_id` and the backend's
`allowed_account_ids` refuse any other. `region`, `environment` and `aws_account_id` have no
default.

```sh
cd infra/terraform
stack=staging-sa-east-1            # <staging|prod>-<region>
cp envs/$stack.tfvars.example envs/$stack.tfvars            # both copies are ignored by git
cp envs/$stack.s3.tfbackend.example envs/$stack.s3.tfbackend
terraform init -reconfigure -backend-config=envs/$stack.s3.tfbackend
terraform plan -var-file=envs/$stack.tfvars
```

Always `init -reconfigure` with the same stack's backend file before a plan: a var file used on
another stack's state would try to replace that stack. For another region, copy an example and
change the region, state key and `vpc_cidr`. A state bucket is made by hand, in the stack's own
account and region, versioned, encrypted and private; do not replicate it.

Resources are named `ignis-<environment>` (IAM roles add the region, as they are account-wide).

### What each region needs of its own

| What | How |
|---|---|
| Session signing key | A new random `ignis-<env>/SESSION_SIGNING_KEY` in every stack, never copied. Tokens also name their region and environment, and another's are refused. Terraform cannot check that the values differ |
| Other secrets | Set by hand in each stack, including `DATABASE_URL`. Prefer separate vendor API keys per region |
| `AWS_REGION` | Terraform passes the stack's region to every service and the migration. A deployment serves only that region's companies: create them with `scripts/create-company.sh --region <region>` (its default is `sa-east-1`) |
| Addresses | `api_url` (`IGNIS_API_URL`, `https://<host>` with no port; the gateway builds `stream_url` from it, and from the request's `Host` when unset), `sign_in_url` (`IGNIS_SIGN_IN_URL`) and `certificate_arn` (a certificate in that region). `practice_url` (`IGNIS_PRACTICE_URL`) only if practice does not go through the load balancer |
| Other regions' web apps | `sign_in_other_origins` (`IGNIS_SIGN_IN_ORIGINS`): see "Clients and the directory" |
| Web app | One build per region with `VITE_API_URL=<api_url>`, hosted with its `sign_in_url`, on its own host (see "Clients and the directory") |
| Images | One ECR repository per stack: push the same image, with the same tag, to each (`ecr_repository_url` output), staging and production accounts included. There is no ECR replication: it is one setting for a whole registry, which two stacks would fight over |
| Mail (SES) | `email_domain`, one per environment and region (for example a subdomain each). Terraform makes the identity; publish that stack's `email_dkim_tokens` in DNS (check the CNAME target SES shows for the region), plus SPF and DMARC. **Human step in every account and region:** ask SES for production access to leave the sandbox |
| Webhooks | See below |

### Webhooks need per-region setup

Each region has its own database, so a vendor's event must reach the region that holds the
company. The `webhook_urls` output has the addresses. None of this has been tried with a vendor.

- **WorkOS** (SSO, SCIM): register each region's `sign_in_url` as a redirect URI and its
  `https://<api>/v1/integrations/workos/webhook` as a webhook, and set that endpoint's own secret
  as the region's `WORKOS_WEBHOOK_SECRET`.
- **Nango** (calendars, Slack): `https://<api>/v1/integrations/webhook` per region. To confirm:
  whether one Nango environment can send to more than one address; if not, use an environment per
  region, with its own keys.
- **Slack** is reached through Nango: there is no Slack webhook to Ignis. The Slack app's redirect
  address and any event or webhook settings must still be checked for each Nango environment.

Vendors may send an endpoint every region's events, and where a vendor processes or keeps data is
not decided by this Terraform: it belongs in the subprocessor list (D-093).

### Data stays in its region (D-093)

Database backups and snapshots, the exports bucket, the cache and secrets stay in the stack's
region; nothing replicates or copies them. `terraform/residency-check.sh`, run by `check.sh`,
fails on replication, global clusters, secret replicas, snapshot copies, AWS Backup, multi-region
keys, log forwarding, a second provider or a resource's own `region`. It reads the Terraform text
only: it cannot see console changes or vendors. Copying a snapshot or moving a company to another
region by hand is out of scope and must not be done. Deleted data stays in database backups for
7 days.

### Region directory (off by default)

`directory_enabled = true` in **one** stack per environment makes the public directory of D-095:
its own load balancer (HTTPS only, `directory_certificate_arn`), a firewall rate limit per address
(429), one small service with no database, cache, secret or task role, and its own repository
(`directory_ecr_repository_url`). `directory_entries` in the var file is the operator's list of
`{domain, region, api_url}`; adding a company is an edit and an apply. Do not add public webmail
domains (Terraform does not check this). Give its host name a DNS record to
`directory_alb_dns_name`.

The server is `services/directory`; its image is `infra/docker/directory.Dockerfile`, built from
the repository root. Terraform writes the list to the file named by `IGNIS_DIRECTORY_FILE` at
start (the image needs `/bin/sh`) and the server reads it once. `GET /v1/health` is its health
check. `directory_allowed_origins` becomes `IGNIS_DIRECTORY_ORIGINS` (https only): list **each region's web
app origin**, or browsers cannot read its answers. Start with `directory_desired_count = 0` until
the image is pushed.

### Clients and the directory

The web and desktop apps ask the directory before a sign-in, with the domain of the address only.
All values are fixed when an app is built:

| Web | Desktop | Meaning |
|---|---|---|
| `VITE_API_URL` | `IGNIS_CLIENT_API_URL` | The built-in server, used without a directory and on any failure or 404 |
| `VITE_DIRECTORY_URL` | `IGNIS_CLIENT_DIRECTORY_URL` | The directory's address (https). Unset: no lookup |
| `VITE_API_HOST_SUFFIXES` | `IGNIS_CLIENT_API_HOST_SUFFIXES` | Comma-separated hosts an answer may name, each with every name under it |

An answer is used only if it is `https://<host>` (no port, path or user) under a suffix; anything
else counts as a failure. Name only domains that Ignis controls (for example `api.example.com`):
whoever controls a name under a suffix can receive sign-in email addresses and codes. Without a
usable suffix there is no lookup; the web build fails if a directory is set without one.

- **Web.** The built page carries a `connect-src` policy: itself, `VITE_API_URL` (and its socket),
  the directory and the suffixes. A host that sets its own `Content-Security-Policy` header must
  allow the same. Only the magic-link and single sign-on starts go to another region; its emails
  and redirects land on that region's web app, which uses its own built-in server. Each region
  therefore needs its own web host.
- **Desktop.** The call is made by the Rust side, so the webview's policy is unchanged. A typed
  server address is used as it is, without a lookup. With `IGNIS_CLIENT_API_URL` the address may
  be left empty. Without it, the address must be typed, as before, and nothing is looked up.

**Sign-in started on another region's web app.** In each stack set `sign_in_other_origins`
(`IGNIS_SIGN_IN_ORIGINS`) to the **other** regions' web origins, `https://<host>`, with no path or
`*`. The default is empty: the browser then blocks such a sign-in and the page shows "server
unreachable". A listed origin may only `POST /v1/auth/magic-link` and `/v1/auth/sso/start`, with
`content-type` alone: no token, no credentials, no other route. The usual rate limits apply (per
caller's address, and per email address for magic links); the API's load balancer has no firewall
rate limit.

**Known limit of the web app across regions (to fix before a second region is used):** single
sign-on started on another region's web app comes back to the company's own web app, which did not
start it: the person is asked to start again there.

### Before the first apply of a stack

Before the first apply, a human must:

1. Confirm the region (`sa-east-1` first is still a proposal) and make the state bucket.
2. Get a certificate and set `certificate_arn`. `wss://` needs TLS. Without a certificate the load
   balancer accepts nothing unless `http_ingress_cidrs` lists specific addresses.
3. Set the values of the secrets `ignis-<env>/DATABASE_URL` (see "Database migration"),
   `ignis-<env>/SESSION_SIGNING_KEY` and `ignis-<env>/DEEPGRAM_API_KEY` (the gateway uses
   Deepgram). Terraform creates them empty, and tasks cannot start without values.
   Before real audio is sent, confirm Deepgram's data retention terms and list it as a
   subprocessor (`AGENTS.md` 8.4).
4. Set `judge_model` (gateway) and `report_model` (workers) to `<vendor>:<model>` (`anthropic`,
   `google` or `openai`). There are no defaults (D-001), and a plan with tasks and either one
   missing fails. Apply with them, then set the value of each secret Terraform creates, empty, for
   their vendors (one when both share a vendor): `ignis-<env>/ANTHROPIC_API_KEY`,
   `ignis-<env>/GEMINI_API_KEY` or `ignis-<env>/OPENAI_API_KEY`. Both models receive what
   people said, so before any real data, for each vendor:
   - confirm the vendor is set to zero or minimal data retention (`AGENTS.md` 8.4);
   - for Gemini, use the paid tier;
   - list the vendor in the subprocessor list.
5. Sign-in mail and integrations (M6). Until these are done, sign-in and the integration routes
   answer 503:
   - register the domain (D-023), set `email_domain` and `sign_in_url`, and apply. Publish the
     DKIM records of the `email_dkim_tokens` output in the domain's DNS, and SPF and DMARC;
   - mail goes through a configuration set that requires TLS (Terraform makes it and sets
     `IGNIS_EMAIL_CONFIGURATION_SET`). SES drops a message for a mail server without TLS, the
     services still see a successful send, and that person gets no sign-in link or notice;
   - request SES production access for the region: a new account is in the sandbox and sends only
     to verified addresses (the task policy allows the sender's identity only, so check what a
     sandbox send to a verified address needs). Confirm SES is offered in the region;
   - list AWS SES in the subprocessor list. Mail is the only place a sign-in link goes;
   - for calendars and Slack, set `ignis-<env>/NANGO_SECRET_KEY` and
     `ignis-<env>/NANGO_WEBHOOK_SIGNING_KEY`, then apply with `integrations_enabled = true`.
     Point Nango's webhook at `https://<api>/v1/integrations/webhook`, and list Nango as a
     subprocessor (D-024). Glossary extraction uses `report_model`, in the gateway too.
6. The web app (`apps/web`) has no hosting in Terraform. Build it with
   `VITE_API_URL=https://<api> corepack pnpm --filter @ignis/web build` and serve `dist/`
   from any static host over HTTPS that answers `index.html` for unknown paths, so that
   `/sign-in` (the emailed link, `sign_in_url`) and `/join` (a room's link, which phones open;
   the code is in the fragment, so no server sees it) open it. For example a private S3 bucket behind
   CloudFront with 403 and 404 mapped to `/index.html` with status 200. The API then needs
   `certificate_arn`: a browser blocks plain HTTP from an HTTPS page.
7. Single sign-on and SCIM (M8, Enterprise only, D-077). The adapter has never been called
   live: check the points it lists as unverified (`services/core/src/integrations/workos.ts`)
   first. Then set `ignis-<env>/WORKOS_API_KEY`, `ignis-<env>/WORKOS_CLIENT_ID` and
   `ignis-<env>/WORKOS_WEBHOOK_SECRET`, and apply with `sso_enabled = true`; it needs `sign_in_url` and `email_domain` (step 5).
   In WorkOS, register `sign_in_url` as the redirect URI and point the webhook at
   `https://<api>/v1/integrations/workos/webhook`. List WorkOS as a subprocessor.

   Data exports (M8) need nothing set: Terraform makes the private bucket (encrypted, files
   deleted after 7 days), gives the tasks their permissions and `IGNIS_EXPORTS_BUCKET`. The
   "export ready" and sign-in notices go through SES (step 5).
8. Practice (the `practice` service) has no tasks until `practice_model` and `tts_engine` are
   both set; neither has a default, and no vendor is chosen (D-001, M5):
   - `practice_model` as `<vendor>:<model>`; set the value of its vendor's secret;
   - `tts_engine` (`cartesia` or `elevenlabs`) with `tts_voice_en` and `tts_voice_pt_br`; set
     `ignis-<env>/CARTESIA_API_KEY` or `ignis-<env>/ELEVENLABS_API_KEY`. The gateway uses the
     same engine to say asked words, and runs without speech while it is unset. ElevenLabs needs
     `elevenlabs_zero_retention = true`; for Cartesia, zero retention is an account setting that a
     human must confirm;
   - ElevenLabs trains on what it is sent unless the account opts out, an unpaid Gemini key does
     too, and Cartesia's default is not documented. After a person has checked the account, set
     `cartesia_training_off_confirmed`, `elevenlabs_training_off_confirmed` or
     `google_training_off_confirmed` (the last for any `google:` model); without it the plan is
     refused, and the services do not start;
   - before real data, confirm each vendor's retention terms and list it as a subprocessor.
9. Once an image exists: push it to ECR, apply with its `image_tag` and `desired_count` still 0,
   run the database migration below, then set `desired_count` (and `service_commands` if needed).
   `gateway_desired_count` defaults to `1` during pilots and can be raised (`>= 2`, D-117 / #91) now
   that ElastiCache Valkey coordinates sessions, calendar meeting grouping and room state across
   tasks behind the load balancer. Keep `desired_count` at 0 until an image exists.

### Database migration

The database is private, so migrations run as a one-off ECS task (`ignis-<env>-migrate`). It
runs what `scripts/migrate.sh --app-login` runs (the image has no `scripts/`):
`src/storage/migrate.ts --app-login`. It connects as the RDS master user, with the user name and
password taken from the secret RDS manages (so rotation does not matter), applies the migrations
and makes the backend's login (`IN ROLE ignis_app`, never owner or `BYPASSRLS`, `#35`). Only its
own execution role can read that secret.

You can bootstrap `ignis-<env>/DATABASE_URL` and `ignis-<env>/SESSION_SIGNING_KEY`, run the
migration task, or rotate the non-owner backend database password safely without exposing values in
shell history or process arguments:

```sh
scripts/aws-provision-secrets.sh --init-secrets --run-migrate
scripts/aws-provision-secrets.sh --rotate-db-password
```

Pass `--dry-run` first to inspect the exact steps.

To run the underlying steps by hand, first set `ignis-<env>/DATABASE_URL` to the backend's URL.
Choose a user name that is not the master's (`ignis_admin`, `ignis_owner`, or `postgres`) and a
random password (for example `openssl rand -hex 32`); the host is the `database_address` output:

```
postgresql://ignis_backend:<password>@<database_address>:5432/ignis?sslmode=verify-full&sslrootcert=/etc/ssl/rds-global-bundle.pem
```

Then, before the services start and again after every image that adds a migration:

```sh
cd infra/terraform
cluster=$(terraform output -raw ecs_cluster_name)
subnets=$(terraform output -json private_subnet_ids | jq -r 'join(",")')
group=$(terraform output -raw workers_security_group_id)
task=$(aws ecs run-task --cluster "$cluster" --launch-type FARGATE \
  --task-definition "$(terraform output -raw migrate_task_definition)" \
  --network-configuration "awsvpcConfiguration={subnets=[$subnets],securityGroups=[$group],assignPublicIp=DISABLED}" \
  --query 'tasks[0].taskArn' --output text)
aws ecs wait tasks-stopped --cluster "$cluster" --tasks "$task"
aws ecs describe-tasks --cluster "$cluster" --tasks "$task" --query 'tasks[0].containers[0].exitCode'
```

The exit code must be `0`. The log group `/ecs/ignis-<env>/migrate` names the migrations applied,
or an error code.

What is deliberately absent:

- **Audio storage.** There is no audio bucket, not even for the benchmark audio that
  `AGENTS.md` 10.10 mentions. The only bucket holds data exports, deleted after 7 days.
- Web app hosting, Route 53, autoscaling, alarms, tracing, creating the accounts and CI deployment.

Known limits:

- `DATABASE_URL` holds the backend's own non-owner login (`IN ROLE ignis_app`), never the master's
  (which owns the database and rotates). Its password does not rotate by itself: run
  `scripts/aws-provision-secrets.sh --rotate-db-password` (or update the secret, re-run the
  migration task with `--app-login`, and force a new ECS deployment).
- The migration task, TLS to RDS with its certificate bundle, and the commands above have not run
  against AWS.
- `REDIS_URL` is `rediss://` (TLS). The cache has no password; its security group
  admits only the three services.
- Behind the load balancer, `/v1/practice/*` (the practice sockets) goes to `practice` and the
  rest to `gateway`; `POST /v1/me/practice` answers with a `stream_url` on that path (D-021).
- `practice` runs Silero VAD and Smart Turn on `practice_task_cpu = 1024` /
  `practice_task_memory = 2048` by default (D-113, sized for `MAX_SESSIONS = 10`); `gateway` runs
  on `gateway_task_cpu = 1024` / `gateway_task_memory = 2048` (D-116, `100`–`150` streams);
  `workers` and `migrate` default to `task_cpu = 512` / `task_memory = 1024`. Stopping a `practice`
  task ends its sockets; a client that reconnects resumes the same scene and clock.
- `vpc_interface_endpoints_enabled` defaults to `true` (saves NAT gateway data-transfer cost for
  ECR/Secrets Manager in production) and is set to `false` in the staging `.tfvars.example` files
  to avoid fixed VPC interface endpoint-hour charges (`~$45–66/mo`) while keeping the free S3
  gateway endpoint and the single NAT gateway (`#77`).
- The image build downloads the two voice models from GitHub and Hugging Face (and the RDS
  certificates from AWS): it needs that network access.

## Demo deployment (Lightsail + Caddy, `#164`)

For pre-revenue demos on a single Docker host (for example AWS Lightsail `medium_3_0` in `us-east-2`,
4 GB RAM / 2 vCPU) without creating `infra/terraform/` drift:

1. Point DNS `A` records for `ignis.<domain>` and `api.ignis.<domain>` at the host's static IP and
   open only ports `22`, `80`, and `443`.
2. Create an `.env` file (`chmod 600 .env`) with `POSTGRES_PASSWORD`, `SESSION_SIGNING_KEY` (64 hex
   chars), `IGNIS_APP_HOST`, `IGNIS_API_HOST`, `IGNIS_ACME_EMAIL`, `AWS_REGION=us-east-2`, and your
   model/ASR/TTS keys.
3. Start the full stack behind Caddy automatic HTTPS/WSS (which keeps `postgres`, `valkey`, `alb`,
   `web`, and `directory` off host ports and returns `404` for `/v1/dev/*`):

```sh
docker compose -f infra/compose.full.yaml -f infra/compose.demo.yaml up -d --build
```
- `db_multi_az` is off by default. Turn it on before the first pilot.
