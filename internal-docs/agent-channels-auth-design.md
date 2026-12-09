# Agent Channels: Auth

## How auth works today

Two separate layers, applied in order:

1. **Authentication** — establishes _who is calling_, via `JwtGuardForSfyAdmin`. Either the caller presents the global `TFY_API_KEY` (a single flat secret, resolved as a system-admin session with no tenant of its own), or a real JWT — a logged-in user, or a gateway-installation service account minted for exactly one tenant.
2. **Route allowlisting** — `TenantSfyAdminOrGatewayTokenGuard` restricts a route to internal/gateway callers only (global key or a `GATEWAY_INSTALLATION`-owned service account); real end-user JWTs get rejected here even though they authenticated fine.
3. **Identity substitution** — `GatewayAssumeUserHeaderGuard` reads `x-tfy-assume-user` and, if present, _replaces_ the session with one resolved for whichever identity the header names (a real user or a real service account). This is what lets the gateway's one internal credential act "on behalf of" many different real principals per request, so downstream ownership/RBAC checks see the intended subject instead of the gateway's own generic identity.

Session/turn ownership and most RBAC checks (`READ_AGENT`, MLRepo read, skill-version access) assume the resolved identity is a real `user` or `serviceaccount` with an actual account and real roles — because until now, it always was.

## Why this doesn't work for agent channels

An inbound Slack message has no real user session behind it at all — no JWT, no logged-in person. The only thing making the request is the gateway itself, using its own internal credential.

Using that raw internal identity (`TFY_API_KEY` + the synthetic system subject, `serviceaccount/.../truefoundry/...`) as the actor for everything breaks down in three ways we hit directly this session:

- **No real account.** Endpoints that assume the caller has an account (skill-version bulk-get, prompt-manifest lookup) throw `missing account id for subject truefoundry`, because the synthetic system subject was never meant to be a real, account-bearing principal.
- **No stable ownership.** Session/turn ownership checks (`isSessionOwner`) compare the resolved subject against who created the session. The synthetic system subject isn't a legitimate "owner" concept, so re-reading a session created this way fails with `403 — you do not have permission`.
- **All-or-nothing permissions.** The only two states available to an internal caller are "bypass RBAC entirely as system admin" or "fail." There's no way to scope access down to "only this channel's own bound agent" — which is the actual shape of what agent-channels needs.

## How auth will work for agent channels

**New subject type:** `agent_channel`**.** A first-class identity, not a proxy for the internal service account.

- **Assume-user format:** `x-tfy-assume-user: agent_channel/<tenant>/<channel-name>/<controller>`. `GatewayAssumeUserHeaderGuard` resolves it by looking up `AgentChannelModel` by `(name, tenantName)` and builds a session with a _real_ account (`getUserSessionFromAgentChannel`) — same delegation model already used for assumed users/service accounts, just a new named identity. The gateway never holds a separate credential for the channel; its own internal token plus this header is the entire mechanism, exactly as it already works for the other two identity types.
- **Ownership:** sessions/turns created via the channel-thread endpoints are owned directly by `(subjectType: agent_channel, subjectId: channel.id)` — not by the internal service account — so ownership checks succeed naturally on every subsequent read, no bypass needed.
- **Permissions:** instead of `roles: []` (no access) or a full system-admin bypass (too much access), the session gets a computed, narrowly-scoped grant at build time — read access to exactly its own bound `agentId` and that agent's referenced skills/prompts, nothing tenant-wide. This lets it flow through the _same_ generic RBAC checks real users already pass (`READ_AGENT`, MLRepo read) without special-casing every endpoint it happens to touch.
- **Guard wiring:** the same three-guard chain, applied consistently — including the plain `GET /:id` session-read route it currently skips (needed now that ownership is a real, checkable fact) — bundled into one reusable decorator so it's a one-line addition per route instead of three guards to get right in order.
- **Tenant scoping:** already fixed — a gateway-installation token can't assume an `agent_channel` (or any identity) outside its own tenant, since `GatewayAssumeUserHeaderGuard` now cross-checks the assumed tenant against the calling token's own tenant.

Net effect: the gateway always authenticates as itself, always claims identity by naming the specific channel it's acting for, and SF resolves a real, narrowly-scoped, account-bearing session that flows through existing ownership and RBAC machinery unchanged — no synthetic-subject workarounds, no per-endpoint special cases.

## MCP tool calls made _by_ the agent?

This is a different auth path from everything above. It's about what identity the gateway uses when the _running agent_ calls out to an MCP server/tool mid-turn.

**Today:** there's no separate "MCP credential." The tool call simply reuses whatever `Session` is already attached to the request making the turn — the same session the auth layers above resolved. What headers actually get sent to the MCP server then depends on how that server's manifest is configured:

- **No auth** — nothing to resolve, works for anyone.
- **Passthrough** — forwards the caller's own inbound Authorization header as-is.
- **Header/env,** `auth_level: global` — a static bot/API key baked into the MCP server config, shared by every caller.
- **Header/env,** `auth_level: per_user` — requires a human to have pre-configured an individual "auth override" for their specific user id.
- **OAuth2** `authorization_code` — the classic human-in-the-loop consent flow (a person clicks "authorize" once; SF stores the resulting token, keyed by `(tenant, subjectType, effectiveUserId, mcpServerId)`).
- **OAuth2** `client_credentials` — a tenant/org-level bot credential, no human involved.
- **OAuth2** `token_exchange` **/** `id_jag` — forwards the caller's own real inbound JWT to SF as the subject to exchange for a downstream token.

**What this means for** `agent_channel`**:** the first four of these (no auth, passthrough, global header/env, client_credentials) work unchanged — none require a human to have done anything first, and passthrough naturally carries whatever the agent_channel session's own credential is. The per-user mechanisms don't: `header`/`env` with `auth_level: per_user` and OAuth2 `authorization_code` both require a real person to have already gone through a one-time consent/setup step tied to a real user id — an `agent_channel`'s synthetic subject id has never done that and can't (there's no human to click "authorize"). `token_exchange`/`id_jag` specifically need a real inbound user JWT to exchange, which an agent-channel-triggered turn simply doesn't have. Any of these hit today's "authentication required" path and either 401 with an authorization URL nobody can click, or fail outright.

One more concrete gap found while researching this: the gateway's own local `SubjectType` enum (`tfy-llm-gateway/src/services/AuthenticationService.ts`) doesn't have an `agent_channel` case at all yet, unlike the SF-side enum — so none of the MCP-auth cache-key/effective-user-id logic has been extended to even recognize this subject type. That needs adding regardless of which strategy below is chosen.

**Decision needed:** either (a) restrict agent-channel-triggered agents to MCP servers using no-auth/passthrough/global/client_credentials auth only — simplest, and consistent with "no human is present to authorize anything" — or (b) design a pre-provisioned, admin-configured credential path specifically for `agent_channel` identities on per-user-gated MCP servers, which is materially more design work and probably not needed for v1.

## Open decisions before implementation

- Confirm the exact scope of the computed `agent_channel` grant (bound agent + its skills/prompts only — anything broader defeats the point).
- Decide whether to add `GatewayAssumeUserHeaderGuard` to plain `GET /:id`, or introduce a separate internal read route instead.
- Decide the v1 stance on MCP tool auth for agent-channel-triggered turns: restrict to no-auth/passthrough/global/client_credentials servers, or invest in a broader per-user-auth story now.
- Add `agent_channel` to the gateway's own `SubjectType` enum (`AuthenticationService.ts`) so MCP-auth cache-key logic recognizes it at all.
