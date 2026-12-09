# Agent Channels — Production Plan

> Productionise the channel-manager POC by folding its **two components — webhook receiver and
> consumer — into the gateway** (`tfy-llm-gateway`), using the **control-plane NATS** the gateway
> already connects to. Each section below is a **separate PR**: independently reviewable, mergeable,
> Nothing is user-visible until a real `agent_channel` integration + Slack app are configured (data is
> the gate — no **product** feature flag). Separately, `ENABLE_AGENT_CHANNELS_WORKER` is an **ops
> kill-switch** (same category as `ENABLE_AUTH_CACHE_IN_MEMORY_STORE`) controlling whether the
> session-drain worker process runs at all — for rollout control / incident response, not for gating
> user-visible behavior. These are not in tension: even with the worker running, nothing is visible
> without a configured integration; even with an integration configured, ops can kill the worker.

# v1.1 — Next

v1 is functionally complete (identity is **WIP**). Remaining backlog, in no particular order:

- **[DONE] Latency / slowness investigation.** First: confirm the consumer uses continuous `consume()` (not a long-poll `fetch({expires})` loop) so publish→pickup isn't waiting out an expiry. Confirm `awaitTurn` resolves **locally** (no cross-zone `proxyToZonePeeringDestination` hop under gateway stickiness). Check the two serial receiver round trips (`getOrCreateSession` → `createTurn`). Most reply time is the agent itself — the observability item below is what actually localizes it.
- **Observability.** Metrics + OTel spans across receive→create→publish→consume→await→deliver; session/trace id on the first reply. Also the tool to answer "why slow." `max_deliver` **exhaustion →** `term()` **+ DLQ + alert.** The known silent-loss issue: a stuck message's reply just vanishes.
- **[DONE] Error surfacing to the channel.** A failed/stuck turn is currently silent (reads as a hang) — surface failures back to the thread.
- **Historical context propagation** — when @mentioned mid-thread, prior thread messages the bot never turned into turns are lost.
  - **Approach: push curated context as the default; agent tools for depth (hybrid).** This mirrors how Linear does it (platform pushes a curated `promptContext`) rather than Claude's Slack bot (agent pulls everything via tools). Push is _batteries-included_ — every customer agent gets context without being wired for tools; tools add precision/reach (search, other channels, attachments) for agents that want it. Both Linear and Claude effectively converge on this hybrid.
  - **Mechanism (push side):** on each mention, `adapter.fetchMessages(thread.id, { direction: 'backward' })` walking back (paginating) to the **last** `author.isMe` **message** (the bot's last reply) → the newer messages, minus the current one, are the unseen gap → `toAiMessages(gap)` → prepend as leading `TurnInputItem[]`, current mention as the `user.message`. Stateless (thread is the boundary — no watermark); self-correcting (once injected, the gap moves behind the next bot reply). First mention → whole (capped) thread; later mentions → just the delta.
  - **Curate + label** (Linear-style), don't flat-dump: distinguish the current thread from related context and from guidance/system rules so the agent knows the ask vs background.
  - **Edges:** non-turn bot posts (error/typing) falsely mark the boundary → tag them so the scan skips; a cancelled turn with no reply may re-inject one message; hard **cap** on the backward walk (max pages/messages) so a long bot-quiet thread can't blow the context window. Scopes: `*:history` + `users:read`.
  - This drops the earlier session-metadata watermark idea; it's all post-ack (no 3s pressure — confirmed in code).
- **[DONE] Graceful shutdown / in-flight drain.** Deploys currently drop in-flight turns.
- **Onboarding / rollout UX** (per-tenant enablement, provisioning).
- **Verify turn execution model + re-attach** (open Q1/Q3): in-process-pinned vs durable server-side (what a gateway crash loses; whether cross-gateway cancel reaches the old turn); `subscribeToTurn` resume after restart.
- `ack_wait` **/ retention sizing** for long turns (open Q6).

### G-PR 8 (DONE) — Reply delivery layer (status ack + clean message + overflow-to-file)

See **`reply-delivery-design.md`** for the cross-channel design. This replaces the earlier
placeholder→edit + char-trim (both Slack-shaped hacks: the edit left a permanent "(edited)" marker;
the trim cut through markdown). No token streaming.

**What was built:**

- **`src/channels/delivery/`** — a per-platform `ChannelDelivery` abstraction so the consumer builds
  the reply once and never encodes platform specifics:
  - `ChannelDelivery` interface: `acknowledge(threadId)` (a "working" affordance that must NOT be an
    edited placeholder) + `deliver(threadId, reply)` (clean final message, overflow without trimming).
  - `slackDelivery`: **acknowledge = assistant status** (`startTyping` → `assistant.threads.setStatus`,
    "Thinking…"; the adapter swallows errors so it's a safe no-op where unsupported). **deliver** =
    one `postMessage` if `≤ ~39k`; otherwise attach the **full reply as a Markdown snippet**
    (`files:[…]`) with a short preamble — no edit, no trim.
  - `resolveChannelDelivery(channel, adapter)` registry (mirrors `adapterFor`); `isPermanentDeliveryError`.
- **`consumer/messageHandler.ts`**: `acknowledge` (refreshed every ~90s so the status doesn't time
  out) → `awaitTurn` → `deliver`. **Error classification:** permanent Slack `PlatformError`s
  (`msg_too_long`, `invalid_*`, `channel_not_found`, `not_in_channel`, `is_archived`, …) → `term()`
  (no poison loop); transient (429 / `internal_error` / `service_unavailable` / 5xx / network) →
  `nak()`. `working()` heartbeat unchanged.

**Fixes the two reported problems:** no "(edited)" marker (status ack, not an edited placeholder); no
trimming (overflow → snippet). And stops the `msg_too_long` poison loop (chunk-trim removed; permanent
errors now `term`).

**Known gap — idempotency (`messageHandler` TODO).** Still not idempotent — a redelivery re-posts.
Needs a durable per-`turnId` "delivered" marker; its own PR (channels module has only a **read-only**
NATS-KV cache today). Regional under gateway stickiness.

**v2 enhancements:** real token streaming via `thread.post` (Slack native `chat.startStream`; carry
`recipientUserId`/`recipientTeamId`); structured `task_update`/`plan_update` chunks; per-platform
formatting + semantic split on file-less platforms (WhatsApp); additional channels implementing
`ChannelDelivery`.

## v2

- **HITL approvals** (`onAction` → agent approval resume).
- **Idempotent turn creation on** `slackEventId` — closes the cross-gateway Slack-retry duplicate/orphan-turn gap; needs SDK support (get-or-create / `prepareTurn`).
- **Multi-workspace OAuth** (one app per integration stands for now).

## Decisions (locked)

- **Both components live in the gateway** as a new `src/channels/` module (receiver + consumer).
- **Agent access is via the API/SDK**, using the **new agent _session/turn_ APIs** (`create session`,
  `create turn`, `subscribe to turn`) — **not** the older response handlers, and **not** by importing
  gateway handler functions directly. In the same deployment this is a loopback/internal API call.
- **Session ↔ thread mapping lives in Postgres** (the `agent_session` table), via two fields —
  `channelThreadId` and `agentChannelId` — to support **multi-region lookup** (`GetSessionByChannelThreadId`).
  No general channel metadata beyond these two fields.
- **Integration store is DB-backed** tenant-global and replicated across regions. The gateway reads it via a NATS-KV replica.
- **Consumer runs in the same deployment** (a loop in the gateway process).
- **NATS**: we're allowed to add a stream + durable consumers on the control-plane NATS. **Gateway-sticky
  work-queue** — the gateway that received the webhook processes the turn. Partition by the **receiving
  gateway's identity** (not session id): the receiving gateway publishes to a subject carrying its own
  `<gatewayId>`, and each gateway runs a durable consumer filtered to `...<gatewayId>.>`. Disjoint
  per-gateway subject ranges keep it work-queue-compatible (one consumer per subject) and make `awaitTurn`
  **always local** (the turn was created — and runs — on that gateway), so no proxy-to-owning-zone hop.
  **Why gateway id, not session id:** which gateway receives a given event is decided by Slack's LB at
  webhook time, not by the session, so a session's messages land on different gateways — only the
  receiving-gateway id reproduces "process where received." `gatewayId` **= the gateway's URL**
  (stable per gateway; a restarted gateway rebinds the same durable and reclaims its backlog).
- **Invariant — the queue message is never the sole record of an inbound message.** The durable record
  of work lives **server-side** (the turn, in Option A). The queue message carries a **pointer to that
  turn** `{ integrationId, sessionId, threadRef, turnId }` — a `turnId`, no inbound text. Losing the
  message loses at most a delivery, never the work.
- **Receiver creates the turn before** publishing; the message **carries that** `turnId`, and **each
  consumer invocation delivers exactly one turn** (await `turnId` → post → ack). No coalescing, no drain.
- **Stream** = `agent-channel-sessions` (SF-PR 3), work-queue, subject
  `agent-channel-sessions.<gatewayId>.<sessionId>` — `<gatewayId>` = consumer filtering (stickiness),
  `<sessionId>` = trailing token for visibility. **v1 targets SaaS only; the tenant-scoped segment is
  dropped for now** (see below) — add it back when non-SaaS support lands.
  `max_msgs_per_subject: -1` (unlimited — one message per turn;
  we do **not** coalesce). _Rationale for dropping coalescing:_ per-session coalescing via
  `max_msgs_per_subject: 1` **drops events in race scenarios**, and enforcing per-session ordering via
  one-consumer-per-hashed-subject (20+ consumers) **doesn't scale** — so we persist the `turnId` on the
  message and keep each unit of work to a single turn. Publish dedupe still via `msgID`.
- **No lease / no per-session serialization.** Creating a turn **cancels the session's in-flight turn**
  (turns can't be appended to), so at most one turn per session is meaningfully producing output. Rapid
  messages yield either **both replies** (if the earlier turn already finished) or **just the latest**
  (if it was cancelled mid-flight) — accepted for v1. This is why no lease is needed.
- **No dedupe in v1.** We create the turn first (Option A) and accept at-least-once delivery: a
  consumer crash after posting but before ack re-posts on redelivery, and a cross-gateway Slack retry
  can create a duplicate/orphan turn. Both are accepted for v1 (consistent with "pick up and re-process
  on failure"). Revisit once turn creation is idempotent on `slackEventId`.
- **One Slack app per integration**; webhook URL is a **single shared** `:tenant/agent-channels/slack/webhook`
  (no id in the path — the path is untrusted). Inbound events are routed by the **signed** `app_id`:
  verify the HMAC with that integration's `signing_secret`, then resolve `(tenant, channelType, app_id)` →
  agent-channel.
- **Concurrency:** handled by turn-creation cancelling the prior in-flight turn (no lease). **Ack fits Slack's 3s.**
- **Deferred:** graceful-shutdown/drain, HITL, onboarding/rollout UX. _(Streaming promoted to G-PR 8.)_

## Why this is (still) simpler than a standalone service

| POC (standalone)                                  | Gateway (production)                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Agent SDK over loopback to a remote gateway       | Agent via the **new session/turn APIs** (SDK/HTTP), loopback/internal — same deployment                                               |
| Our own thread→session map (Redis) + create-lease | **Session Postgres (in servicefoundry) holds the mapping** via `GetSessionByChannelThreadId` (atomic get-or-create) — no create-lease |
| Local NATS (docker)                               | **Control-plane NATS** via `NatsService` (JetStream), already initialized at startup                                                  |
| Local Redis + memory Chat state                   | No lease, no dedupe in v1; Chat SDK state dropped (see §C) — mapping lives in agent Postgres                                          |
| Separate deploy                                   | Rides the gateway deploy; consumer is a loop in the same process                                                                      |

## Module layout (follows gateway conventions: top-level `src/<feature>/`)

```
src/channels/
  config.ts             # channel config (servicefoundry base URL, service-account creds, etc.)
  integrations/         # JSON integration store (reused from POC) + one-app-per-integration
  slack/                # Chat SDK factory (per-integration bot, Redis state adapter)
  agent/                # client to the NEW agent session/turn APIs (create/createTurn/subscribeTurn)
  # (no session/ module in v1 — mapping lives in agent Postgres; no lease, no dedupe)
  nats/                 # work-queue publish/consume over NatsService.getJetStreamClient()
  webhook/              # ── Component 1: receiver ──
  worker/               # ── Component 2: consumer ──
src/routers/channels.ts # mounts the Slack webhook route (wired in routeMounting.ts)
```

The work splits across **two repos**: control-plane changes in **servicefoundry** (integration store,
session API) and the runtime in **the gateway** (channels module). Each part below is a separate PR.

---

# A. Gateway PRs

## G-PR 1 (DONE) — Webhook path: receive, resolve integration, verify, ack

**Goal:** a real Slack event is received on the shared URL, routed to the right integration by the
signed `app_id`, signature-verified, and acked — **no session, no turn, no NATS**. Thin, fully
reviewable, and it exercises the integration read-model with its caller (the webhook).
**Builds on:** SF-PR 1 (merged).
**Scope**

- `src/channels/integrations/`: `IntegrationStore` reading `agent_channel` via the `/agent-channels` **CRUD API**, `getByExternalId('slack', appId)`, cached by `updatedAt`. (JSON impl behind the same interface for local dev; NATS-KV replica later.)
- `src/channels/slack/`: Chat SDK per-integration bot factory (Redis state adapter), signing secret resolved from the manifest's `tfy-secret://` ref — used here for **verify + parse** only.
- `src/channels/webhook/` + `src/routers/channels.ts`: **single shared** `POST /channels/slack/events` (mounted in `routeMounting.ts`). Resolve integration by the **signed** `app_id` → `getByExternalId` → **verify HMAC** with that integration's `signing_secret` → parse; handlers are **no-ops that log** the resolved `(integration, agent, thread, event)` → 200 ack (Slack URL-verification handshake handled).
  **Out of scope:** session get-or-create, turn creation, NATS.
  **Acceptance:** event from a real Slack app whose `agent_channel` exists → signature verified, integration+agent resolved, 200 ack; **unknown** `app_id` **→ no-op**; **bad signature → rejected**.

## G-PR 3 (DONE)— Consumer worker: queue → **mock** Slack reply — **core change**

**Goal:** stand up the durable consumer + delivery mechanics end-to-end with a **hardcoded/mock** reply. G-PR 2's message has no real turn behind it yet (that lands in G-PR 4), so there is nothing to await here — this PR proves out the queue→Slack leg (consumer lifecycle, posting) in isolation before G-PR 5 wires in the real agent.
**Builds on:** G-PR 2.
**Scope**

- `src/channels/nats/` (consume side): **one durable pull consumer per gateway**, named + filtered by the gateway's **stable identity** — durable `agent-channel-sessions-<gatewayId>`, `filter_subject: 'agent-channel-sessions.<gatewayId>.>'` — so each gateway consumes only the turns it received (gateway stickiness). **v1/SaaS only** — the non-SaaS tenant-scoped variant (`'agent-channel-sessions.<gatewayId>.<tenantId>.>'` with `getTenantScopedCredentialForLLMGateway`) is dropped for now; add it back when non-SaaS support lands. Started inside `initializeNatsServices()` itself (`routers/inference.ts`), right after the auth-cache block, gated by the `ENABLE_AGENT_CHANNELS_WORKER` ops kill-switch (default `true`) — fire-and-forget like the auth-cache path is not (a failure here logs and continues; it must not throw out of `initializeNatsServices` and crash gateway startup, since channels is an optional module). `ack_policy: Explicit`, `ack_wait: 10m` (sized up front for G-PR 5's turn-awaiting; extended via in-progress heartbeats since process time is dynamic), `max_deliver: 5`. **No worker pools in v1** — `max_ack_pending: 1` and `max_messages: 1` per pull, so one gateway pod processes exactly one message at a time. `ack` on success; `nak` + backoff on failure. Disjoint per-gateway subject ranges keep work-queue retention valid (one consumer per subject) and guarantee **exactly one processor per turn**.
  **Known issue, not fixed in v1 —** `max_deliver` **exhaustion:** JetStream does not remove a message when its redeliveries are exhausted; it just stops attempting further delivery, and the message sits stored + unacked until `max_age`. With `max_msgs_per_subject: -1` this no longer blocks the session's subject (other turns for that session still flow), but that turn's reply is silently lost until someone notices. **v1 does nothing about this** — no `term()`, no DLQ. Tracked for G-PR 7.
- **No session lease** (not needed — per-session concurrency is handled by turn-creation cancelling the prior in-flight turn; see Decisions) and **no delivery-dedupe store yet** (there's no turn to key it on until G-PR 4/5). A redelivered message at this stage may double-post the mock reply — accepted for this throwaway phase.
- `src/channels/integrations/`: `StaticAgentChannelStore` — a static/env-configured single-integration lookup (bot token, channel) so the worker has something to post with (already present on this branch from G-PR 1). Upgraded to the real NATS-KV-backed store in G-PR 6.
- `src/channels/slack/`: post a **fixed/mock** reply string via the Slack `postSlackMessage` functional primitive (no `Chat` bot instance — per §C).
- On receiving a message: post the mock reply to `threadRef` → ack. One message = one unit of work; no lease, no turn lookup, no `awaitTurn`, no drain (the model never drains — each message is a single turn).

**Gateway stickiness (replaces the earlier "any instance consumes" note):** the receiving gateway publishes to its own `<gatewayId>` subject and consumes only that range, so the turn is always awaited on the gateway that created it — `awaitTurn` is **local**, no `proxyToZonePeeringDestination` hop needed. (We still call through the real session/turn HTTP route rather than importing handler internals, so the proxy path stays intact for the rare case a turn is owned elsewhere.) **Requires a stable** `<gatewayId>` so a restarted gateway rebinds the same durable and reclaims its unacked backlog — see open questions.

**Out of scope:** everything turn-related — `createTurn`, `awaitTurn`. That's G-PR 4/5, once the message points at a real turn. (No dedupe or drain in any phase — see Decisions.)
**Acceptance:** a mock signal on NATS results in a mock reply posted to the right Slack thread, durably (kill/restart mid-consume still eventually delivers). Redelivery of the same signal is tolerated but may double-post — known/accepted at this stage.
**TODOs (deferred, not this PR):**

- (No lease planned.) Per-session concurrency is handled by turn-creation cancelling the prior in-flight turn, so there is no need to serialize a session's turns in the consumer.
- Handle `max_deliver` exhaustion (known issue above) — at minimum, our own `term()` + alert once redeliveries are exhausted; ideally a real DLQ. Tracked for G-PR 7 (hardening), not required to unblock G-PR 3/5.

## G-PR 4 (DONE)— Create the turn + enqueue the turn message

**Goal:** the resolved event creates a turn (Option A) and enqueues a **per-turn message carrying the** `turnId` on NATS.
**Builds on:** G-PR 1 + SF-PR 2 + SF-PR 3 (stream provisioned).
**Scope**

- `src/channels/agent/` (send side): thin client over the session/turn APIs as a **service-account subject with** `READ_AGENT` — `getOrCreateSession({ agentName, channelIntegrationId, channelThreadId })` (gateway-generated `id`; handles **409**) and `createTurn(sessionId, input) → turnId` (read to `turn.created`). The turn is the **durable record**; the queue message is a pointer to it (see invariant).
- `src/channels/nats/` (publish side): `publishTurnMessage({ integrationId, sessionId, threadRef, turnId })` to subject `agent-channel-sessions.<gatewayId>.<sessionId>` using **this gateway's own** `<gatewayId>` (so its own consumer picks it up — gateway stickiness), with `msgID = integrationId:slackEventId`, over the **SF-PR 3-provisioned** stream (gateway does not create the stream). With `max_msgs_per_subject: -1` there is no coalescing — every turn gets its own message. **v1/SaaS only — no** `<tenantId>` **segment** (dropped for now; see G-PR 3 and non-SaaS TODO).
- **Cross-gateway follow-up is supported by design:** a follow-up in the same thread may be LB'd to a different gateway; it get-or-creates the **same** session (server-side), creates a new turn (which cancels the prior in-flight turn session-side), and publishes under **its own** `<gatewayId>` — so it's processed locally there. Nothing pins a session to one gateway; only individual turns are gateway-sticky.
- Wire into the handler: `onNewMention` (+subscribe), `onSubscribedMessage`, `onDirectMessage` → `getOrCreateSession` → `createTurn` → `publishTurnMessage(...)` → ack.
- **Publish-error handling:** **Stream-level full** (`max_bytes`) = real overload → backpressure decision (5xx/shed + alert). Any other error → surface/nak per policy. (No per-subject-full case — coalescing was dropped; see the stream rationale in Decisions.)
- **Duplicate handling — none in v1 (accepted); two sources to be aware of:**
  - _Same NATS message redelivered_ (consumer crash pre-ack): under stickiness it stays on the same gateway's durable (G1 can't receive a `…G2…` message). With no dedupe, the consumer re-awaits the same `turnId` and **re-posts** — accepted.
  - _Same Slack event delivered twice_ (Slack retry on a slow ack) — the retry can be LB'd to a **different** gateway, which creates a **second, distinct turn** (T3 ≠ T2) that also **spuriously cancels** the first (create-before-publish, Option A). JetStream's `msgID = integrationId:slackEventId` dedupe is per-_stream_ (spans the two gateway subjects) and drops the duplicate _message_, but it doesn't un-create the orphan turn and is bounded by `duplicate_window` (5 min) vs Slack's ~0/1/5-min retries. **Accepted as a known gap in v1;** proper fix is **idempotent turn creation on** `slackEventId` (Q4b) so a retry returns the same turn.
    **Acceptance:** @mention/DM → session get-or-created, turn created, a message carrying `turnId` on NATS, 200 within 3s.
    **Note:** after this PR the message on NATS points at a real turn — but the consumer from G-PR 3 still only posts its mock reply and ignores the turn until G-PR 5 lands.

## G-PR 5 (DONE)— Consumer worker: await the real turn, replace the mock reply

**Goal:** upgrade the G-PR 3 consumer to actually await the agent's turn and post its real output, durably. This is where the "queue → Slack reply" behavior described in the module layout actually becomes real.
**Builds on:** G-PR 3 (consumer skeleton, Slack posting) + G-PR 4 (message now carries a real turn).
**Scope**

- `src/channels/agent/` (await side): `awaitTurn(sessionId, turnId) → reply` — a **loopback call to the gateway's own session/turn HTTP API** (`POST .../turns/{turnId}/subscribe`), not a direct handler import (turn execution may be owned by a different node/executor, so going through the real route keeps proxying/ownership logic intact). Handles SSE resume (`after_sequence_number`), a 504 (subscribe timed out) by resubscribing with the same cursor, a 412 (stream expired) by falling back to `GET .../turns/{turnId}` and checking for a terminal state, and a `working()` heartbeat while running. A **cancelled/terminal** turn (superseded by a newer message) returns whatever partial output exists (or nothing) — it is **not** an error and must not churn `max_deliver`.
- **No dedupe in v1** (see Decisions) — no delivery-dedupe store. At-least-once: a crash after post but before ack re-posts on redelivery; accepted.
- **Single turn per message** (the message carries `turnId`): `awaitTurn(sessionId, turnId)` → post via the Slack functional primitives → ack; `nak` + `max_deliver` → stuck (G-PR 3 known issue / G-PR 7). No lease, no dedupe, no listing, no drain loop — one message is exactly one turn (a superseding message cancels this turn upstream, so there's nothing to serialize here).
- Replace G-PR 3's mock-reply call with the real one. `StaticAgentChannelStore` stays in place until G-PR 6.  
  **Acceptance:** end-to-end **real** reply in Slack; a burst of messages each get their own reply (each message is its own turn); kill/restart mid-turn → resubscribes to the same `turnId` and still delivers (may re-post — no dedupe in v1); a superseded/cancelled turn posts partial/nothing and acks cleanly (no `max_deliver` churn).

## G-PR 6 (DONE)— Move from StaticAgentChannelStore to NATS-KV reads for tokens

**Goal:** replace the `StaticAgentChannelStore` (used since G-PR 3) with the real, region-replicated integration read-model.  
**Builds on:** SF-PR 4 (NATS-KV sync).  
**Scope:** the worker's integration/bot-token lookup switches from the static store to the `agent_channel` NATS-KV bucket, keyed by id (per SF-PR 4's "by id, for the worker" key). Covers the webhook side too if G-PR 1 hasn't already made this switch.  
**Acceptance:** creating/rotating/deleting an `agent_channel` integration is reflected in what the worker posts with, without a gateway restart.

---

# B. Service Foundry (control-plane) PRs

## SF-PR 1 (DONE) — `agent-channel` manifest, table & CRUD

**Goal:** the productionised integration store + CRUD API (eventual replacement for the interim JSON store).
Standalone top-level resource (the graduated/standalone-MCP model), **not** nested under a
provider-account. Templates: `src/mcpserver` (`MCPServerModel`), `AgentController` (`/agents`),
`SlackBotIntegration`/`SlackBotAuth`, the session channel-fields migration.

**PR 1 — manifest/schema.** Author the `agent-channel` types in the cue source and regenerate `autogen/models.ts` (the `AgentChannelManifest` union + `SlackChannelConfig`/`SlackChannelAuth`). This is purely additive type definitions — it compiles, changes no behavior, and the regen produces a big mechanical diff that's much easier to review in isolation than mixed in with logic.

**PR 2 — CRUD.** Entity, `AgentChannelModel` + migration, `/agent-channels` controller/service/DTOs, the `AgentAction` guards, and secret-ref resolution. It **imports the generated type from PR 1**, so it depends on PR 1 and merges after it — they're sequential, not parallel.

### Manifest

Single top-level `type: agent-channel`; the channel is a **discriminated union on** `channel.type`
(new channel = new union member, no new manifest type). Secret fields are `tfy-secret://` references
(cue `+uiType=SecretSelect`), never raw.

```yaml
type: agent-channel
name: abc-slack # unique per tenant (enforced via fqn); 3–36 lowercase alnum + hyphens
agent:
  name: abc # agent name — NOT unique (one agent → many channels)
channel:
  type: slack
  app_id: A0XXXXXXX # Slack api_app_id — external id used to route inbound events
  signing_secret: tfy-secret://tenant/channels/abc-slack-signing # app-level; verify inbound signatures
  auth:
    type: bot-token # bot-token now; oauth later
    bot_token: tfy-secret://tenant/channels/abc-slack-bot # post replies (xoxb-…)
```

TS shape (authored in the cue schema → regenerated into `autogen/models.ts`):

```ts
export interface AgentChannelManifest {
  type: 'agent-channel';
  name: string; // unique per tenant via fqn
  agent: AgentChannelAgent; // agent.name NOT unique
  channel: AgentChannelConfig; // union on channel.type
}
export interface AgentChannelAgent {
  name: string;
} // version resolved at turn time in v1
export type AgentChannelConfig = AgentChannelSlackConfig; // | WhatsApp… | Discord… (future)
export interface AgentChannelSlackConfig {
  type: 'slack';
  app_id: string; // api_app_id (webhook routing id)
  signing_secret: string; // app-level, tfy-secret ref; verifies inbound events
  auth: AgentChannelSlackAuth; // how the bot posts; discriminated on auth.type
}
export type AgentChannelSlackAuth = AgentChannelSlackBotTokenAuth; // | AgentChannelSlackOAuthAuth (later)
export interface AgentChannelSlackBotTokenAuth {
  type: 'bot-token';
  bot_token: string; // tfy-secret ref
}
```

The four knowns: **webhook id** = `channel.app_id` (denormalized to a unique column below);
`name` **unique per tenant** = via `fqn`; **one agent → many channels** = `agent.name` has no
uniqueness; **auth** = `channel.auth` secret refs, resolved via `SecretService`/`resolveAuthDataBatch`.

### Table — `agent_channel` (mirrors `MCPServerModel`)

| Column                    | Type        | Notes                                                                                                                                                              |
| ------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`                      | string (PK) | generated cuid (`createId`). **No region** — the record is tenant-global and replicated to all regions via NATS sync; region only matters for session/turn routing |
| `name`                    | string      | unique per tenant via the `(name, tenantName)` composite index (no `fqn` column)                                                                                   |
| `tenantName`              | string      | resolved from the bound agent                                                                                                                                      |
| `agentId`                 | string (FK) | bound agent id (FK → `agent.id`, ON DELETE CASCADE); resolved from `manifest.agent.name` at write. Used for RBAC and listing without parsing JSONB                 |
| `channelType`             | string      | denormalized from `manifest.channel.type`                                                                                                                          |
| `channelExternalId`       | string      | denormalized `app_id` — webhook routing identity                                                                                                                   |
| `manifest`                | JSONB       | full `AgentChannelManifest`                                                                                                                                        |
| `createdBySubject`        | JSONB       | audit principal                                                                                                                                                    |
| `createdAt` / `updatedAt` | date        | `updatedAt` also drives gateway cache invalidation                                                                                                                 |

_Dropped for v1:_ `accountId` (RBAC rides the bound agent) and `metadata` (`updatedAt` covers cache
invalidation until we have real server-computed state).

Indexes / constraints:

- **unique** `(name, tenantName)` — name-per-tenant guarantee and the upsert conflict target. (No `fqn` column — channels are referenced by `id`; RBAC rides the bound agent, so a fqn buys nothing.)
- **FK** `agentId` → `agent(id)` **ON DELETE CASCADE** — deleting an agent removes all its channels; also enforces that a channel's agent exists.
- **unique** `(channelType, channelExternalId)` — the webhook identity. **Global** (not per-tenant):
  the inbound webhook has no tenant context, so the id must be globally unique (Slack `app_id` is);
  `channelType`-scoped because external-id namespaces differ per channel.
- index `(tenantName, agentId)` — admin listing / bound-agent filtering / NATS sync; its leading
  `tenantName` column also serves tenant-only queries, so no separate `(tenantName)` index. The
  external-id lookup is deliberately tenant-less.

### CRUD endpoints — `@Controller('/agent-channels')` (mirror `AgentController`, id-based)

| Method & path                | Purpose                                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET /agent-channels`        | list channels for one agent (`agentId` **required**, `channelType` optional)                                |
| `GET /agent-channels/:id`    | get by id                                                                                                   |
| `POST /agent-channels`       | **create** (409 if name exists / app already connected); `APPLY_AGENT_CHANNEL` activity log                 |
| `PUT /agent-channels`        | create-or-update (upsert) by `manifest.name`; the manifest-apply target; `APPLY_AGENT_CHANNEL` activity log |
| `DELETE /agent-channels/:id` | delete by id; `DELETE_AGENT_CHANNEL` activity log                                                           |

`POST` is the explicit create; `PUT` is the idempotent upsert used by both direct updates and the
manifest-apply flow (`tfy apply`). Both derive `channelType`/`channelExternalId` from the manifest.

`PUT` body = `{ manifest }` (tenant resolved from the bound agent). Secret refs resolved via
`resolveAuthDataBatch` only when the gateway needs real values.

### Webhook routing & tenant isolation

Inbound events are routed **by the signed** `app_id`**, not by the URL or** `agent_name`:

1. Match integration by `(channelType, app_id)` — globally unique, so it maps to exactly one
   integration → one tenant.
2. **Verify the Slack HMAC signature** with _that integration's_ `signing_secret` before acting —
   a request without the app's signing secret is rejected, so posting to any URL (incl. another
   tenant's) can't spoof or misroute.
3. Resolve `agent_name` only _within_ the matched integration's tenant — its tenant-scoped
   uniqueness is never used as a global key.

Hence the webhook URL is a single shared `/channels/slack/events` with no tenant/id in the path
(the path is untrusted); the global `(channelType, app_id)` unique constraint prevents two tenants
from registering the same app.

### RBAC — the agent manager owns the channel

Channel is a **sub-resource of its bound agent** (`manifest.agent.name`); authz checks the parent
agent with the existing `AgentAction`. **All endpoints require** `MANAGE_AGENT` on that agent
(reads included) — so only the agent manager can CRUD, and there's **no new RBAC role**.
Because reads require `MANAGE_AGENT`, **no redaction is needed** (every reader is a manager). Creating
a channel needs `MANAGE_AGENT` on the (already-existing) target agent — no account-level action.

There **is** a new `ResourceType.AGENT_CHANNEL`, but **only as an audit-log label** — activity logs
are filed against the channel (`resourceType: AGENT_CHANNEL`, `resourceId: channel.id`, `resourceName: channel.name`) with the bound agent as parent (`parentResourceId: agentId`, `parentResourceType: AGENT`);
the manifest diff is in `metaData.public`. The agent is fully captured by the parent link + the
manifest's `agent.name`, so no extra agent fields are duplicated in metadata. It carries no RBAC
actions and is hidden from the roles UI (`showResourceTypeInPermissions → false`).

**Manifest-apply:** `agent-channel` is registered in `TYPE_TO_ENDPOINT` (→ `agent-channels`, applied
via `PUT`), given a `findResource` case for create/update diffing, and mapped in
`moduleTypeVsSchemaFilePath` so the UI schema endpoint serves `agent-channel.json`.

How the guard resolves the agent: `POST`/`PUT` resolve the agent id from `manifest.agent.name`
(`asyncModifiedBodyWithTenantName`); `GET/:id` and `DELETE/:id` read it from the channel row via
`getBoundAgentIdFromChannelId` (`asyncModifiedParamsWithTenantName`); `list` requires an `agentId`
query param used directly as the resource (`query('agentId')`). So every endpoint is a single
`MANAGE_AGENT` guard on one agent, with no per-row authz filtering — matching how `agent-versions`
scopes to an agent. This is why `agentId` is denormalized onto the row. **Activity logs** (`APPLY_/DELETE_AGENT_CHANNEL`) are
recorded against `ResourceType.AGENT` (the bound agent), with the channel in metadata — avoids leaking
a half-wired `ResourceType.AGENT_CHANNEL` into the roles UI.

**Scope:** entity/model + migration; manifest in cue + regen; `/agent-channels` controller/service/DTOs;
`AgentAction`-based guards resolving the bound agent; secret-ref resolution via `SecretService`/`resolveAuthDataBatch`; `APPLY_/DELETE_AGENT_CHANNEL` activity logs.
**Out of scope:** the gateway consuming it (gateway starts on JSON; switches later); the NATS-KV sync (its own PR, but the denormalized columns exist for it).
**Acceptance:** CRUD end-to-end via `PUT`/`GET`/`DELETE`; `MANAGE_AGENT` enforced on all; creds stored as refs + resolve from Vault; `(channelType, app_id)` globally unique.

**Status:** manifest/cue landed on `ha/manifest`; CRUD (model, migration, entity, DTOs, service,
controller, module, wiring) implemented on `ha/crud` — pending local `tsc`/lint + migration run.

**Resolved:** (1) webhook URL = single shared `/channels/slack/events`, routed by signed `app_id`
(no path id); (2) `agent.version` **removed** from the manifest — v1 resolves the default at turn time;
add it back (optional) when version pinning is supported; (3) `accountId` and
`metadata` **dropped** for v1; (4) `channelExternalId` = `app_id`; `team_id` **removed** from the
manifest (belongs on per-workspace token rows if/when multi-workspace OAuth lands).

## SF-PR 2 (DONE) — Session ↔ channel-thread mapping (Postgres)

**Goal:** keep the session ↔ thread mapping in Postgres (the `agent_session` table) — **not** in Redis
session context. We added exactly **two fields**, `channelThreadId` and `agentChannelId` (no other
channel metadata), which is what powers the **multi-region** `GetSessionByChannelThreadId`
(atomic get-or-create by `(agentChannelId, channelThreadId)`).

## SF-PR 3 (DONE) — Control-plane NATS JetStream stream for agent channels

**Goal:** declare the channel work-queue **stream** on the **control-plane NATS**, provisioned by service
foundry's stream manager. **The durable consumer is created by the gateway**, not here.
**Builds on:** nothing (infra; must land before G-PR 2).
**Shipped:**

- `NatsStreamKey.AGENT_CHANNEL_SESSIONS` + a `NATS_STREAMS` entry in `src/nats/config.ts`: stream `agent-channel-sessions`, subjects `agent-channel-sessions.>` (subject = `<gatewayId>.<sessionId>` in v1/SaaS — `gatewayId` for stickiness filtering; a `<tenantId>` token slots in ahead of `<sessionId>` later for non-SaaS tenant-scoped creds — the `.>` wildcard covers either shape, no stream-config change needed either way), **Workqueue** retention, `max_msgs_per_subject: -1` (unlimited — one message per turn; **coalescing dropped**, see the stream rationale in Decisions), `max_bytes` 100 GB, `max_age` 1 day, `max_msg_size` 2 MB (pointer today, headroom for full payloads later), `duplicate_window` 5 min (publish dedupe via `msgID = integrationId:slackEventId`), File storage, 3 replicas. Provisioned by the existing stream-management loop; no consumer defined here.
  **Config change:** this supersedes the originally-shipped `max_msgs_per_subject: 1` + `discard: New` + `discard_new_per_subject: true` (the coalescing setup) — drop those three so the subject accepts one message per turn.
- **Permissions:** the global gateway NATS user (`getCredentialForLLMGateway()`) gets **publish** on `agent-channel-sessions.>`. Consume/ack + durable-consumer creation are already covered by its broad `$JS.API.CONSUMER.`* / `$JS.ACK.>` / `_INBOX.>` grants. **Non-SaaS:** the tenant-scoped cred (`getTenantScopedCredentialForLLMGateway`) is granted only on `agent-channel-sessions.*.<tenantId>.>` — which is why `<tenantId>` sits ahead of `<sessionId>` in the subject.
  **Out of scope:** the gateway's durable consumer + publish/consume code (G-PR 2 / G-PR 3).
  **Open:** confirm the gateway boots with the **global** (non-tenant) gateway cred for channel ops (the grant was added there; the tenant-scoped cred was not touched since the stream is global).
  **Acceptance:** stream exists after SF provisioning; the gateway's global creds can publish to + pull-consume from `agent-channel-sessions.>`.

## SF-PR 4 (DONE) — NATS-KV sync for agent channels

**Goal:** mirror `agent_channel` rows into a **NATS-KV** bucket so the gateway can read a local,
region-replicated integration read-model instead of calling the CRUD API on the hot path.
**Builds on:** SF-PR 1.
**Scope**

- A KV bucket for agent channels, populated by an **initial backfill** + **on-write sync** (CRUD create/update/delete → KV upsert/delete), carrying `updatedAt`. **Keyed by agent-channel** `name`**.**
- The gateway holds the channels as a **list in cache (not a keyed map)** and filters it for both lookups — by `app_id`/`channelType` for webhook routing and by id/name for the worker.
  **Acceptance:** creating / updating / deleting an `agent_channel` is reflected in the KV bucket; the gateway's cached list resolves both lookups.

---

## Open questions / TODOs

**TODO (owner to confirm)**

1. **Turn execution model / crash semantics.** `gatewayId = gateway URL` (chosen — stable per gateway, so a restart rebinds the same durable). Remaining: is a turn's execution _pinned_ to the receiving gateway (in-process — a crash loses that turn) or _durable server-side_ (re-attachable)? This determines what a gateway crash actually loses. — _confirm the execution model._
2. **NATS permissions** scoping on the control-plane cluster (stream/consumer/subject perms). — _now owned by SF-PR 3; owner to confirm we may provision + grant the gateway creds._
3. **Turn lifecycle:** confirm `createTurn` can be left running server-side with `subscribeToTurn` re-attaching after the receiver detaches and after a worker restart. — _verify in G-PR 5._
4. **Onboarding / rollout** flow for integrations (per-tenant enablement, provisioning). — _TODO._
5. **Retention +** `ack_wait` sizing on the shared stream for long turns.
6. **Service-account identity** the gateway uses to call the session/turn APIs (must hold `READ_AGENT`); how it's provisioned per tenant. — **WIP.**

_(Idempotent turn creation on_ `slackEventId` _— moved to v2; see v1.1/v2 list.)_

**Resolved**

- **Receiver creates the turn** (Option A) before publishing; the queue message is a **per-turn pointer** `{ integrationId, sessionId, threadRef, turnId }` (a `turnId`, no inbound text); the consumer delivers **exactly one turn per message** — no coalescing, no drain. _(Turn creation: G-PR 4. Real await/deliver: G-PR 5 — G-PR 2/3 carry a mock message + mock reply.)_
- **Coalescing + drain dropped** (was `max_msgs_per_subject: 1` + session-drain): per-session coalescing **drops events in race scenarios**, and enforcing per-session ordering via one-consumer-per-hashed-subject (20+ consumers) **doesn't scale**. Instead: `max_msgs_per_subject: -1`, `turnId` on the message, one turn per consumer invocation; **no lease** — per-session concurrency is handled by turn-creation cancelling the prior in-flight turn.
- **Invariant:** the queue message is never the sole record of an inbound message — the durable record is server-side (turn in A). Moving to **Option B** later = have the receiver `prepareTurn` (record input server-side without running) before publishing the same pointer; the consumer then runs it. Stuffing inbound text into the queue is **not** an allowed path. _(sanctioned A→B upgrade)_
- **Gateway stickiness — process the turn on the gateway that received the webhook.** Subject `agent-channel-sessions.<gatewayId>.<sessionId>` (v1/SaaS): `<gatewayId>` partitions for stickiness (each gateway publishes to its own and consumes only its own → `awaitTurn` local, exactly one processor per turn). _Chose gateway id over session id because Slack's LB, not the session, decides which gateway receives an event._ **A follow-up on a different gateway is fully supported:** it get-or-creates the same server-side session, creates a turn (cancelling the prior in-flight turn session-side), and processes locally under its own `<gatewayId>` — nothing pins a session to a gateway; only turns are sticky. _(G-PR 3/4; requires stable_ `<gatewayId>` _— open Q1.)_ **Deferred:** non-SaaS tenant-scoped creds (`getTenantScopedCredentialForLLMGateway`) need a `<tenantId>` segment ahead of `<sessionId>` — dropped from v1, add back when non-SaaS support lands.
- Session mapping: **atomic get-or-create** (`POST /x/agent-sessions/get-or-create-by-channel-thread`) → no create-lease; **409** on agent mismatch. _(SF-PR 2, merged)_
- Integration store: DB-backed `agent_channel` + CRUD, region-replicated. _(SF-PR 1, merged)_
- Webhook URL: single shared `/channels/slack/events`, routed by signed `app_id`. _(SF-PR 1)_
- **Integration source:** gateway reads via the `/agent-channels` CRUD API (cache by `updatedAt`); NATS-KV replica is a later optimization. _(G-PR 1)_
- **No lease.** Per-session concurrency is handled by turn-creation **cancelling the in-flight turn** (turns can't be appended to); rapid messages yield either both replies or just the latest — accepted. _(G-PR 3/5)_
- **No dedupe in v1.** We create the turn first, so at-least-once delivery may re-post on redelivery, and a cross-gateway Slack retry may create a duplicate/orphan turn — both accepted. Revisit with idempotent turn creation on `slackEventId` (**v2**). _(G-PR 5)_
- `gatewayId` **= gateway URL** (stable per gateway). _(G-PR 3/4)_

**Deferred (not in v1)**

- Gateway read-path switch from the CRUD API → NATS-KV replica (sync built in SF-PR 4).
- Graceful shutdown / in-flight drain.
- HITL. _(Streaming is now G-PR 8, not deferred.)_
- Multi-workspace (one app per integration stands).

---

# C. [DONE] Chat SDK evaluation — do we use `chat` / `@chat-adapter/slack`?

**Context.** We're bring-your-own-app: each tenant registers **its own Slack app** (own `app_id`, signing secret, bot token). We tried serving all of them from a **single shared** `Chat` **bot instance**, resolving the per-app signing secret via a custom `webhookVerifier` and the per-app bot token via a `botToken` resolver (carried per request through `AsyncLocalStorage`). Before extending past Slack, we reviewed the library (docs + types + compiled impl) to confirm this is safe.

**Verdict: a single shared** `Chat` **instance for many distinct apps is NOT safe.** The SDK's multi-tenancy is **"one app installed across many workspaces"** (OAuth, keyed by `team_id`/`enterprise_id`) — one bot identity per adapter instance. Two concrete failures for our model:

1. **State is one flat keyspace with no tenant/app namespace.** Every `StateAdapter` key is just the thread/channel/message id. A Slack thread id is `slack:{channelId}:{ts}` — **no** `team_id`**/**`app_id`**/tenant in it**. Subscriptions, `thread-state:`_,_ `channel-state:`, locks, `dedupe:slack:`_, and the Slack adapter's own caches (_`slack:user:`, `slack:channel:`*, `slack:thread-participants:*`) all share **one namespace**. Slack channel/user IDs are unique within a workspace but **not guaranteed globally unique across workspaces**, so two apps/tenants sharing one state adapter (e.g. one Redis) can **collide and commingle** — this is the "how is thread/message history shared?" concern, and the answer is _it isn't isolated at all_.
2. **Bot identity is a single mutable instance field, and our** `botToken` **resolver makes it worse.** The adapter stores one `_botUserId`, set once at `initialize()` from a single `auth.test()`. Passing a `botToken` resolver sets `defaultBotTokenProvider`, which makes the adapter **skip** its per-team identity resolution — so mention/self-detection (`isMe`, `isMention`, `skipSelfMention`) checks against **one bot's user id for every app**, wrong for all but whichever token won at init. (Token _values_ stay isolated via the adapter's `AsyncLocalStorage`; the _identity_ used for routing does not.)

The `webhookVerifier` (per-app signing secret) part is fine; the shared state keyspace and shared bot identity are not. Even the SDK's _supported_ multi-workspace model carries the same flat-keyspace latent collision (Vercel accepts it as rare) — so the state-namespacing concern is somewhat inherent to the library regardless.

**Options.**

- **Option A — go functional (bot-less). ✅ Recommended.** Use the adapter's **stateless primitives** — `@chat-adapter/slack/webhook` (`parseSlackWebhookBody` + `verifySlackSignature`), `/api` (`postSlackMessage`, `updateSlackMessage`), `/blocks` + `/format` (Block Kit + mrkdwn) — and own routing + state ourselves. Justified because: the receiver **doesn't post** and uses the bot only for verify + route (verify is a standalone fn; routing is a `switch` on the parsed `kind`, and Slack delivers `app_mention` explicitly, so `_botUserId` isn't needed for mention detection); we **already own durable per-**`(tenant, channel, thread)` **state** in `agent_session`, making the SDK's thread-state/history/subscription layer redundant and its flat keyspace a hazard; and we still get Slack's hard parts (signature/timestamp verify, Block Kit, posting, formatting) from the stateless helpers — so this is _not_ "rebuild Slack UI."
- **Option B — one** `Chat` **instance per agent-channel.** The SDK-aligned model (one bot identity per instance), lazily created + LRU-cached, each with its **static** signing secret + bot token (no `webhookVerifier`/ALS hack), plus a **per-channel state key-prefix** to fix the collision. Keeps the bot's managed interface features (modals, streaming, subscriptions) at the cost of N instances + a state-namespace wrapper. Only worth it if we specifically want that managed orchestration.

**Decision: Option A (functional).** For BYO-app + state we already own, the bot's value-add is mostly things we don't use (posting on the receiver) or already do better ourselves (tenant-scoped session state), while its shared-instance model actively fights multi-app. Rework G-PR 1 to the functional primitives; drop the shared `Chat` bot, `webhookVerifier`/`botToken` resolver, and the `AsyncLocalStorage` used to feed them.

**Implications for the gateway PRs.**

- G-PR 1 (webhook): `parseSlackWebhookBody` → resolve channel by path id (or `api_app_id`) → `verifySlackSignature` with that channel's secret → route by `kind` → log/ack. No `Chat`, no shared state.
- Drop deps `chat` and `@chat-adapter/state-memory`; keep `@chat-adapter/slack`.
- G-PR 2/3 (turn + consumer): the consumer posts replies with the channel's bot token via `postSlackMessage`; "is this thread ours / follow-up?" is answered by our `agent_session` mapping, not the SDK's subscription state.
- Interactive/streaming (HITL, later): build on `/blocks` + `/api` primitives; manage any per-interaction state in our own store keyed by `(tenant, channel, thread)`.
