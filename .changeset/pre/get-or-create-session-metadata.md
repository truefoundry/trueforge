---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---
Accept optional `metadata` on `POST /api/internal/sessions/get-or-create-by-external-id`. It is applied only when the session is created and ignored when the session already exists, so callers no longer need a follow-up `PATCH /api/v1/sessions/{id}`.
