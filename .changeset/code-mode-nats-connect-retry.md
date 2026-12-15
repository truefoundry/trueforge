---
'@truefoundry/trueforge-core': patch
---

Retry the Code Mode NATS connect with exponential backoff for up to 30 seconds. A sandbox that just started or resumed serves exec before its NATS listener is up, and the preview proxy answers 502 until then, which made Code Mode fail the turn with "NATS bridge setup failed".
