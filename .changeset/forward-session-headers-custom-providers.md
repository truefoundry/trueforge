---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Model calls to providers other than TrueFoundry now carry `x-tfg-session-id`, `x-tfg-turn-id`, `x-tfg-thread-id`, and, for saved agents, `x-tfg-agent-id`, so a gateway such as LiteLLM can group a session's calls.
