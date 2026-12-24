---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Stop the sandbox when a turn ends or is cancelled, so shell commands and background processes it started do not keep running. Its files are kept for the next turn.
