---
'@truefoundry/trueforge-core': patch
---

Retry the Code Mode NATS connect for about 16 seconds (15 attempts, 1s apart, 3s per attempt) instead of 3 attempts over 0.75s. A sandbox that just started or resumed serves exec before its NATS listener is up, and the preview proxy answers 502 until then, which made Code Mode fail the turn with "NATS bridge setup failed".
