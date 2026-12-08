---
"@truefoundry/trueforge-core": patch
---

Each thread keeps its own Code Mode approval broker. The sandbox looks the broker up by thread id when a script exec starts.
