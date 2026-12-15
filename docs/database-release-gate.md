# R1 — Resilient Foundation release gate

Status: development candidate, not approved for merge or installation.

| Pillar | Evidence | Gate |
| --- | --- | --- |
| Capability | Existing resource resolution tests pass; no hybrid/RSI code included | Partial |
| Alignment | Explicit identity/checkpoint enrollment and offline confirmation | Partial; independent review pending |
| Safety | Backup overwrite refusal and checkpoint rejection tested | Partial; permission audit pending |
| Data integrity | 43 targeted tests pass, including real SQLite backup/restore command | Partial; migration checksums and historical backups pending |
| Operational resilience | Schema drift and incompatible history reject startup | Partial; live PostgreSQL, readiness and full server validation pending |

All five pillars must pass their release-specific criteria before approval. No score offsets failure or missing evidence. Full server typecheck was terminated with exit 137 in the development sandbox. No production deployment, RSI activation or database enrollment is authorized by this record. Review must bind the exact candidate commit and configuration; re-run evidence after changes.
