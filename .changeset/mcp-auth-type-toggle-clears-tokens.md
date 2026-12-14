---
'@truefoundry/trueforge': patch
---

Clear stored MCP OAuth tokens, pending authorizations, and the registered DCR client when an MCP server's URL changes or its auth type moves away from DCR. Previously, switching a DCR server to header or no-auth (or changing the URL while toggling auth type) kept users' tokens, so they could be sent to the new URL.
