# Cryptography and key management policy

> **DRAFT. Not approved, not in force. Proposed owner: Luís (D-098, D-133).**

## Rules proposed

1. **In transit:** All public HTTP, WebSocket (`wss`), and mail paths enforce TLS 1.2+ (`infra/terraform/` ALB HTTPS listener and `secrets.tftest.hcl` TLS checks). Internal RDS and ElastiCache Valkey connections require TLS in production.
2. **At rest:** Amazon RDS, ElastiCache Valkey, S3 audit/export buckets, CloudWatch log groups, and SNS alarm topics encrypt data at rest using AWS KMS / service-managed keys defined in `infra/terraform/`.
3. **Hashing & tokens:** Room-device pairing codes, device secrets, and bearer/session secrets are never stored in plaintext in PostgreSQL; SHA-256 hashes or signed tokens are used (`services/core/src/codes.ts`).
4. **Key lifecycle:**
   - Runtime secrets (`DATABASE_URL`, `SESSION_SIGNING_KEY`, optional `IGNIS_VOICEPRINT_KEY`, vendor keys) live in AWS Secrets Manager (`scripts/aws-provision-secrets.sh`) — never committed to git or written to logs.
   - `SESSION_SIGNING_KEY` uses 32+ random bytes and revokes active sessions on rotation.
   - `IGNIS_VOICEPRINT_KEY` is distinct from session keys; losing it permanently renders stored voiceprints unreadable (`infra/README.md`).

## Open

- Formal key-rotation schedule (e.g., 90-day / annual cadence) once production AWS environments are deployed.
