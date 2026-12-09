# Extending Agent Channels to Teams and WhatsApp — Platform Gotchas

Context: `tfy-llm-gateway/src/channels/` already supports Slack on top of the `chat` SDK (`chat/packages/`). `@chat-adapter/teams` and `@chat-adapter/whatsapp` already exist as full implementations in that SDK — extending support is mostly wiring (registering them in `adapterFor` in `src/channels/adapter.ts`, plus adding config types upstream in the manifest schema), not building new adapters. This doc captures the platform-specific behavior differences that affect that wiring and the product's session/subscription model.

## Extension point

```ts
// src/channels/adapter.ts
export const adapterFor: Record<string, (channel: AgentChannel) => Promise<Adapter>> = {
  slack: slackAdapter,
  // whatsapp: makeWhatsAppAdapter,  (later)
  // teams:    makeTeamsAdapter,     (later)
};
```

`webhookHandler.ts` is a single generic route for every platform (`POST /:tenantName/v1/agent-channels/:channelName/webhook`). It resolves the `AgentChannel`, looks up the adapter via the map above, and calls `adapter.handleWebhook(request)` — **all signature/auth verification is delegated to the adapter itself**, the gateway route does none of it. Adding a channel type means writing a `teamsAdapter(channel)` / `whatsappAdapter(channel)` factory analogous to `slackAdapter`, and registering it.

Manifest gap: `src/autogen/models.ts` currently only defines `AgentChannelSlackConfig`. Adding WhatsApp/Teams config types (`phoneNumberId`/`accessToken`/`appSecret`/`verifyToken` for WhatsApp; `appId`/`appPassword`/`tenantId` for Teams) requires an upstream servicefoundry manifest schema change + regen, independent of the adapter code. Draft shapes below, following the existing Slack pattern (discriminated `type`, `+uiType=SecretSelect` for anything secret-backed, `auth` as its own nested discriminated union so new auth types can be added later without touching the channel config shape).

## Draft manifests

### WhatsApp Business

```ts
/**
 * +label=WhatsApp Business
 * +icon=https://assets.production.truefoundry.com/whatsapp.svg
 * +usage=Reach the agent from a WhatsApp Business number (one WhatsApp Business phone number per channel).
 */
export interface AgentChannelWhatsAppConfig {
  /**
   * +uiType=Hidden
   * +value=whatsapp
   */
  type: 'whatsapp';
  /**
   * +label=Phone Number ID
   * +usage=The WhatsApp Business phone number ID. This is also the unique routing key — inbound
   * webhook events are matched to this channel by phone_number_id.
   * +sort=100
   */
  phone_number_id: string;
  /**
   * +label=Verify Token
   * +usage=Shared secret for the initial webhook handshake (GET request, hub.verify_token challenge).
   * +sort=110
   * +uiType=SecretSelect
   */
  verify_token: string;
  /**
   * +label=App Secret
   * +usage=Meta app secret, used to verify X-Hub-Signature-256 on inbound webhook events (POST).
   * +sort=120
   * +uiType=SecretSelect
   */
  app_secret: string;
  auth: AgentChannelWhatsAppAuth;
}

/**
 * Access-token auth: a long-lived Meta access token is provided directly (one WhatsApp Business
 * account per channel). Stored as a reference (tfy-secret://…).
 * +label=Access Token
 * +usage=Provide the Meta access token directly.
 */
export interface AgentChannelWhatsAppAuth {
  /**
   * +value=access-token
   * +uiType=Hidden
   */
  type: 'access-token';
  /**
   * +label=Access Token
   * +usage=Meta access token used to post messages via the Graph API.
   * +sort=100
   * +uiType=SecretSelect
   */
  access_token: string;
}
```

Notes on this shape, from what the adapter actually needs (`chat/packages/adapter-whatsapp/src/index.ts`):

- `phone_number_id` doubles as both the Graph API routing parameter (which number sends the reply) _and_ half of the thread id (`whatsapp:{phoneNumberId}:{userWaId}`) — unlike Slack's `app_id`, which is unused for gateway routing (routing is by `channelName` in the URL path), this field is load-bearing for the adapter's own thread-id construction, so it must be exact and immutable once a channel is created.
- `verify_token` is only ever used once per webhook registration (the `GET` handshake) — it doesn't need `SecretSelect`-grade rotation ergonomics the way `app_secret`/`access_token` do, but keeping it a secret reference is still right since it's compared against attacker-controlled input if the endpoint is ever probed.
- No `signing_secret` field separate from `app_secret` — WhatsApp folds webhook-signature verification and the app secret into one value, unlike Slack, which has a distinct `signing_secret` from the bot token.

### Microsoft Teams

```ts
/**
 * +label=Microsoft Teams
 * +icon=https://assets.production.truefoundry.com/teams.svg
 * +usage=Reach the agent from a Microsoft Teams bot (one Azure Bot registration per channel).
 */
export interface AgentChannelTeamsConfig {
  /**
   * +uiType=Hidden
   * +value=teams
   */
  type: 'teams';
  /**
   * +label=App ID
   * +usage=Azure Bot / Teams app (client) ID. Used by the Bot Framework SDK to validate inbound
   * activities and to detect @mentions of this bot.
   * +sort=100
   */
  app_id: string;
  auth: AgentChannelTeamsAuth;
}

/**
 * Client-secret auth: the Azure AD app registration's client secret is provided directly.
 * Federated (workload identity) and token-based auth are not yet supported — planned for later.
 * +label=Client Secret
 * +usage=Provide the Teams/Azure AD client secret directly.
 */
export interface AgentChannelTeamsAuth {
  /**
   * +value=client-secret
   * +uiType=Hidden
   */
  type: 'client-secret';
  /**
   * +label=Client Secret
   * +usage=Azure AD app registration client secret, used by the Bot Framework SDK to authenticate
   * outbound Graph/Bot Connector API calls.
   * +sort=100
   * +uiType=SecretSelect
   */
  client_secret: string;
}
```

Notes on this shape, from `chat/packages/adapter-teams/src/config.ts` and `index.ts`:

- Unlike Slack/WhatsApp, there's no `signing_secret`/`app_secret` field to verify webhook signatures yourself — auth (JWT validation, tenant checks) happens entirely inside `@microsoft/teams.apps`'s `App` SDK, driven by `app_id` + `client_secret`. There's nothing else for this config to carry for request verification; the SDK owns that.
- `AgentChannelTeamsAuth` is deliberately a discriminated union of one variant today (`client-secret`) so `federated` and `token` (mentioned as "add later") slot in cleanly later without a breaking change to `AgentChannelTeamsConfig` — same pattern Slack's `AgentChannelSlackAuth` already uses for its single `bot-token` variant.
- No `tenant_id` field included here — the adapter's own config (`config.ts`) doesn't require one for `client-secret` auth (multi-tenant by default); add it only if/when scoping to a single Azure AD tenant becomes a requirement.
- Thread id is not part of this manifest and shouldn't be — per the gotchas above, `conversationId`/`serviceUrl` come from the inbound Activity payload at webhook time, not from configuration.

### Discriminated union (once both land)

```ts
export type AgentChannelConfig = AgentChannelSlackConfig | AgentChannelWhatsAppConfig | AgentChannelTeamsConfig;
```

This is generated from the servicefoundry-side manifest schema (note the `+label=`/`+uiType=`/`+sort=` doc-comment annotations driving manifest UI generation) — the interfaces above are drafts to review against that schema, not something to hand-edit directly into `src/autogen/models.ts`.

## WhatsApp Business

| Aspect                 | Behavior                                                                                                                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thread id              | `whatsapp:{phoneNumberId}:{userWaId}`                                                                                                                                              |
| DM detection           | `isDM()` always returns `true` — there's no group concept in this adapter's model                                                                                                  |
| Channel id             | `channelIdFromThreadId` returns the whole thread id (no separate channel/DM split)                                                                                                 |
| Auth                   | HMAC-SHA256 over the raw body, header `X-Hub-Signature-256`, keyed by `appSecret` (different header/algorithm than Slack's signing secret)                                         |
| Verification handshake | `GET` with `hub.verify_token` handled inside the same `handleWebhook` — maps directly to the manifest's `verify_token`                                                             |
| History                | No history API — `fetchMessages` returns `{ messages: [] }`; edit/delete both throw                                                                                                |
| State flags            | `lockScope: "channel"`, `persistThreadHistory: true` — the gateway/session store must be the sole source of truth for conversation history, since the platform can't be re-queried |
| Media                  | Two-step Graph API flow (fetch metadata → signed download URL); attachments carry `fetchMetadata: { mediaId }` for rehydration if messages are queued/debounced before processing  |

**Gotcha — no "new thread" signal.** Every message on a given `phoneNumberId:userWaId` pair maps to the _same_ thread id — there's no parent/child split like Slack's `threadTs`. "Each top-level DM starts a new conversation" can't be derived from the thread-id shape the way it can for Slack. The conversation boundary (when does a WhatsApp session end / a new one start) has to be an explicit decision in the session layer — e.g. a TTL or explicit close — not something inferred from the adapter.

**Gotcha — no re-fetchable history.** Since `fetchMessages`/edit/delete are all no-ops or throws, anything downstream that assumes it can re-fetch context from the platform (as it can with Slack) will silently get nothing. `persistThreadHistory: true` exists precisely because the session store has to hold the full history itself.

**Note on volume:** because `isDM` is always true, every message clears the current mention/DM gate in `chat.ts`'s `onMessage` — there's no filtering benefit from that gate on WhatsApp (there's no noisy channel/group traffic to filter out in the first place), so every message does incur a session-store lookup. That's expected and fine for WhatsApp's DM-only traffic shape.

## Microsoft Teams

| Aspect         | Behavior                                                                                                                                                                                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thread id      | `teams:{base64url(conversationId)}:{base64url(serviceUrl)}` — built by the adapter from raw Bot Framework Activity fields, not an opaque SDK-only token. base64url is used because both fields can contain `:`/`/`.                                                                                                                                |
| DM detection   | `isDM()` = conversation ID does **not** start with `"19:"` (Teams' convention: group/channel conversations get `19:...@thread.skype` / `...@thread.tacv2` ids; 1:1 chats get a different shape)                                                                                                                                                    |
| Auth           | Handled entirely inside Microsoft's own `@microsoft/teams.apps` `App` SDK via a `BridgeHttpAdapter` shim — the adapter's `handleWebhook` just forwards to `bridgeAdapter.dispatch()`. JWT/tenant validation is invisible to adapter code; auth failures surface as opaque 401s with less debuggability than Slack/WhatsApp's explicit HMAC checks. |
| Auth config    | `client_secret` (app password) supported today; federated/managed-identity planned later; certificate auth explicitly throws "not yet supported"                                                                                                                                                                                                   |
| Feature parity | Full parity with Slack otherwise — cards → Adaptive Cards, modals → Task Modules, native streaming, reactions, typing                                                                                                                                                                                                                              |

**Gotcha — event delivery is scope-gated at the platform level, not via app config.** Unlike Slack (where you choose event _scopes_ like `message.channels`, and once subscribed you get every message in that scope, mention or not — filtering is entirely your app's job), Teams filters by conversation type automatically:

- **Channel/team scope:** by default, Teams only delivers an activity to your bot when it's actually `@mentioned`. Plain channel chatter never reaches the webhook at all — no application-level gate needed for the default case.
- **Personal (1:1) chat scope:** like WhatsApp, no mention required — every message is delivered.
- **Opt-in exception — Resource-Specific Consent (RSC):** a manifest permission (e.g. `ChannelMessage.Read.Group`) that, once granted, delivers _all_ channel messages regardless of mention. This reintroduces Slack's exact "webhook fires for all traffic" problem, plus:
  - Requires a team owner/tenant admin to explicitly grant it per team — separate from installing the app, and a much bigger trust ask than Slack's one-time OAuth scopes.
  - Compliance/privacy surface: the bot gains passive access to all channel content, not just what's addressed to it — a real concern in enterprise security reviews.
  - Delivery is all-or-nothing per team/channel — there's no "only threads with an active session" granularity, so you'd pay the full session-lookup cost against genuine unaddressed chatter (see session-store cost section below).

**Recommendation:** don't request RSC by default. Keep Teams consistent with Slack's current v1 gate (mention or DM only, no silent thread continuation). If "reply without re-mentioning in an active thread" becomes a real requirement, solve it uniformly at the `chat.ts` gate level (see below) rather than reaching for RSC as a Teams-only point solution — RSC only expands _what Teams delivers_, it doesn't change the cost/logic problem, which is identical to Slack's once you have full channel traffic.

## Session/subscription lookup cost (matters for both, and for any Slack gate changes)

`AgentChannelThread.isSubscribed()` (`thread.ts:53-56`) checks `sessionStore.getByThread(ref)` — a session existing for `(tenantName, agentChannelId, threadId)` **is** the subscription; there's no separate subscription flag. `chat.ts`'s `onMessage` gates on `isMention || isDM` _before_ this lookup, specifically to avoid paying its cost on every message in every channel the bot is in.

The lookup is **not** a flat cheap Redis GET — `channelThreadHydration.ts` is Redis-first with a **servicefoundry (Postgres) fallback on cache miss**:

- If a session exists and was previously linked, the lookup is a cheap Redis hit.
- If no session exists for the thread, there is nothing to cache — `linkChannelThread` only backfills Redis when a session is found. So **every message in a thread that never becomes subscribed misses Redis and falls through to an SF/Postgres round trip, on every single message, indefinitely** (no negative/tombstone caching exists today).

This is the concrete reason the mention/DM gate exists and why it shouldn't be casually loosened:

- For **Slack**, the platform already delivers all channel/group/DM traffic (`message.channels`/`groups`/`im`/`mpim` are already subscribed in the app manifest) — the gate is the only thing standing between "every message" and "an SF round-trip on every message in every never-subscribed thread."
- For **Teams without RSC**, the platform does this filtering for you, so the cost concern doesn't materialize by default.
- For **Teams with RSC**, or for **Slack if the gate is loosened** to allow non-mention replies in already-subscribed threads, the same unbounded-SF-load risk applies: unaddressed chatter in threads that will never be subscribed will hit SF on every message, forever.

If plain-reply continuation (no re-mention needed in an active thread) is wanted for any platform, the safe way to do it is:

1. Never let a non-mention/non-DM message create a new session — only allow it to _continue_ an existing one (check `isSubscribed()`, don't call `subscribe()`/get-or-create on that path).
2. Add negative caching to `channelThreadHydration.ts` — a Redis tombstone (with TTL) recorded when SF confirms "no session for this thread," so repeat unaddressed messages in the same thread hit Redis and short-circuit instead of re-hitting SF every time. Without this, loosening the gate trades a bounded cost (SF calls proportional to mentions/DMs) for an unbounded one (SF calls proportional to total channel chatter).
