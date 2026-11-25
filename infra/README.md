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
DATABASE_URL=<owner URL> IGNIS_ENV=dev scripts/migrate.sh --dev-login   # without the flag outside dev
DATABASE_URL=postgresql://ignis_app_dev:ignis_app_dev_only@127.0.0.1:5432/ignis   # the backend
```

Outside dev, make the backend's login by hand: `CREATE ROLE <name> LOGIN ... IN ROLE ignis_app`.
Storage refuses to work as an owner, superuser or BYPASSRLS role. The storage tests need the
superuser URL: they make and drop their own database.

pgvector is available but not enabled: run `CREATE EXTENSION vector;` (a migration will).
Valkey keeps nothing across restarts.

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
3. Set the values of the secrets `ignis-staging/DATABASE_URL`,
   `ignis-staging/SESSION_SIGNING_KEY` and `ignis-staging/DEEPGRAM_API_KEY` (the gateway uses
   Deepgram in staging). Terraform creates them empty, and tasks cannot start without values.
   Before real audio is sent, confirm Deepgram's data retention terms and list it as a
   subprocessor (`AGENTS.md` 8.4).
4. Set `judge_model` to `<vendor>:<model>` (`anthropic`, `google` or `openai`). There is no
   default (D-001), and a plan with tasks and no model fails. Apply with it, then set the value of
   the one secret Terraform creates for that vendor, empty: `ignis-staging/ANTHROPIC_API_KEY`,
   `ignis-staging/GEMINI_API_KEY` or `ignis-staging/OPENAI_API_KEY`. The judge receives what
   people said, so before any real data:
   - confirm the vendor is set to zero or minimal data retention (`AGENTS.md` 8.4);
   - for Gemini, use the paid tier;
   - list the vendor in the subprocessor list.
5. Once an image exists: push it to ECR and set `image_tag`, `service_commands` and
   `desired_count`.

What is deliberately absent:

- **Audio storage.** There is no audio bucket, not even for the benchmark audio that
  `AGENTS.md` 10.10 mentions. The only bucket holds data exports, deleted after 7 days.
- SES, Route 53, autoscaling, alarms, tracing, the production account and CI deployment.

Known limits:

- `DATABASE_URL` is a hand-set secret. RDS manages the master password in its own secret and
  rotates it, so a URL copied from it goes stale. The backend needs its own database role before
  it stores data; that role must not own the tables, or row-level security is bypassed.
- `REDIS_URL` is `rediss://` (TLS) in staging. The cache has no password; its security group
  admits only the three services.
- Only `gateway` is behind the load balancer. How clients reach `practice` is not decided.
- `db_multi_az` is off by default. Turn it on before the first pilot.
