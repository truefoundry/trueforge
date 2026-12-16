---
"@truefoundry/trueforge": patch
---

On HTTP 401 the UI now pauses API calls, renews the session once via `POST /api/v1/auth/refresh` (shared across tabs), and retries the failed request; it redirects to login only when renewal fails. In TrueFoundry mode the server renews the session through ServiceFoundry; set `TRUEFOUNDRY_CLIENT_IP_HEADER` to match ServiceFoundry's `CLIENT_IP_HEADER` when it is not `CF-Connecting-IP`.
