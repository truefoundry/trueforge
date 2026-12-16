---
'@truefoundry/trueforge-core': patch
'@truefoundry/trueforge': patch
---

Model calls to non-TrueFoundry providers now carry `x-tfg-session-id`, `x-tfg-turn-id`, `x-tfg-thread-id` and, for saved agents, `x-tfg-agent-id`, so a gateway can group a session's calls and tell sub-agent calls apart. The headers are taken from the call's `tfg.*` tags; other tags, including the agent name, are not sent as headers. TrueFoundry calls are unchanged and keep getting the ids in `x-tfy-metadata`.
