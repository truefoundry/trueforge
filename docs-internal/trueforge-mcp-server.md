# TrueForge MCP management server

Status: implemented design.

## 1. Goal

Add a first-party MCP server that lets an agent running in a TrueForge draft session manage the same TrueForge deployment through the existing public API.

The first version exposes:

- create, list, get, and update agents;
- create, list, get, and update schedules, and read their runs;
- create, list, get, and update sandbox environments;
- read access to configured models, MCP servers, and skills.

The MCP server is a control-plane adapter hosted by TrueForge itself. It is exposed as a built-in remote MCP connector that inline draft sessions can resolve and invoke.

This change implements the backend endpoint, connector resolution, draft-session enforcement, and hidden UI auto-attachment for inline drafts.

The server does not execute agent turns. The existing turn runtime remains the MCP client and connects back to this first-party server over Streamable HTTP.

## 2. Terminology and scope

In this document, **environment** means the existing sandbox-environment resource at `/api/v1/sandbox-environments`.

TrueForge does not currently have a standalone environment-variable API. Environment variables are fields in a sandbox-environment manifest:

```ts
manifest.environment_variables: Record<string, string>
```

Networking secrets are a separate field:

```ts
manifest.networking.secrets: Array<{
  env: string;
  value: string;
  hosts: string[];
}>
```

Plain `environment_variables` are currently returned by the HTTP API without redaction. Networking secret values are redacted by the API. The MCP server preserves the API response as-is and does not add a second redaction policy.

### 2.1 Non-goals for v1

- Running agents, creating sessions, or streaming turns.
- Creating, updating, or deleting model providers, MCP server definitions, or skills.
- Starting third-party MCP OAuth flows.
- Deleting agents, schedules, or sandbox environments.
- Triggering schedules immediately.
- Providing an MCP prompt or resource surface.
- A stdio-first distribution or standalone MCP process.
- Changing `frontend` or `trueforge-ui` to display, select, remove, or configure the connector.
- Implementing UI save-flow behavior or UI approval-policy defaults for this connector.
- Adding a new authorization model or bypassing existing TrueForge authorization.

## 3. Design decisions

### 3.1 Host the MCP endpoint in TrueForge

Implement the server inside `packages/trueforge` and mount it at:

```text
/mcp
```

The route uses the normal TrueForge authentication middleware. It is deployed, scaled, and addressed with the same origin as the rest of the TrueForge API.

MCP does not mandate a specific endpoint path; the [Streamable HTTP specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) requires one endpoint and uses `/mcp` in its examples. Use `/mcp` rather than `/api/v1/mcp` because this is an MCP protocol endpoint, not a versioned REST resource. MCP protocol versions are negotiated through the protocol itself.

The implementation remains a separate module under `src/mcp/server/trueforge`, but it is not a separate process or publishable package in v1. This placement is intentional because the endpoint needs:

- the authenticated `RequestContext`;
- the canonical public TrueForge URL;
- existing logging and request limits;
- the same deployment lifecycle as draft sessions;
- request-scoped caller credentials.

### 3.2 Use Streamable HTTP transport

The first version uses the MCP SDK's Streamable HTTP server transport.

```text
Inline draft session
  -> TrueForge turn API
  -> RemoteMCP / StreamableHTTPClientTransport
  -> POST /mcp
  -> request-scoped generated SDK passthrough client
  -> TrueForge /api/v1 resource API
```

TrueForge's runtime already connects to URL-based MCP servers with Streamable HTTP and falls back to SSE for legacy servers. A stdio transport cannot be reached by a server-side draft session and would require launching one child process per deployment or session.

The control-plane MCP is stateless in v1:

- each MCP request authenticates independently;
- tool calls do not retain server-side session data;
- the transport does not issue an MCP session id;
- protocol GET/DELETE requests return the transport's stateless response or method-not-allowed behavior.

SSE and stdio server transports are not needed for v1.

### 3.3 Generate the curated pass-through surface from OpenAPI

Public API operations opt in to the MCP surface explicitly with `x-trueforge-mcp`. The extension contains the stable tool name, manually authored description, and annotations. Descriptions are authored in `src/routes/mcpExtensions.ts`; they are never derived from an OpenAPI operation summary or description.

The build deterministically generates `src/mcp/server/trueforge/generated/tools.ts` from the tracked OpenAPI document. Each descriptor contains the exact flattened path, query, and JSON-body input schema, fixed HTTP method and path, and authored MCP metadata. Generation fails for duplicate names, missing metadata, and unsupported parameter locations or schema shapes. Only annotated operations are exposed.

Generated handlers use the generated SDK's raw `fetch` passthrough to call the existing public API. They do not call stores, duplicate HTTP handler logic, or pass documents through the SDK's camel-case model conversion.

This preserves:

- HTTP authentication and authorization;
- creator/manager checks for agents and schedules;
- request validation;
- secret redaction;
- TrueFoundry-managed resource behavior;
- API error codes and messages.

Generated MCP inputs match their selected OpenAPI operations exactly and use canonical snake-case HTTP wire JSON. Results are returned as raw API JSON, so a get result can be reused in a full-replacement mutation without camel-case/snake-case loss.

Semantic behavior stays explicit:

- `get_current_session` is a custom tool because its session id comes from the trusted runtime header rather than a model-visible argument;
- generated agent tools forward manifests unchanged; their descriptions tell callers to remove the draft-only `trueforge` connector, and the saved-agent API rejects it if retained;
- sandbox update remains a custom wrapper because it adds update-only intent over the API's upsert `PUT`.

The SDK client base URL comes from trusted server configuration, not from a tool argument or an unvalidated `Host` header.

### 3.4 Preserve the draft caller's authority

The connector forwards the authenticated draft caller's credential for both hops:

1. the turn runtime sends it to `/mcp`;
2. the MCP tool handler sends it to the selected `/api/v1/*` resource endpoint.

The credential comes from `RequestContext.user_credential`. It is captured by the request-scoped MCP server and SDK client and is never accepted as a tool argument.

In standalone mode, both hops use the standalone request context and no token is required.

Do not use `TRUEFORGE_API_KEY` for these tools. That key authenticates selected `/api/internal/*` routes and would elevate a user's draft session to service authority.

Do not store the user's Bearer token in:

- the MCP server manifest;
- the draft `AgentSpec`;
- a turn snapshot;
- an MCP session;
- logs or tool results.

Authorization remains entirely server-side:

- agent updates require the existing agent manage permission;
- schedule mutations retain creator checks;
- reads retain the existing authenticated-user visibility;
- a `403`, `404`, or `424` from TrueForge is returned as a tool error, not retried with elevated credentials.

A resumed inline turn must still resolve the draft-only connector and have a live user credential. Background work without that credential returns an authentication error instead of falling back to a service token. Schedule dispatch never resolves the connector.

### 3.5 Expose a reserved built-in connector

The built-in connector is named:

```text
trueforge
```

Reserve both of these MCP server names so neither can be claimed by a settings row or an agent manifest:

```text
trueforge
truefoundry
```

`trueforge` is the active built-in connector name. `truefoundry` is reserved as well to prevent a user-defined MCP server from impersonating a first-party namespace. Attempts to create, update, or claim either name through settings or a manifest are rejected.

Separate MCP definition persistence (`IMcpServerStore`), OAuth client persistence (`IOAuthClientStore`), and runtime lookup/authentication (`IMcpServerResolver`). Database implementations provide the first two capabilities. `McpServerResolver`, outside the database package, implements only runtime behavior using those stores. API routers receive each capability separately, and turn execution depends only on the resolver.

Interactive turns wrap their configured resolver with a request-scoped `TrueForgeMcpServerResolver`. It returns the virtual record by exact name and derives invoke headers from `RequestContext.user_credential` and the inbound `x-trueforge-*` headers. `getMcpConnection` otherwise follows the same record/header path for built-in and persisted MCPs, adding only the built-in endpoint's trusted network policy.

The virtual resolver does not implement persistence or generic listing, so filtering, sorting, and pagination remain unambiguous. Schedule execution uses the configured resolver directly and therefore cannot resolve `trueforge`.

Inline draft `AgentSpec` validation may accept the built-in name without finding a database row. Saved agents and settings mutations still reject both reserved names.

The token is resolved per turn request, not embedded in the virtual manifest. Existing `InlineMcpServerStore` behavior is not sufficient because its header auth is manifest-backed and may be persisted or supplied by the caller.

The TrueForge UI adapter automatically includes `{ name: "trueforge" }` when it creates or updates an inline draft spec, but removes it when converting API responses to UI state so it never appears in the connector picker. Other API callers must include it explicitly.

Do not add the connector to the MCP catalog, available-connector listing, or persistence. It is an implicit reserved backend capability, not a user-selectable connector.

### 3.6 Restrict connector resolution to draft contexts

For v1, a draft session is precisely a session whose stored agent binding is:

```ts
session.record.agent.type === 'inline';
```

This is the existing server distinction between a mutable inline session and a session bound to a named agent by reference.

The built-in connector must be enabled only in these contexts:

- inline-session create and update validation;
- turn resource resolution after loading an inline session.

It must be disabled in:

- agent create and update validation;
- named/reference session validation and turn resolution;
- schedule dispatch;
- settings CRUD;
- any resource resolution without a loaded session.

The endpoint does not authorize a call by loading the session or turn. The turn runtime stamps `x-trueforge-session-id` from the executing session, overwriting any client-supplied value, and `get_current_session` reads that session through the public API. Other inbound `x-trueforge-*` headers are forwarded without interpretation. Draft-only behavior is enforced on the normal path by attaching the connector only to inline drafts and rejecting it from saved agent manifests. Create and update agent descriptions tell callers to remove `trueforge` from a copied chat spec; the adapter does not silently modify the manifest.

The endpoint relies on normal TrueForge authentication. Persisted session/turn validation can be added later if stronger isolation becomes necessary.

### 3.7 Use action-first snake-case tool names

MCP constrains the shape and uniqueness of tool names but does not standardize domain naming. The [tool specification](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) recommends unique, case-sensitive names of 1–128 characters using letters, digits, `_`, `-`, or `.`. Use action-first `snake_case`, which follows common MCP examples and reads naturally when selected by a model:

```text
get_current_session
list_agents
get_agent
create_agent
update_agent
list_schedules
get_schedule
list_schedule_runs
```

Names remain within the MCP-safe character set and are unique within the server. The server identity already supplies the TrueForge namespace, so tool names do not repeat a `trueforge_` prefix.

### 3.8 Server identity and instructions

The MCP `initialize` response advertises server identity and optional top-level instructions. Set them so a client or model can frame this server's scope before inspecting individual tools:

- **name:** `trueforge`
- **title:** `TrueForge server`;
- **version:** the running TrueForge release version;
- **instructions:**

> Build and configure agents and their supporting entities on the same TrueForge harness you are running on: create, update, and read agents, schedules, and sandbox environments, and read the configured models, MCP servers, and skills they can reference. You are running inside a draft chat. Call get_current_session to read that chat — its title and inline agent spec, including the model, instructions, MCP servers, skills, and sandbox the user configured — and use that spec when saving the chat as an agent. You cannot run agents or execute turns through this server; it only defines and configures them.

## 4. Tool catalog

### 4.1 Agents

#### `get_current_session`

Maps to `GET /api/v1/sessions/{session_id}` for the session id stamped on the executing turn.

Description:

> Read this chat's configuration: its title and inline agent spec, including the model, instructions, MCP servers, skills, and sandbox configured here. Use that spec as the manifest when saving this chat as an agent. This returns the chat configuration, not the message transcript.

Input: none.

Returns the session. For an inline draft, `agent.spec` is the configuration to save. The tool is unavailable when the call is not part of a draft chat turn.

MCP annotations:

```ts
{
  readOnlyHint: true;
}
```

#### `list_agents`

Maps to `GET /api/v1/agents`.

Description:

> List agents, with optional filters. Returns one paginated page.

Input:

```ts
{
  limit?: number;
  page_token?: string;
  agent_name?: string;
}
```

Returns one page of agents and the API pagination object. `agent_name` remains the API's case-insensitive substring filter. The tool does not automatically read every page.

MCP annotations:

```ts
{
  readOnlyHint: true;
}
```

#### `get_agent`

Maps to `GET /api/v1/agents/{agent_id}`.

Description:

> Get one agent by its immutable ID, including the complete manifest needed to review or update it.

Input:

```ts
{
  agent_id: string;
}
```

Returns the agent, including its complete manifest. This lets a caller inspect the current document before using the full-replacement update tool.

MCP annotations:

```ts
{
  readOnlyHint: true;
}
```

#### `create_agent`

Maps to `POST /api/v1/agents`.

Description:

> Create a named agent from a complete manifest. The name is immutable and all referenced models, MCP servers, skills, and sandbox environments must exist. Call `get_agent` on an existing agent to obtain a complete, valid manifest to use as a template.

Input:

```ts
{
  name: string;
  description: string;
  manifest: AgentSpec;
}
```

Returns the created agent.

The name is immutable, and `tfg` and `trueforge` remain reserved. Model, MCP server, skill, and sandbox-environment references are validated by the TrueForge API.

MCP annotations:

```ts
{
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false
}
```

#### `update_agent`

Maps to `PUT /api/v1/agents/{agent_id}`.

Description:

> Replace an agent's description and complete manifest by immutable ID. This is a full replacement: omitted manifest fields are removed. Call `get_agent` first to retrieve the current complete manifest and edit it as a template rather than authoring one from scratch.

Input:

```ts
{
  agent_id: string;
  description?: string;
  manifest: AgentSpec;
}
```

Returns the updated agent.

`manifest` is a full replacement, matching the HTTP API. The tool description must warn that omitted manifest fields are removed. The MCP adapter must not invent a generic deep-merge algorithm for `AgentSpec`, because array merge and field removal semantics would be ambiguous.

MCP annotations:

```ts
{
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true
}
```

### 4.2 Schedules

#### `create_schedule`

Maps to `POST /api/v1/schedules`.

Description:

> Create a recurring schedule for a named agent using a task, five-field cron expression, IANA timezone, in active or paused status.

Input:

```ts
{
  agent_name: string;
  name: string;
  manifest: {
    task: string;
    cron: string;
    timezone?: string; // defaults to UTC
    status?: 'active' | 'paused'; // defaults to active
  };
}
```

The API enforces a five-field cron expression and a minimum one-hour interval.

#### `list_schedules`

Maps to `GET /api/v1/schedules`.

Description:

> List schedules, with optional filters. Returns one paginated page.

Input exposes the existing filters and pagination:

```ts
{
  agent_names?: string[];
  created_by_me?: boolean;
  page_size?: number;
  page_token?: string;
}
```

Returns both `data` and the API pagination object. The tool does not automatically read every page.

#### `get_schedule`

Maps to `GET /api/v1/schedules/{schedule_id}`.

Description:

> Get one schedule by its ID, including its bound agent, task, cron expression, timezone, and status.

Input:

```ts
{
  schedule_id: string;
}
```

#### `list_schedule_runs`

Maps to `GET /api/v1/schedules/{schedule_id}/runs`.

Description:

> List runs for a schedule, including status, scheduled and triggered times, and failure reason. Returns one paginated page.

Input:

```ts
{
  schedule_id: string;
  page_size?: number;
  page_token?: string;
}
```

Returns one page of runs and the API pagination object. Each run includes its status, scheduled time, trigger time, and failure reason where applicable.

The existing read authorization is preserved: the schedule creator or a caller allowed to manage the bound agent may read its runs.

#### `update_schedule`

Maps to `PUT /api/v1/schedules/{schedule_id}`.

Description:

> Replace a schedule's name and complete manifest by immutable ID. The bound agent cannot change, and omitted optional fields return to their defaults.

Input:

```ts
{
  schedule_id: string;
  name: string;
  manifest: {
    task: string;
    cron: string;
    timezone?: string;
    status?: 'active' | 'paused';
  };
}
```

The agent binding is immutable. The schedule manifest is a full replacement; omitted optional fields return to their defaults.

Annotations:

- list, get, and list-runs: `readOnlyHint: true`;
- create: mutating, non-destructive, non-idempotent;
- update: mutating, destructive, idempotent;

### 4.3 Sandbox environments

The HTTP API exposes atomic create through `POST` and create-or-update through `PUT`. The MCP surface uses `POST` for create and adds an existence guard around `PUT` for update intent.

#### `create_sandbox_environment`

Maps to `POST /api/v1/sandbox-environments`.

Description:

> Create a reusable sandbox environment that agents run in, defining its resources, environment variables, networking, and build configuration.

Input:

```ts
{
  manifest: SandboxEnvironmentManifest;
}
```

The API atomically rejects an existing name with `409`. The name `default` remains reserved.

#### `list_sandbox_environments`

Maps to `GET /api/v1/sandbox-environments`.

Description:

> List sandbox environments. Returns one paginated page using the HTTP API's environment-value and secret-redaction behavior.

```ts
{
  page_size?: number;
  page_token?: string;
}
```

Returns one API page without modifying environment-variable values.

#### `get_sandbox_environment`

Maps to `GET /api/v1/sandbox-environments/{name}`.

Description:

> Get one sandbox environment by name, including its manifest, build status, resources, environment variables, and networking configuration.

Input:

```ts
{
  name: string;
}
```

Returns the API response unchanged. Plain environment-variable values are visible because the current API returns them; networking secret values remain redacted by the API.

#### `update_sandbox_environment`

Maps to an update-only wrapper over `GET /api/v1/sandbox-environments/{name}` and `PUT /api/v1/sandbox-environments`.

Description:

> Replace an existing sandbox environment with a complete manifest. The input name and manifest name must match; this tool never creates a missing environment.

Input:

```ts
{
  name: string;
  manifest: SandboxEnvironmentManifest;
}
```

Behavior:

1. Require `name === manifest.name`.
2. Get the existing environment and return not-found if absent.
3. Send the supplied full manifest to `PUT /api/v1/sandbox-environments`.

The manifest is a full replacement. Requiring the complete document avoids hidden merge behavior and allows fields to be intentionally removed. The update-only check is best-effort because the underlying `PUT` remains an upsert; strict behavior under concurrent deletion requires an update-only HTTP operation.

The MCP tool must preserve literal API redaction placeholders in `networking.secrets`; the HTTP API interprets them as "keep the existing value." The MCP adapter does not create redaction placeholders of its own.

Environment deletion is intentionally omitted from v1.

### 4.4 Read-only configuration

#### `list_models`

Maps to `GET /api/v1/models`.

Description:

> List configured models available for agent and draft configuration.

Returns the authenticated chat/composer projection of configured model FQNs. It does not expose provider API keys or the admin settings projection.

#### `list_mcp_servers`

Maps to `GET /api/v1/mcp-servers`.

Description:

> List configured MCP servers, including each server's current authentication status.

Returns the authenticated chat/composer projection, including live per-user authorization status where provided by the API. It does not expose admin header configuration.

#### `get_mcp_server`

Maps to `GET /api/v1/mcp-servers/{name}`.

Description:

> Fetch one MCP server by name — its public connection details and current authentication status — to confirm it exists and is authenticated before referencing it in an agent.

Returns one chat/composer projection. `list_mcp_server_tools` is not included in v1 because the requested scope is configuration discovery, not recursively importing third-party MCP tools.

#### `list_skills`

Maps to `GET /api/v1/skills`.

Description:

> List the skills you can add to an agent, each with its name and description. Use it to find a skill to reference in a manifest.

Returns configured skill names and descriptions.

#### `list_skill_versions`

Maps to `GET /api/v1/skills/versions?name=...`.

Description:

> List the available versions of a skill so you can pin a specific version when referencing it in an agent manifest.

Input:

```ts
{
  name: string;
}
```

All five tools have `readOnlyHint: true`.

## 5. Response and error contract

### 5.1 Successful results

Return both MCP text content and `structuredContent`:

```ts
{
  content: [
    {
      type: 'text',
      text: JSON.stringify(result)
    }
  ],
  structuredContent: result
}
```

Preserve the TrueForge response envelope, including `data` and `pagination`. Stable envelopes make tool output predictable and avoid adapter-specific response types.

Do not emit a second prose summary from the server. The calling model can summarize structured output.

### 5.2 Errors

Convert API failures to an MCP tool result with `isError: true`.

The text result should contain a compact safe object:

```ts
{
  status: number | null;
  code?: string;
  type?: string;
  message: string;
}
```

Preserve status and public API error fields when available. Do not include:

- request headers;
- Bearer tokens;
- raw request objects;
- response bodies that failed schema parsing;
- stack traces in MCP output.

Unexpected errors use the existing TrueForge logger with HTTP request, turn, and tool correlation ids.

SDK passthrough calls set `maxRetries: 0`; mutations are sent exactly once.

## 6. Endpoint lifecycle and request flow

Mount the authenticated protocol endpoint at `/mcp` for the HTTP methods required by Streamable HTTP.

For every MCP request:

1. normal TrueForge authentication creates `RequestContext`;
2. the route creates a stateless MCP server and transport;
3. `createTrueForgeMcpServer` registers the generated and custom tool set against a request-scoped SDK passthrough client;
4. the client uses the canonical TrueForge base URL and the current `user_credential`;
5. the transport handles the Web `Request` and returns a Web `Response`;
6. the transport and server are closed after the request completes.

Use the MCP SDK's Web-standard Streamable HTTP transport if the pinned SDK version provides it. Otherwise add a small Hono/Node request adapter around `StreamableHTTPServerTransport`; do not implement the MCP protocol manually.

The endpoint must use the existing:

- authentication middleware;
- request body limit;
- access logging and tracing;
- graceful server shutdown;
- public base URL configuration.

No new token, base URL, or MCP listener environment variables are introduced.

### 6.1 Self-connection and SSRF policy

Draft turns call the MCP endpoint from the TrueForge backend. Ordinary remote MCP connections use `mcpSsrfFetch`, which rejects loopback or private deployment addresses.

Do not weaken the general MCP SSRF policy. The resolved first-party connection supplies a `trusted-internal` network policy with its canonical URL and mTLS-aware fetch. The shared MCP transport accepts only:

- the server-configured canonical TrueForge origin; and
- the exact `/mcp` path.

The trusted policy must not accept a URL from an agent manifest, request header, or tool input. It requires every outgoing request to match the canonical endpoint exactly and disables redirects. All other remote MCP servers continue using `mcpSsrfFetch` unchanged.

The inbound Streamable HTTP transport enables DNS-rebinding protection. Allowed `Host` values and browser `Origin` values are derived only from `SERVER_URL` and the configured `PUBLIC_BASE_URL`, covering the internal self-call endpoint and the public deployment origin. Requests with any other host or browser origin return `403`.

## 7. Code layout

```text
packages/trueforge/
  src/
    http/
      tls.ts
    mcp/
      server/
        trueforge/
          route.ts
          server.ts
          result.ts
          types.ts
          wireApiClient.ts
          generated/
            tools.ts
          tools/
            custom.ts
  scripts/
    generate-mcp-tools.ts
    write-openapi.ts
  tests/
    unit/
      mcp/
        server/trueforge/
          tools.test.ts
```

`server.ts` creates the stateless MCP server and registers generated tools plus the two custom tools. `generated/tools.ts` is ignored and recreated by `build:gen`, matching the other generated sources in `packages/trueforge`. Tool unit tests use a fake SDK passthrough client and do not make network requests. `result.ts` owns success and secret-safe error shaping.

`route.ts` owns the canonical first-party endpoint, trusted network policy, request-scoped SDK client, virtual runtime resolver, and mounted protocol route. The shared internal TLS fetch in `http/tls.ts` is used by controller handoffs and the first-party MCP. Interactive turn handling layers the virtual resolver over the configured resolver; schedule handling does not.

## 8. Security and data handling

### 8.1 Environment values

Sandbox-environment tools return the same values and redaction placeholders as the HTTP API. The MCP layer does not redact plain `environment_variables` and does not offer an `include_environment_variable_values` option.

Environment values must still be excluded from MCP server logs. If plain environment variables require output redaction, implement that policy in the TrueForge HTTP API so every client observes the same contract.

### 8.2 Mutation boundaries

- Tool schemas are strict and reject unknown fields.
- Tool arguments cannot override base URL, token, headers, or the target tenant.
- Agent and environment updates clearly state full-replacement behavior.
- The adapter does not turn a not-found update into a create.
- The adapter does not follow arbitrary URLs returned by API objects.

### 8.3 Logs

Use the existing structured logger and apply key-based redaction for:

```text
authorization
token
api_key
value
environment_variables
secrets
```

Debug logging records tool name, duration, status, and correlation id, but not complete arguments or results.

### 8.4 UI integration

The TrueForge UI adapter always adds the connector to inline session create/update requests and removes it from saved-agent manifests. When reading an inline spec, it removes the connector before exposing that spec to UI state, so the connector picker never renders it.

The adapter writes only:

```ts
{
  name: 'trueforge';
}
```

to `AgentSpec.mcp_servers`;

- do not serialize its URL or authorization header into the draft spec;
- default mutating tools to approval-required;
- never expose a user-facing control for adding or removing it.

The backend rejects the reserved connector in a saved agent manifest. Agent tool descriptions tell callers to remove it from copied draft specs, while the adapter forwards submitted manifests unchanged.

## 9. Compatibility constraints

### 9.1 TrueFoundry mode

The selected tools use non-settings `/api/v1` routes. Reads of models, MCP servers, and skills work through their chat projections.

Some resources may still be externally managed:

- unsupported writes can return `424`;
- the MCP server reports that error unchanged;
- it must not fall back to `/api/v1/settings/*` or call ServiceFoundry directly.

The built-in connector forwards the caller's TrueFoundry credential. A reconstructed or scheduled turn without that credential receives `401`; it does not run with the controller or `TRUEFORGE_API_KEY` identity.

### 9.2 Full replacement APIs

Agent, schedule, and sandbox-environment update APIs use PUT semantics. The tool contract must not describe these operations as patches.

Adding patch-style tools later requires either:

- first-class HTTP PATCH endpoints with concurrency control; or
- resource-specific, explicitly documented merge rules and stale-write protection.

### 9.3 Pagination

List tools expose the API page size and token. They return one page. Automatic full traversal can create oversized MCP results and should only be added as a separately bounded operation.

### 9.4 Draft-only behavior

The connector resolves only for inline sessions. Named/reference sessions reject it even when the caller has a live credential.

Saved agent manifests cannot contain `{ name: "trueforge" }`. Schedule dispatch and other non-interactive execution therefore cannot resolve the connector.

The inline/reference distinction restricts normal connector use. The runtime forwards inbound `x-trueforge-*` headers unchanged; prefix membership alone grants nothing.

## 10. Implementation plan

### Phase 1: hosted endpoint and built-in resolution

1. Add the authenticated `/mcp` Streamable HTTP route.
2. Implement a stateless request-scoped MCP server and SDK passthrough client.
3. Reserve `trueforge` and `truefoundry`, and add exact-name built-in connection resolution outside the generic MCP store.
4. Add explicit draft-only validation and request-scoped connection resolution for inline sessions and turns.
5. Reject the reserved connector from saved agent manifests and reference sessions.
6. Forward `RequestContext.user_credential` without persisting it.
7. Add the narrowly scoped self-origin MCP connection path.
8. Add protocol tests for initialize, `tools/list`, tool call, invalid method, authentication, and clean request teardown.

### Phase 2: read-only tools and draft API integration

1. Add `list_agents` and `get_agent`.
2. Add `list_models`.
3. Add `list_mcp_servers` and `get_mcp_server`.
4. Add `list_skills` and `list_skill_versions`.
5. Add schedule list/get/list-runs and sandbox-environment list/get tools.
6. Verify sandbox-environment results preserve the API response contract.
7. Verify an inline draft containing `{ name: "trueforge" }` can create a turn, connect over Streamable HTTP, and call a read-only tool.

Shipping reads first validates packaging, authentication, and result contracts without control-plane mutations.

### Phase 3: mutations

1. Add agent create/update.
2. Add schedule create/update.
3. Add sandbox-environment create/update with intent preflight checks.
4. Add tests for permissions, not-found, conflict, validation, and `424` propagation.
5. Verify annotations in `tools/list`.

### Phase 4: deployment and documentation

1. Document the built-in connector and the future UI integration contract.
2. Document caller-credential forwarding and draft-only enforcement.
3. Document that sandbox-environment values follow the HTTP API contract.
4. Verify the endpoint behind the supported reverse-proxy/base-path configurations.
5. Run the draft-session API flow against standalone and authenticated deployments.

## 11. Tests

### 11.1 Contract tests per tool

For every tool:

- its public name, description, input schema, output schema, and annotations are stable;
- generated metadata and schemas remain in sync with the emitted OpenAPI document;
- valid input invokes the expected HTTP operation exactly once;
- unknown input fields fail validation;
- the API response envelope is preserved;
- API errors become safe MCP errors and a failed mutation is not retried;
- no token or secret appears in result or logs.

### 11.2 Transport and connector tests

1. Unauthenticated MCP requests return `401` when auth is enabled.
2. Initialize and `tools/list` work over Streamable HTTP.
3. The transport is stateless and does not retain caller context across requests.
4. Available-MCP discovery and generic store pagination do not expose the implicit connector.
5. Agent-spec validation resolves the virtual connector without a database row.
6. Invocation forwards the current caller credential.
7. Different callers cannot reuse each other's credential or SDK client.
8. The credential is absent from the manifest, draft spec, turn snapshot, logs, and tool output.
9. Settings mutations cannot create or replace an MCP server named `trueforge` or `truefoundry`.
10. The self-connection exemption accepts only the configured own origin and exact MCP path.
11. Ordinary remote MCP URLs still use the existing SSRF policy.
12. An inline draft can include the connector and invoke a read-only tool end to end.
13. A turn without a live credential fails instead of using a service credential.
14. Agent create/update rejects manifests containing the reserved connector.
15. A named/reference session cannot resolve the connector through the normal turn runtime.
16. Schedule dispatch cannot resolve the connector through the normal turn runtime.
17. An authenticated request reaches MCP handling without a session or turn store lookup.

### 11.3 Sandbox-environment intent tests

Create uses atomic HTTP `POST`; update uses a best-effort existence guard around upsert `PUT`. Cover the intent split beyond the generic contract tests in 11.1:

1. Create calls `POST` without a preflight and rejects an existing name.
2. Create rejects `default`.
3. Update rejects mismatched input and manifest names.
4. Update rejects a missing environment rather than upserting it.

### 11.4 Smoke matrix

Run a minimal tool call matrix against:

- a standalone inline draft without a token;
- an OIDC/TrueFoundry inline draft with a user token;
- an SDK-created inline draft that includes the connector;
- an unauthorized user;
- two concurrent users with different permissions;
- a named-agent interactive turn, which is rejected;
- a saved agent containing the reserved connector, which is rejected;
- a schedule dispatch attempt, which is rejected;
- a deployment where a write returns `424`.

## 12. Acceptance criteria

- TrueForge serves the fixed tool catalog over authenticated Streamable HTTP.
- The UI implicitly attaches the virtual `trueforge` connector to inline drafts without displaying it.
- Inline draft sessions that include the connector can resolve and use it.
- The connector is virtual and requires no MCP settings row.
- Named agents, reference sessions, and schedules cannot resolve it through the normal turn runtime.
- The MCP endpoint uses normal authentication but does not query persisted session or turn state.
- Every exposed operation maps to the existing `/api/v1` API.
- Pass-through operations are explicitly allowlisted with `x-trueforge-mcp` and generated deterministically.
- Tool descriptions remain manually authored rather than being inferred from OpenAPI prose.
- MCP request and response documents remain canonical snake-case HTTP wire JSON.
- Existing TrueForge authentication and authorization decisions are preserved.
- Each invocation uses the live draft caller's credential without persisting it.
- The general remote-MCP SSRF policy is not weakened.
- Schedule runs can be read with bounded pagination.
- Read-only model, MCP server, and skill tools never use admin settings routes.
- Sandbox-environment results preserve the HTTP API's value and redaction behavior.
- Full-replacement update semantics are visible in tool descriptions.
- No mutation is retried by the adapter.
- Tool and route unit tests pass without an external TrueForge deployment.
- End-to-end draft API smoke tests pass against standalone and authenticated TrueForge.

## 13. Follow-up decisions

The following are intentionally deferred:

1. Add UI discovery, connector selection/removal, approval defaults, and save-flow handling.
2. If needed, design environment-variable redaction in the TrueForge HTTP API rather than the MCP adapter.
3. Add strict conditional-create and optimistic-concurrency support to sandbox environments.
4. Add an optional stdio adapter if external desktop clients need this server.
5. Decide whether triggering an immediate schedule run belongs in the control-plane MCP.
6. Decide whether `list_mcp_server_tools` should expose tools from configured third-party MCP servers.
7. Add persisted session/turn validation at `/mcp` if the invocation-marker gate proves insufficient.
