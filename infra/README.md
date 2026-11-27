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
   device's secret and a single-use pairing code, once. Write
   `{"serial": "...", "secret": "..."}` to `/etc/ignis-roomd/identity.json` (mode 0600) and give
   the code to the company's admin.
2. On the device: `IGNIS_SERVER_URL=https://<api>`, optionally `IGNIS_RING_LEDS`; the unit is
   `device/roomd/systemd/ignis-roomd.service`. Only `--fake` runs: no hardware adapter exists.
3. The admin creates the room and pairs it in the web app. The room's printed code or link
   (`/join#code=...`) is how phones join.

Registering a device against staging has no safe path yet: the database is private, and a one-off
task would write the secret and code to CloudWatch. A human decides how before the first unit.

`device/roomd/check/check.sh` builds and tests the service in a container (CI runs it, and
`cross.sh` for aarch64). `scripts/demo-m7.sh` shows a room end to end with a scripted device.

## Terraform (staging only)

```sh
infra/terraform/check.sh   # fmt -check, init -backend=false, validate, test (mocked provider)
```

Needs Docker and network access to the Terraform registry. No AWS credentials.

**A real `terraform plan` or `apply` is a human step.** Nothing here has been planned or applied
against an AWS account, so quotas, engine versions, instance types and IAM have not been checked
by AWS. State is local: there is no backend block.

Before the first apply, a human must:

1. Confirm the region (`sa-east-1` is provisional) and choose where the state is kept.
2. Get a certificate and set `certificate_arn`. `wss://` needs TLS. Without a certificate the load
   balancer accepts nothing unless `http_ingress_cidrs` lists specific addresses.
3. Set the values of the secrets `ignis-staging/DATABASE_URL` (see "Database migration"),
   `ignis-staging/SESSION_SIGNING_KEY` and `ignis-staging/DEEPGRAM_API_KEY` (the gateway uses
   Deepgram in staging). Terraform creates them empty, and tasks cannot start without values.
   Before real audio is sent, confirm Deepgram's data retention terms and list it as a
   subprocessor (`AGENTS.md` 8.4).
4. Set `judge_model` (gateway) and `report_model` (workers) to `<vendor>:<model>` (`anthropic`,
   `google` or `openai`). There are no defaults (D-001), and a plan with tasks and either one
   missing fails. Apply with them, then set the value of each secret Terraform creates, empty, for
   their vendors (one when both share a vendor): `ignis-staging/ANTHROPIC_API_KEY`,
   `ignis-staging/GEMINI_API_KEY` or `ignis-staging/OPENAI_API_KEY`. Both models receive what
   people said, so before any real data, for each vendor:
   - confirm the vendor is set to zero or minimal data retention (`AGENTS.md` 8.4);
   - for Gemini, use the paid tier;
   - list the vendor in the subprocessor list.
5. Sign-in mail and integrations (M6). Until these are done, sign-in and the integration routes
   answer 503:
   - register the domain (D-023), set `email_domain` and `sign_in_url`, and apply. Publish the
     DKIM records of the `email_dkim_tokens` output in the domain's DNS, and SPF and DMARC;
   - request SES production access for the region: a new account is in the sandbox and sends only
     to verified addresses (the task policy allows the sender's identity only, so check what a
     sandbox send to a verified address needs). Confirm SES is offered in the region;
   - list AWS SES in the subprocessor list. Mail is the only place a sign-in link goes;
   - for calendars and Slack, set `ignis-staging/NANGO_SECRET_KEY` and
     `ignis-staging/NANGO_WEBHOOK_SIGNING_KEY`, then apply with `integrations_enabled = true`.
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
   first. Then set `ignis-staging/WORKOS_API_KEY`, `ignis-staging/WORKOS_CLIENT_ID` and
   `ignis-staging/WORKOS_WEBHOOK_SECRET`, and apply with `sso_enabled = true`; it needs `sign_in_url` and `email_domain` (step 5).
   In WorkOS, register `sign_in_url` as the redirect URI and point the webhook at
   `https://<api>/v1/integrations/workos/webhook`. List WorkOS as a subprocessor.

   Data exports (M8) need nothing set: Terraform makes the private bucket (encrypted, files
   deleted after 7 days), gives the tasks their permissions and `IGNIS_EXPORTS_BUCKET`. The
   "export ready" and sign-in notices go through SES (step 5).
8. Practice (the `practice` service) has no tasks until `practice_model` and `tts_engine` are
   both set; neither has a default, and no vendor is chosen (D-001, M5):
   - `practice_model` as `<vendor>:<model>`; set the value of its vendor's secret;
   - `tts_engine` (`cartesia` or `elevenlabs`) with `tts_voice_en` and `tts_voice_pt_br`; set
     `ignis-staging/CARTESIA_API_KEY` or `ignis-staging/ELEVENLABS_API_KEY`. The gateway uses the
     same engine to say asked words, and runs without speech while it is unset. ElevenLabs needs
     `elevenlabs_zero_retention = true`; for Cartesia, zero retention is an account setting that a
     human must confirm;
   - before real data, confirm each vendor's retention terms and list it as a subprocessor.
9. Once an image exists: push it to ECR, apply with its `image_tag` and `desired_count` still 0,
   run the database migration below, then set `desired_count` (and `service_commands` if needed).
   The gateway stays at one task whatever `desired_count` says (`gateway_desired_count`, 0 or 1,
   D-048): a meeting's streams are grouped inside one gateway task, so more than one needs routing
   by meeting first. During a rolling deploy ECS briefly runs the old and new task together:
   deploy when no meeting is on.

### Database migration

The database is private, so migrations run as a one-off ECS task (`ignis-staging-migrate`). It
runs what `scripts/migrate.sh --app-login` runs (the image has no `scripts/`):
`src/storage/migrate.ts --app-login`. It connects as the RDS master user, with the user name and
password taken from the secret RDS manages (so rotation does not matter), applies the migrations
and makes the backend's login. Only its own execution role can read that secret.

First set `ignis-staging/DATABASE_URL` to the backend's URL. Choose a user name that is not the
master's and a random password (for example `openssl rand -hex 32`); the host is the
`database_address` output:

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

The exit code must be `0`. The log group `/ecs/ignis-staging/migrate` names the migrations applied,
or an error code.

What is deliberately absent:

- **Audio storage.** There is no audio bucket, not even for the benchmark audio that
  `AGENTS.md` 10.10 mentions. The only bucket holds data exports, deleted after 7 days.
- Web app hosting, Route 53, autoscaling, alarms, tracing, the production account and CI deployment.

Known limits:

- `DATABASE_URL` is a hand-set secret: the backend's own login, never the master's (which owns
  the database and rotates). Its password does not rotate by itself: change the secret, run the
  migration task, restart the services.
- The migration task, TLS to RDS with its certificate bundle, and the commands above have not run
  against AWS.
- `REDIS_URL` is `rediss://` (TLS) in staging. The cache has no password; its security group
  admits only the three services.
- Behind the load balancer, `/v1/practice/*` (the practice sockets) goes to `practice` and the
  rest to `gateway`; `POST /v1/me/practice` answers with a `stream_url` on that path (D-021).
- `practice` runs the turn detector on `task_cpu` (512 by default). It was measured on 1 CPU
  (about 80 ms a call): measure again, or raise it, before real use. Stopping a task ends its
  sockets; a client that reconnects resumes the same scene and clock.
- The image build downloads the two voice models from GitHub and Hugging Face (and the RDS
  certificates from AWS): it needs that network access.
- `db_multi_az` is off by default. Turn it on before the first pilot.
