---
"@truefoundry/trueforge": patch
---

Return 502 (422 for a 401) from `GET /mcp-servers/{name}/tools` when the MCP server connects but rejects or times out on `tools/list`, instead of a 500.
