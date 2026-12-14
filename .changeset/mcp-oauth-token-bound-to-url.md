---
'@truefoundry/trueforge': patch
---

Bind stored MCP OAuth tokens to the server URL they were issued for. A token is only sent to, refreshed for, or reported as authenticated against that same URL; any other token is discarded. Tokens stored before this change have no recorded URL and are not reused, so affected users re-authorize once.
