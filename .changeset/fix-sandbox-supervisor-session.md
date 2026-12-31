---
'@truefoundry/trueforge': patch
---

Fix `runSupervisorSession` to return `128 + signal` when a child is terminated by a signal, register stdout/stderr listeners and timeout before writing `stdin`, and decode chunk-split UTF-8 output with `StringDecoder`.
