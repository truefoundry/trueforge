---
'@truefoundry/trueforge': patch
---

Fail at startup when an `OUTBOUND_URL_ALLOWED_HOSTS` or `OUTBOUND_URL_BLOCKED_HOSTS` entry is not a bare hostname or IP address (for example `localhost:7466` or `http://127.0.0.1:3000`). Such entries never matched, so the host stayed blocked (or unblocked) without any hint.
