# Business continuity and disaster recovery policy

> **DRAFT. Not approved, not in force. Proposed owner: Luís (D-098, D-133).** No restore test has run yet.

## Objectives proposed (`D-142`, `#75`)

- **Availability target:** **99.5%** monthly for production services.
- **Recovery Time Objective (RTO):** **<= 4 hours**.
- **Recovery Point Objective (RPO):** **<= 24 hours** (`~5 minutes` via RDS Point-in-Time Recovery).

## Rules proposed

1. Durable state resides in Amazon RDS PostgreSQL with daily automated backups and 7-day Point-in-Time Recovery (PITR). Infrastructure is declared in `infra/terraform/` for repeatable recovery.
2. Recovery procedures and store-by-store failover limits are maintained in [`CONTINUITY-PLAN.md`](../CONTINUITY-PLAN.md).
3. Capacity alarms (`infra/terraform/monitoring.tf`) monitor ECS CPU/memory, ALB 5XX/p95 latency, RDS CPU/connections/storage, and Valkey memory.
4. A staging PITR restore test must succeed and be recorded before onboarding pilot customer data, and repeated quarterly thereafter (`#74`).

## Open

- First end-to-end RDS PITR restore test (`#74`, `SOC2-GAPS.md` Gap 13).
- Single-node Valkey failover limitation (`CONTINUITY-PLAN.md`).
