---
'@truefoundry/trueforge': patch
'@truefoundry/trueforge-sdk': patch
---

`auth_status` (and the SDKs' `McpAuthStatus`) for a header-auth MCP server now carries `verified: false`, because the server is not contacted: `authenticated` means a credential is configured, not that the server accepted it. The field is optional and absent for other servers. Call `GET /api/v1/mcp-servers/{name}/tools` to verify a header credential.
