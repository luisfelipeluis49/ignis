# Continuity and disaster recovery plan (draft)

> **DRAFT. Not approved, not in force, no restore test performed yet. Proposed owner: Luís (D-098, D-133).**

## 1. Recovery targets (`D-142`, `#75`)

| Objective | Target | Mechanism & current caveat |
|---|---|---|
| **Availability** | **99.5%** monthly (pilot & initial commercial) | Multi-task ECS services (`gateway`, `workers`, `practice`) behind ALB + capacity alarms (`infra/terraform/monitoring.tf`) |
| **Recovery Time Objective (RTO)** | **<= 4 hours** | Rebuild ECS tasks / restore RDS point-in-time instance from Terraform + container registry |
| **Recovery Point Objective (RPO)** | **<= 24 hours** contracted (`~5 minutes` expected via RDS PITR) | Amazon RDS automated backups with **7-day retention** and continuous transaction log shipping (`infra/terraform/`) |

## 2. Store-by-store recovery posture

- **PostgreSQL (Amazon RDS):** Durable source of truth for companies, users, lexicons, reports, and audit logs. Backed up daily with 7-day Point-in-Time Recovery (PITR).
  - **Restore procedure (planned):**
    1. Restore a new RDS instance from the latest clean PITR timestamp using AWS Console or `aws rds restore-db-instance-to-point-in-time` inside the existing private subnet group and KMS key.
    2. Verify row counts and schema version (`scripts/migrate.sh` checks) via an SSM/bastion operator tunnel.
    3. Update the `DATABASE_URL` secret in AWS Secrets Manager (`scripts/aws-provision-secrets.sh`) and force a new ECS deployment across `gateway`, `workers`, and `practice`.
    4. Run health checks (`/healthz`, `/readyz`) and confirm ALB target health and CloudWatch error rates recover.
- **Ephemeral state (Amazon ElastiCache Valkey):** Holds short-lived rate-limit buckets, transient room/session coordination, and practice stream state — no durable customer reports or user accounts.
  - **Current gap (`#74`):** Terraform provisions a single-node Valkey replication group without automatic Multi-AZ failover. If Valkey fails, active live streams disconnect gracefully and new connections rebuild state once the node recovers or is replaced via Terraform. Multi-AZ failover will be evaluated before raising SLA commitments above `99.5%`.
- **Stateless compute & config (ECS Fargate, ALB, Directory):** Defined declaratively in `infra/terraform/` and immutable container tags in Amazon ECR. Re-created cleanly with Terraform and AWS Secrets Manager.
- **External subprocessors:** If an ASR, LLM, or TTS vendor experiences an outage, operator config swaps the active vendor (`subprocessors.yaml` / ECS task env) without altering database schema.

## 3. Verification and testing cadence

- **Required before pilot customer data (`#74`):** Execute one end-to-end staging PITR restore drill against a non-production database, measure actual elapsed RTO against the `<= 4h` target, verify `ignis_backend` RLS and login connectivity, and archive timestamped evidence under incident/drill notes.
- **Ongoing:** Quarterly restore verification and annual plan review following any major topology change.
