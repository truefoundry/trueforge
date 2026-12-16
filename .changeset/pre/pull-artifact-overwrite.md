---
"@truefoundry/trueforge-core": patch
---

`pull_artifact` now writes to one sandbox directory per artifact, replacing the previous pull only after every file downloads, and is limited to 10 pulls per turn.
