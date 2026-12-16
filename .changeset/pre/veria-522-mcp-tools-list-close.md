---
'@truefoundry/trueforge': patch
---

Close the request-owned MCP connection after `GET /api/v1/mcp-servers/{name}/tools`, so legacy SSE streams no longer outlive the request.
