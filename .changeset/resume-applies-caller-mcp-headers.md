---
'@truefoundry/trueforge': patch
---

A tool approval or other send on a paused turn now runs with the sender's own MCP headers and credential. A paused turn still kept in memory was resumed with the resources resolved for the caller that started it, so an `x-tfg-mcp-headers` sent with the approval was ignored until the paused keepalive expired. When the sender's identity, credential or turn-resource headers differ, the kept run is offloaded and the turn is rebuilt for the sender.
