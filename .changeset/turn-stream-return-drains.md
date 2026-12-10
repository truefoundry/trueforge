---
"@truefoundry/trueforge-core": patch
---

Finish a turn stream when its consumer stops early, so wrappers release the run and graceful shutdown no longer hangs after an event-write failure.
