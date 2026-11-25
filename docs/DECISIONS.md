# Decisions

Numbered decisions, newest last. D-001 to D-005 are copied from `AGENTS.md` 20.1.

| Id | Date | Decision | Where |
|---|---|---|---|
| D-001 | 2026-11-24 | **No model vendor is fixed.** Each model task (judge, report, practice partner, offline labelling) is chosen by a bake-off on our own data when its milestone builds it; vendors may differ per task | 10.3 |
| D-002 | 2026-11-24 | **The backend is TypeScript**, on Node.js or Deno, chosen by a spike in M0 | 10.1 |
| D-003 | 2026-11-24 | **AWS** is the cloud | 10.10 |
| D-004 | 2026-11-24 | **Amazon RDS for PostgreSQL**, not Supabase: leaving Supabase later means unwinding its sign-in, storage and functions; RDS is plain Postgres | 10.10 |
| D-005 | 2026-11-24 | The 18-month plan in `AGENTS.md` 5.9 (base case ≈ US$575k ARR) is the team's working target | 5.9 |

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
