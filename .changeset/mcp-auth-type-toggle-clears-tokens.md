---
'@truefoundry/trueforge': patch
---

Clear stored MCP OAuth tokens and pending authorizations when an MCP server's URL changes or it stops using DCR. When it stops using DCR, its registered OAuth client is removed too. Previously, switching a DCR server to header or no-auth kept users' tokens and client, so a later switch back to DCR at a new URL could send the old token to that URL.
