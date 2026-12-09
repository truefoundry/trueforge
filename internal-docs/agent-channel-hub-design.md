# Agent-Channel — multi-tenant orchestrator design

> We build our **own** multi-tenant orchestrator (the "hub") that **reuses the Chat SDK platform
> adapters fully**, rather than using the SDK's `Chat` class. This replaces the shared-`Chat`-instance
> approach, which is unsafe for many apps (see Section C of the production plan: one flat state
> keyspace + one shared bot identity per `Chat`/adapter instance).
>
> **Why this is possible:** in the SDK, platform adapters depend only on two interfaces —
> `ChatInstance` (the callback surface an adapter calls into) and `StateAdapter` (storage). They do
> **not** depend on the concrete `Chat` class. So if we implement `ChatInstance` ourselves
> (multi-tenant, tenant-scoped state) and hand adapters a tenant-scoped `StateAdapter`, we get every
> adapter's verify/parse/post/format/Block-Kit/thread-id logic for free. (Source-verified against
> `chat/packages/chat/src/chat.ts` + `packages/adapter-slack/src` + `types.ts`.)

---

## 1. Design requirements

### 1.1 Functional (current: Slack; must generalize)

- Receive inbound platform webhooks, resolve the **agent-channel** (tenant + app), verify the request, and route events to handlers that create/continue an agent turn.
- The **receiver never posts** — the consumer sends replies. But the hub's **outbound** surface (`thread.post`, edit, react, typing, Block Kit) is what the consumer uses.
- Support, over time, the **full inbound surface**: messages, `@mentions`, DMs, subscribed-thread follow-ups, reactions, slash commands, interactive actions (buttons), modals (submit/close), options-load, assistant-thread events, app-home, member-joined. v1 = mentions + DMs + subscribed messages.

### 1.2 Multi-tenancy (the core requirement)

- **One process, many tenants, many apps.** Per request we resolve `(tenant, agent-channel, platform adapter instance, bot identity, token)`.
- **Tenant-scoped state:** every state key — dedupe, lock, subscription, thread-state, message-history, and the adapter's own caches (`slack:user:`*, `slack:channel:*`, participants) — must be namespaced by tenant + channel. Today **none** of the SDK keys carry tenant → this is the #1 correctness fix.
- **Per-app bot identity + token.** No single shared `botUserId`. Mention/self detection and posting must use the _right app's_ identity/token.
- **Isolation guarantee:** concurrent requests for different tenants never share state or identity. (Per-app adapter instances + a tenant-scoped state wrapper; request-scoped context only where an adapter needs it.)
- **Per-(tenant, thread/channel) concurrency:** multiple messages in one thread serialize correctly (dedupe + lock + optional queue/debounce), tenant-isolated.

### 1.3 Future / extensibility (do not design against just Slack or just this PR)

- **Multiple platforms:** WhatsApp, Teams, Discord, Telegram, Web, … — each is an existing Chat SDK adapter. The hub is platform-agnostic (depends only on `Adapter` + `ChatInstance`). Adding a platform = register its adapter factory + a manifest `channel.type`.
- **All message/interaction types** per platform (the full `ChatInstance` process-method surface), added incrementally.
- **Auth models:** BYO-app (one app per agent-channel, own signing secret + bot token) is v1. Later, a **managed multi-workspace app** (one app, many workspaces, OAuth keyed by `team_id`) — the hub should accommodate it via per-request installation resolution without a redesign.
- **Pluggable durable state backend:** in-memory for dev, Redis/Postgres for prod (the SDK ships `state-redis`/`state-pg`), always behind the tenant-scoping wrapper.
- **Our session store is the source of truth** for "is this thread ours / which session." The hub integrates `agent_session` rather than duplicating conversation state; the SDK's subscription state can be _backed by_ our redis session mapping.

### 1.4 Non-functional

- **Reuse adapters fully** — signature/timestamp verify, payload parse, thread-id encode/decode, all outbound methods, formatting/Block Kit, history fetch — not just `parseSlackWebhookBody`.
- **No SDK fork.** Depend on the published adapter + core packages (`Adapter`/`ChatInstance`/`StateAdapter`/`Message`/`Thread` types, `ThreadImpl`, state backends).
- **Preserve adapter contracts exactly:** `processMessage` accepts a **lazy `() => Promise<Message>` factory**, runs under `waitUntil`, and (for multi-workspace) inside the adapter's request-context `AsyncLocalStorage`. Breaking this breaks per-request token/identity propagation.
- Fail-closed verification; tenant-scoped structured logging; observable (metrics/traces) per tenant/channel.

---

## 2. What we leverage / what we don't (and why)

### 2.1 Reuse **as-is**

- **All platform adapters** (`@chat-adapter/slack`, `-whatsapp`, `-teams`, …). They implement the `Adapter` interface and call back only into `ChatInstance` + `StateAdapter`. We get: `handleWebhook` (verify+parse), `parseMessage`, `encode/decode/channelIdFromThreadId`, `postMessage/editMessage/deleteMessage/addReaction/startTyping/renderFormatted`, streaming, modals, Block Kit.
- `**Message`, `ThreadImpl`, `Channel`, `Postable**` objects — reused by handing them our tenant-scoped `StateAdapter` + the adapter.
- `**StateAdapter` implementations** (`state-memory`, `state-redis`, `state-pg`) as storage engines (behind our wrapper).
- **Adapter-facing types** (`Adapter`, `ChatInstance`, `StateAdapter`, `Lock`, `QueueEntry`, `ConcurrencyConfig`, `Message`, `Thread`).

### 2.2 Reuse **with a wrapper**

- `**StateAdapter` for the adapters = a disposable cache, NOT our persistence.** We must give each adapter _a_ `StateAdapter` (it calls `getState()` for internal enrichment caches — `slack:user:`*, `slack:channel:*`, participants), but those are **performance optimizations, not correctness**: if `get` returns null the adapter just re-fetches. So we hand it a small **per-pod in-memory** state, tenant-scoped by a prefix wrapper so channels in one pod don't commingle. Nothing durable flows through it. See §2.5.
- **Bot identity/token → per-app.** Because we run **one adapter instance per agent-channel** (§2.4), each adapter already carries the right app's `botUserId`/token statically — so we do **not** need the `webhookVerifier`/`botToken`-resolver/`AsyncLocalStorage` hacks from the current code. (For a future managed multi-workspace app, we'd use the adapter's OAuth/installation path + its request-context — supported by the adapter as-is.)

### 2.3 Must **re-implement** (and why)

- **The orchestrator = our `ChatInstance` (the hub).** The SDK's `Chat` binds a _single_ `stateAdapter`, a _single_ handler registry, and a _single_ identity per instance (`chat.ts:255-265, 2563`). We re-implement a **minimal** version of the routing: `processMessage` → self-filter → optional **dedupe** → `dispatch` (DM → subscribed → mention → patterns), plus `processAction/…` as we add them. We **deliberately drop** the SDK's **lock/queue/debounce/burst** concurrency — it's an _in-process, lock-holder-drains_ model that assumes one process runs the conversation end-to-end, which conflicts with our **receiver → NATS → consumer** split. Our serialization/coalescing lives in NATS (`max_msgs_per_subject:1`, coalesced per-session signal) + the session lease (§2.5).
- `**createThread` binding** — construct `ThreadImpl` with the adapter's (disposable) state + the right adapter, so handlers can post within the correct app.
- **Handler registry** — ours. Handlers are **global and tenant-agnostic in logic** (the tenant/channel flows in via the bound adapter + a channel/context arg), so the registry stays simple; scoping lives in adapter selection + our own session state, not in the handlers.

### 2.4 Key architectural decision — **one adapter instance per agent-channel** (ephemeral in v1)

For BYO-app, each agent-channel has its own signing secret + bot token. `createSlackAdapter({ signingSecret, botToken })` binds the adapter to **one app** at construction, so an instance can only serve that app — different apps ⇒ different instances. (This is why the single-shared-instance approach failed.)

- **v1: build the adapter per request (ephemeral).** The adapter holds **no durable state** — its caches live in the external cache we pass, not on the instance — so per-request construction is fine and simplest (no registry / LRU / eviction / config-staleness).
- Each adapter is a **normal single-app adapter** built from the channel config → `handleWebhook` verifies natively with the app's signing secret; the app's `botToken` makes the SDK dispatch events; `postMessage` (consumer side) uses the right token. No dynamic-secret gymnastics.
- We hand each adapter a **per-channel `ChatInstance` view** (scopes `getState()` to the channel's disposable cache; forwards `processMessage/…` to the shared hub with the channel attached). `adapter.initialize(view)` wires the callback.
- **Caching is an optional later optimization, not a correctness need.** `initialize()` makes one Slack `auth.test()` call (guarded by `!_botUserId`) to fetch `botUserId`; per-request construction repeats it each webhook (~1 API call + latency). It's **non-fatal** and we **don't rely on `botUserId`** (Slack flags `app_mention` explicitly; self-filter via `bot_id`), so the cost is just an awaited round-trip per event. If that latency / Slack rate limits ever bite, add a per-channel adapter cache (keyed by `channelId`, invalidated on config `updatedAt`).
- The shared **hub** owns the handler registry + minimal routing; it receives the channel on every call, so `ThreadImpl`s use the right app.

This is the crux: **per-request per-app adapter instances** solve identity/token/verify + isolation; a **fresh in-memory cache per request** means there's nothing to commingle; and the small callback object keeps routing simple. Multi-tenancy without forking or the current ALS hacks — and no adapter caching required for v1.

**Isolation — verified against the SDK source (confirmed safe).** The Slack adapter holds **no module-level or static mutable state** (static fields are `readonly` constants), its `requestContext` is a **per-instance** `AsyncLocalStorage`, and its user/channel caches are written through the `StateAdapter` _we_ pass — not instance fields. So a per-request adapter is fully isolated (own creds, `botUserId`, WebClient, ALS). The one shared thing in the library is the **module-global `Chat` singleton** (`getChatSingleton`), which `ThreadImpl`/`ChannelImpl` touch **only as a lazy fallback when built without an adapter/state**. Two rules keep us clear of it:

1. **Build the adapter per request** — never share/cache an instance across channels or tenants.
2. **Always construct `ThreadImpl` with an explicit `adapter` + `stateAdapter`; never call `registerSingleton()`; never rehydrate a thread from an id alone** (`chat.thread(id)`). We never construct a `Chat`, so the global singleton stays empty and there is nothing to leak through.

For v1, the adapter's cache is a **fresh `Map` per request** (zero cross-request sharing, no prefix scheme to get wrong). A shared per-pod prefixed cache is only a later perf optimization if enrichment fetches get hot.

### 2.5 State model — deliberately minimal, two layers (start small, add later)

We do **not** treat the SDK `StateAdapter` as our persistence. There are two distinct layers:

1. **Our own durable state (Redis) — the source of truth.** Owned by `src/channels/session/`, our keys, our schema, tenant-scoped:

- `channelThread → sessionId` mapping (the "is this thread ours / which session" answer). The SDK's `isSubscribed` is _backed by this_, not by SDK subscription state.
- consumer **offset / last-delivered marker** (which of the session's turns the consumer has drained) — the SDK has no concept of this; it's the POC's `committedOffset` on our session record.
- (later, if needed) a small **dedupe marker** on the Slack `event_id`.

2. **The adapter's `StateAdapter` — disposable cache only (a fresh in-memory `Map` per request for v1).** Just the adapters' enrichment caches; losing it only costs a re-fetch. Not shared, not durable, not our source of truth. (Shared per-pod prefixed cache is a later perf optimization only — see §2.4.)

**Why not the SDK's cross-pod state features.** With multiple gateway pods (multiple webhook receivers), the SDK's `StateAdapter` features behave differently:

- `get/set/setIfNotExists/delete` — cross-pod only with a shared atomic backend (Redis `SET NX`); `state-memory` is per-pod.
- **Locks** — distributed only with a Redis/PG backend; heavy.
- `**enqueue`/`debounce`/`burst**` — the lock-holder **drains in-process**; works across pods only with a shared Redis queue _and_ the assumption that one process runs the conversation to completion — which our receiver/consumer split breaks. **We don't use these.** Serialization = NATS work-queue + session lease.

**Minimal-first rollout:**

- **v1:** our Redis session mapping + an in-memory disposable adapter cache. **No** SDK dedupe/lock/queue. Idempotency comes from get-or-create session + NATS coalescing.
- **+1 (only if retries cause double-turns):** a single Redis `SET NX` on Slack `event_id` (short TTL, cross-pod) — ours, not the SDK's.
- **later (only on real need):** history, richer interactivity, streaming — and even then, "subscribed/known thread" stays backed by our session mapping.

---

## 3. Rough pseudo-code (overview, not final)

A platform→factory map, one small callback interface, and five short functions. Read top to bottom.

```ts
// One factory per platform. Adding a platform = add one line here (+ the manifest channel.type).
const buildAdapterFor = {
  slack: makeSlackAdapter,
  // whatsapp: makeWhatsAppAdapter,
  // teams:    makeTeamsAdapter,
};

// 1) ONE webhook entry for every platform + every channel.
//    POST /:tenantName/v1/agent-channels/:channelId/webhook   (each channel = its own path)
async function channelWebhook(c) {
  const channel = await getChannel(c.param('tenantName'), c.param('channelId')); // our store
  if (!channel) return c.body(null, 200); // unknown channel → ack, ignore

  const makeAdapter = buildAdapterFor[channel.config.type]; // platform derived from the channel
  if (!makeAdapter) return c.body(null, 404); // platform not supported (yet)

  const adapter = await makeAdapter(channel); // fresh per request (see §2.4)
  return adapter.handleWebhook(c.req.raw, { waitUntil }); // adapter verifies signature, parses, calls onMessage()
}

// 2) A per-platform factory: build that platform's SDK adapter with this app's creds + our callbacks.
async function makeSlackAdapter(channel) {
  const cache = makeMemoryCache(); // fresh empty cache, this request only
  const adapter = createSlackAdapter({
    // per-app creds → native verify + posting
    signingSecret: channel.config.signing_secret,
    botToken: channel.config.auth.bot_token,
  });
  await adapter.initialize(makeCallbacks(channel, cache)); // hand the adapter the functions it calls back into
  return adapter;
}
// makeWhatsAppAdapter(channel) { …createWhatsAppAdapter(…); await adapter.initialize(makeCallbacks(…)); }

// 3) The callback surface the adapter needs — the subset of the SDK's ChatInstance we implement.
//    (An interface, so the contract is explicit; the rest of ChatInstance is no-op for now.)
interface ChannelCallbacks {
  getState(): Cache; // the throwaway per-pod cache
  getLogger(): Logger;
  getUserName(): string; // bot name (for @mention detection)
  processMessage(adapter, threadId, getMessage): Promise<void>;
  // processAction / processReaction / processSlashCommand / … : optional, no-op for now
}

function makeCallbacks(channel, cache): ChannelCallbacks {
  return {
    getState: () => cache,
    getLogger: () => log,
    getUserName: () => channel.config.bot_name,
    processMessage: (adapter, threadId, getMessage) => onMessage(channel, cache, adapter, threadId, getMessage),
  };
}

// 4) What we do with an inbound message. This is the only real logic.
async function onMessage(channel, cache, adapter, threadId, getMessage) {
  const message = await getMessage(); // adapter parses lazily (it may look up the user)
  if (message.author.isMe) return; // ignore the bot's own messages

  // Act on: an @mention, a DM, or a follow-up in a thread we already have a session for.
  const known = await hasSession(channel, threadId); // OUR redis: threadId → sessionId
  if (!message.isMention && !message.isDM && !known) return;

  const thread = makeThread(adapter, threadId, cache); // reuse the SDK Thread so we can post later
  await startOrContinueTurn(channel, thread, message); // G-PR 2 (below)
}

// 5) G-PR 2: turn the message into agent work. Receiver never posts — the consumer does.
async function startOrContinueTurn(channel, thread, message) {
  const sessionId = await getOrCreateSession(channel, thread.id); // our redis mapping
  await createTurn(sessionId, message.text); // agent session/turn API
  await publishToNats(channel.id, sessionId, thread.id); // coalesced per-session signal
}

// makeMemoryCache(): a tiny wrapper over a fresh Map (get/set/…). One per request, nothing durable.
// makeThread(adapter, threadId, cache): `new ThreadImpl({ id: threadId, adapter, stateAdapter: cache })`
//   — reused from the SDK so handlers can `thread.post(...)`.
```

**Notes on the pseudo-code**

- **"Known thread" = our Redis.** `hasSession(channel, threadId)` (our thread→session mapping) decides whether a non-mention message is a follow-up we should act on. We do **not** use the SDK's subscription state.
- **No concurrency logic in the webhook code.** No SDK lock/queue/debounce (see §2.5). `onMessage` just routes; the handler creates the turn and publishes the coalesced per-session signal; the consumer serializes/drains.
- **`waitUntil`:** pass the gateway's background-task hook so handler work runs after the 200 ack, exactly as the adapter expects.
- **Consumer posting (G-PR 3):** the consumer builds a fresh adapter for the channel and calls `thread.post(...)` (or `adapter.postMessage(...)`) with the app's token, and reads/advances its **offset** from our session state.

### 3.1 Where routing happens (current gateway layout)

Two levels of "routing", in two places:

- **HTTP → which channel** (the path): one route, `POST /:tenantName/v1/agent-channels/:channelId/webhook`, registered in **`src/routers/channels.ts`** (defined in **`src/routes/agentChannelRoutes.ts`**). Every platform + every channel comes in on this one route; the `:channelId` picks the channel. (Today the route is Slack-specific with `app_id` routing — generalizing it to `:channelId` is open question #1.)
- **channel → which adapter** (the platform): the `buildAdapterFor[channel.config.type]` map. The channel record tells us the platform (`slack`/`whatsapp`/…), so we don't need it in the URL.

Suggested files (extends today's `src/channels/` layout):

```
src/routers/channels.ts              # mounts the one webhook route (exists)
src/routes/agentChannelRoutes.ts     # the createRoute def (exists) — generalize path to :channelId
src/channels/
  webhookHandler.ts                  # channelWebhook()  ← the entry (rename from slack-specific)
  adapters/
    index.ts                         # buildAdapterFor map  ← platform → factory dispatch lives HERE
    slack.ts                         # makeSlackAdapter()
    whatsapp.ts                      # makeWhatsAppAdapter()  (later)
  dispatch.ts                        # makeCallbacks(), onMessage(), startOrContinueTurn()  (platform-agnostic)
  cache.ts                           # makeMemoryCache(), makeThread()
  agent-channels/AgentChannelStore   # getChannel(tenant, channelId)  (exists)
  session/                           # our Redis: hasSession/getOrCreateSession + offset (exists in plan)
```

So the platform dispatch (route-to-right-adapter) is a **one-line map lookup in `src/channels/adapters/index.ts`**, and the HTTP dispatch is Hono's `:channelId` route in `src/routers/channels.ts` — no giant switch, no per-platform routers.

---

## 4. Open questions to settle in review

1. **Webhook routing key:** channel id in the URL path (recommended earlier) vs. resolve by signed `app_id` from the body. Path-id is simpler and fixes interactive payloads (which lack `apiAppId`).
2. **Managed multi-workspace future:** confirm the per-app-adapter model can later coexist with a single multi-workspace adapter (OAuth) without reworking our code.

**Resolved (see §2.5):** state model is two layers — our Redis session store (durable source of truth: thread→session, consumer offset) + a disposable per-pod adapter cache; we do **not** use the SDK's `StateAdapter` lock/queue/debounce/subscription; concurrency = NATS + session lease; subscription/"known thread" = our session mapping.

---

## 5. How to implement (read before writing code)

- **§3 is illustrative pseudo-code, not literal.** Do not copy it. It omits real types, error handling, and exact SDK method names. **§1 (requirements) and §2 (what to reuse vs. re-implement) are the source of truth** — write the real code against the actual SDK types (`Adapter`, `ChatInstance`, `Message`, `ThreadImpl`, `createSlackAdapter`) and let §3 guide only the _shape_.
- **Keep it minimal and un-verbose.** Small files, few abstractions (follow the §3.1 layout), no classes/registries beyond what's needed, no premature config/flags. Match existing gateway style (child logger, `OpenAPIHono` route). Reuse existing files: `agent-channels/AgentChannelStore`, `routes/agentChannelRoutes.ts`, `routers/channels.ts`.
- **Reuse the adapter fully (§2.1):** `createSlackAdapter` does verify + parse + dispatch — do **not** hand-roll signature/parse. Adapter is **ephemeral per request** (§2.4). Give it a **disposable in-memory cache** (§2.5); nothing durable in this PR.
- **Retire the old approach:** the shared single `Chat` bot (`src/channels/slack/bot.ts`, `webhookVerifier`/`botToken` resolver, the `AsyncLocalStorage`) is replaced by this design (see plan §C). Remove it.

**Scope = Gateway PR 1 only** (plan "G-PR 1 — receive, resolve, verify, ack"):

- **In:** the one webhook route → resolve the channel → build the per-app adapter → adapter **verifies + parses** → `onMessage` **logs + acks (200)**. Unknown channel → 200; bad signature → 401 (the adapter returns it); `url_verification` handled by the adapter.
- **Out (defer):** `startOrContinueTurn` — i.e. session get-or-create, `createTurn`, NATS publish (that's **G-PR 2**); `hasSession`/offset; adapter caching; interactivity (`processAction`/… stay no-ops). Slack-only, but structure `buildAdapterFor` so a new platform is a one-liner.

So this PR delivers §3 pieces **1–4 with `onMessage` stopping at log+ack**; piece 5 (`startOrContinueTurn`) is a stub/TODO for G-PR 2.
