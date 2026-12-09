# Triggers, Connections & Channel Tools — Technical Design

---

## 1. Concept

### 1.1 Problem

TrueForge agents run interactively (chat UI/SDK) and on a timer (schedules). We want them
reachable from **external surfaces**, starting with Slack: answer when mentioned in a thread,  
stay engaged in threads it participates in, and be able to post into a channel on its own.

### 1.2 Three concepts

A "channel" conflates three separable things.

1. **Connection** — one external-app install = **one identity + one tool source**. For Slack:

   `app_id`, `signing_secret`, `bot_token`, `bot_user_id`. It is the single thing that  
   verifies inbound events, posts outbound, and owns the channel tools.

2. **Trigger (inbound)** — a saved, agent-bound rule that **starts or continues a session**:

   `schedule` (clock), `slack` (inbound message on a connection), `webhook` (generic), API, tool call. It fires and returns — does not wait on, stream, or deliver the turn. Agent can also trigger itself.

3. **Channel tools (outbound)** — the agent **acts on the surface** via tool calls

   (`reply`, `post_message`, `react`, …) provided by the connection and assembled into the
   turn like any MCP toolset. Delivery happens _inside_ the turn, on the executor running it.

They compose:

| Scenario                      | Connection | Trigger (inbound) | Tool used (outbound)    |
| ----------------------------- | ---------- | ----------------- | ----------------------- |
| Slack bot (mention → reply)   | Slack app  | `slack`           | `reply` (to the thread) |
| Weekly digest posted to Slack | Slack app  | `schedule`        | `post_message`          |
| Alert webhook → triage        | —          | `webhook`         | `post_message` / none   |
| Cron job, no external output  | —          | `schedule`        | none                    |

### 1.3 Why a connection (clash + subscription)

- **No tool clash.** TrueForge dedupes tool names across tool sources by numeric suffix
  (`getUniqueSanitizedToolName`), so a built-in `slack_post_message` next to a user's Slack
  MCP would not error — it would silently become a _second_ posting tool with a _different_
  identity. Modeling Slack as a single connection means one identity and one Slack tool
  source by construction. An agent with a Slack connection should not also attach a raw Slack
  MCP; if it does, the connection is authoritative (we warn).
- **Subscription needs one identity + a post hook.** "The agent posts findings, then stays
  subscribed to that thread" only works if the bot that _posts_ is the same app that
  _receives_ events, and if we record the thread when it is posted to. Both require outbound
  to flow through the **connection's managed tool** (ours), which stamps a `channel_thread`
  subscription row at post time. A human reply in that thread then arrives at the same app,
  matches the row, and continues the same session. A bring-your-own Slack MCP breaks both
  (different app, no post hook) — which is why the connection owns outbound.

### 1.4 Goals

- Connection / Trigger / Tool as three concepts; `schedule` folds into Trigger.
- Slack: mention/DM/thread-reply → turn → agent replies via the connection's tool; threads the
  agent participates in stay subscribed.
- Responses are agent tool calls.
- Local (single process, SQLite) and hosted (multi-replica, Postgres+Redis)

### 1.5 Non-goals (v1)

- Slack events dedupe
- Multi-workspace Slack OAuth (one app per connection).
- Mcp user OAuth
- Per-Slack-user identity/authorization.
- Token streaming (a later `reply` variant).
- Platforms beyond Slack (WhatsApp/Teams designed-for, not built).

---

## 2. Architecture

### 2.2 Flows

**Inbound (Slack push):**

```
Slack → POST /api/v1/triggers/{id}/events   (or /triggers/slack/events by signed app_id)
  resolve connection (app_id) + trigger  →  verify signature  →  parse event  →  self-filter (bot_user_id)
  → gate: app_mention / DM / subscribed-thread (channel_thread hit)?   no → 200, stop (no writes)
  → session = getOrCreateByExternalId(external_id = trigger_id:thread_ref)   # channel principal owner
  → upsert channel_thread(connection_id, thread_ref) → session               # subscribe this thread
  → createTurn(session, input = message + participants + curated context)
  → 200 ack   (turn runs async)
```

---

## 3. Data model

### 3.1 `channel_connection` (new — identity + tools)

| Column                    | Type        | Notes                                |
| ------------------------- | ----------- | ------------------------------------ |
| `id`                      | text PK     | ULID.                                |
| `tenant_id`               | text        |                                      |
| `type`                    | text        | `slack` (more later).                |
| `name`                    | text        | slug; unique per tenant.             |
| `external_ref`            | text        | Slack `app_id` — inbound routing id. |
| `manifest`                | jsonb       | creds as secret refs + `bot_user_id` |
| `created_by_subject`      | jsonb       | audit.                               |
| `created_at`/`updated_at` | timestamptz |                                      |

Constraints: unique `(tenant_id, name)`; unique `channel_connection_external_uq (type, external_ref)` —
globally unique (inbound webhooks carry no tenant; Slack `app_id` is globally unique).

### 3.2 `agent_trigger` (generalizes `schedule`)

> Named `agent_trigger`, not `trigger` (reserved word in Postgres).

| Column                    | Type        | Notes                                                                 |
| ------------------------- | ----------- | --------------------------------------------------------------------- |
| `id`                      | text PK     | ULID.                                                                 |
| `tenant_id`               | text        |                                                                       |
| `type`                    | text        | `schedule`                                                            | `channel` | `webhook`. |
| `agent_id`                | text        | FK → `agent(id)` ON DELETE CASCADE.                                   |
| `agent_name`              | text        | create-time snapshot.                                                 |
| `name`                    | text        | slug; unique per agent.                                               |
| `connection_id`           | text NULL   | FK → `channel_connection(id)` for `slack`; NULL for schedule/webhook. |
| `manifest`                | jsonb       | `TriggerManifest` (§4.2).                                             |
| `status`                  | text        | `active`                                                              | `paused`. |
| `created_by_subject`      | jsonb       | the human who configured it (audit/RBAC) — **not** the turn actor.    |
| `created_at`/`updated_at` | timestamptz |                                                                       |

Constraints: PK `(id)`; unique `agent_trigger_name_uq (tenant_id, agent_id, name)`;
`agent_trigger_agent_idx (tenant_id, agent_id)`. Inbound routing is by the connection's
`external_ref`, not the trigger.

### 3.3 `channel_thread` (new — subscription map)

The one piece of durable channel state. **Per thread, not per event** — bounded.

| Column                          | Type        | Notes                                            |
| ------------------------------- | ----------- | ------------------------------------------------ |
| `connection_id`                 | text        | FK → `channel_connection(id)` ON DELETE CASCADE. |
| `thread_ref`                    | text        | e.g. `slack:{team}:{channel}:{thread_ts}`.       |
| `session_id`                    | text        | FK → `session(id)`.                              |
| `agent_id`                      | text        | the agent handling this thread.                  |
| `created_at`/`last_activity_at` | timestamptz |                                                  |

PK `(connection_id, thread_ref)`. **Written** on inbound mention/DM (subscribe the thread) and
on every outbound post by the connection tool (subscribe threads the agent starts). **Read** by
the inbound gate's "subscribed-thread?" check. This is what makes "post findings → stay
subscribed" work and replaces the gateway design's Redis thread→session map.

### 3.4 `schedule_run` — unchanged, schedule-scoped

No per-event table. `schedule_run` stays as today (pending-run `pending_uq`,
`scheduled`→`triggered`→`failed`, `sched-<unixSeconds>` idempotency); its FK targets
`agent_trigger.id` after the rename; column name stays `schedule_id`.

### 3.5 Sessions

- **Mapping:** `external_id` get-or-create. `schedule` → `run.id`; `slack` →
  `trigger_id:thread_ref`; `webhook` → `trigger_id:correlation_id` or per-event.
- **Owner:** a **channel name / principal** , not a human and not the trigger creator.
- **Source:** `SessionSource` trigger arm ; non-null → memory ingest skipped.
- **Participants:** Slack user ids/names recorded in session `metadata` + each turn's input.

---

## 4. Schemas

`@hono/zod-openapi`, snake_case wire, `.strict()`, `z.discriminatedUnion`, secrets as refs.

### 4.1 Connection manifest

```ts
export const SecretRefSchema = z.string().min(1).describe('Secret reference.').openapi('SecretRef');

export const SlackConnectionManifestSchema = z
  .object({
    type: z.literal('slack'),
    app_id: z.string().min(1).describe('api_app_id — inbound routing id (→ external_ref).'),
    signing_secret: SecretRefSchema.describe('Verifies inbound event signatures.'),
    bot_token: SecretRefSchema.describe('xoxb — post, react, status, history.'),
    bot_user_id: z.string().min(1).describe('Bot user id — self-filter + mention detection.'),
  })
  .strict();

export const ConnectionManifestSchema = z
  .discriminatedUnion('type', [SlackConnectionManifestSchema])
  .openapi('ConnectionManifest');
```

### 4.2 Trigger manifest (discriminated union)

```ts
export const TriggerStatusSchema = z.enum(['active', 'paused']).openapi('TriggerStatus');

export const ScheduleTriggerManifestSchema = z
  .object({
    type: z.literal('schedule'),
    task: z.string().trim().min(1),
    cron: CronExpressionSchema,
    timezone: TimezoneSchema.default('UTC'), // reused from schemas/schedule.ts
    status: TriggerStatusSchema.default('active'),
  })
  .strict();

export const SlackTriggerManifestSchema = z
  .object({
    type: z.literal('slack'),
    connection_id: z.string().min(1).describe('Slack connection providing identity + tools.'),
    respond_to: z.enum(['mention', 'mention_and_dm', 'dm_only']).default('mention_and_dm'),
    continue_threads: z.boolean().default(true), // replies in a subscribed thread continue the session w/o re-mention
    status: TriggerStatusSchema.default('active'),
  })
  .strict();

export const WebhookTriggerManifestSchema = z
  .object({
    type: z.literal('webhook'),
    secret: SecretRefSchema,
    prompt_template: z.string().optional(),
    session_key: z.string().optional(),
    status: TriggerStatusSchema.default('active'),
  })
  .strict();

export const TriggerManifestSchema = z
  .discriminatedUnion('type', [ScheduleTriggerManifestSchema, SlackTriggerManifestSchema, WebhookTriggerManifestSchema])
  .openapi('TriggerManifest');
export const TriggerTypeSchema = z.enum(['schedule', 'slack', 'webhook']).openapi('TriggerType');
```

### 4.3 Resources + requests/responses

`Connection`, `Trigger` resource schemas + `Create/Update*Request` + `{ data }` / `{ data[], pagination }` responses, mirroring `schemas/schedule.ts`. Secret refs stored in manifests;
raw values resolved only when verifying/posting; **never returned** in responses.

### 4.4 Session source (add a trigger arm)

```ts
export const SessionSourceTriggerSchema = z
  .object({
    type: z.literal('trigger'),
    trigger_id: z.string().min(1),
    trigger_type: TriggerTypeSchema,
    connection_id: z.string().optional(),
    thread_ref: z.string().optional(), // channel triggers; read by the reply tool
  })
  .strict()
  .openapi('SessionSourceTrigger');
```

Keep the existing `schedule` arm as a legacy alias (no session-row rewrite).

---

## 5. Outbound — the connection's toolset

The connection provides the agent's Slack tools, assembled into the turn via the MCP-toolset
path. **One Slack tool source** (the connection); no competing built-ins.

### 5.1 Capabilities + interface

```ts
export interface ChannelCapabilities {
  max_chars: number; // Slack ~39_000 before overflow→file
  formatting: 'mrkdwn' | 'markdown' | 'plain';
  can_react: boolean;
  can_set_status: boolean;
  can_upload_files: boolean;
  can_fetch_history: boolean;
  can_stream: boolean;
}
export interface ChannelContext {
  connection_id: string;
  bot_token: string;
  thread_ref?: string;
}
export interface ChannelTools {
  capabilities: ChannelCapabilities;
  buildTools(ctx: ChannelContext): AgentTool[]; // injected into the turn
  deliverFinal(ctx: ChannelContext, reply: AgentReply): Promise<void>; // fallback
  postError(ctx: ChannelContext, message: string): Promise<void>; // error notice
}
export function resolveChannelTools(connection: ConnectionRecord): ChannelTools;
```

### 5.2 Tools

| Tool           | Input                                 | Behavior                                                                            |
| -------------- | ------------------------------------- | ----------------------------------------------------------------------------------- |
| `reply`        | `{ markdown, attachments? }`          | Post to the current thread (`ctx.thread_ref`); overflow→file; **subscribe thread**. |
| `post_message` | `{ channel, markdown, attachments? }` | Post to a named channel (digest); **subscribe the new thread** for follow-ups.      |
| `react`        | `{ emoji }`                           | React to the triggering message. Gated by `can_react`.                              |
| `set_status`   | `{ text }`                            | "Working" affordance (Slack assistant status). Gated by `can_set_status`.           |
| `fetch_thread` | `{ limit? }`                          | Pull more thread history (agent-pull context).                                      |

Every post tool **upserts `channel_thread`** for the thread it writes to — this is the
subscription hook. Tools are capability-gated; `reply` requires `ctx.thread_ref`.

### 5.3 Idempotency, fallback

- Idempotent on `(turn_id, tool_call_id)` — a turn retry/resume never double-posts.
- Default-deliver fallback: a channel-origin turn that finishes with no post → `deliverFinal`
  once with the final assistant message. Error-with-no-post → `postError` a short line.

---

## 6. Auth & identity (single-user sessions vs multi-user threads)

TrueForge sessions have exactly one `created_by_subject` owner; a Slack thread has many human
participants. The resolution for v1:

- **Owner = a channel principal, not a human.** `Subject{ subject_type:'agent_channel', subject_id: connection.id, subject_display_name: bot name }`. `subject_type` is a free string
  in `SubjectSchema`, so this needs no core change — only authorizer recognition. It is **not**
  the trigger creator's personal subject (that would lend one person's authority to the whole
  channel) and **not** the individual Slack users.
- **Narrow computed grant.** The channel principal is authorized for exactly its connection's
  bound agent(s) + that agent's skills/prompts + the connection token — nothing tenant-wide.
  It flows through the same RBAC checks real users pass (`READ_AGENT`, MLRepo read), no  
  per-endpoint bypass.
- **Slack users are participants, not principals.** Each inbound message records the Slack  
  user (id/name) in the turn input + session metadata so the agent knows who is speaking and  
  can @mention them
- **MCP tool auth during a channel turn:** only no-auth / passthrough / global-header /  
  client-credentials work; per-user header and OAuth `authorization_code` cannot (no human to  
  consent). v1 restricts channel-driven agents accordingly.

### 6.1 Visibility — actor vs. audience (how Claude / Linear solve it)

Owning the session by a channel principal must **not** mean only that principal can see it.  
The naive "owner = actor = sole viewer" is wrong: a thread participant could not find the  
session. Claude and Linear both decouple three things:

Applied here:

1. **The Slack thread is the primary record.** Participants see the conversation in Slack

   regardless of TrueForge. This alone answers "can participants see it."

2. **For the TrueForge session inspector** - current agent manager access suffices.

### 6.2 Per-user identity (future, out of v1)

Link a Slack user to a real TrueForge principal (SSO/email) to (a) scope the audience to exact  
thread/channel members and (b) act per-user (per-user MCP OAuth, per-user data).

---

## 7. APIs

Mounted under `/api/v1` (OpenAPI `createRoute`, Fern SDK groups, `x-tfg-mcp` on management
ops). RBAC via `apis/agentAccess.ts`: triggers are agent-bound; connections are tenant
resources manageable by connection admins.

| Method & path                   | Purpose                                                            |
| ------------------------------- | ------------------------------------------------------------------ |
|                                 |                                                                    |
| `GET/POST/PUT/DELETE /triggers` | Manage triggers; `slack` triggers reference a `connection`.        |
| `POST /triggers/{id}/events`    | **Inbound webhook** (no TFY auth; platform signature is the auth). |

Inbound handler: resolve connection+trigger → verify → parse → self-filter → gate
(mention/DM/subscribed-thread) → dedup → get-or-create session → upsert `channel_thread` →
`createTurn` → **200 within 3 s**; turn runs async. Unknown/paused → 200 ignore; bad signature
→ 401. `/api/v1/schedules` is kept as a typed facade over `type='schedule'` triggers.

---

## 8. Slack implementation

### 8.1 Connection manifest

```yaml
type: slack
app_id: A0XXXXXXX
signing_secret: secret://connections/acme-slack-sign
bot_token: secret://connections/acme-slack-bot # xoxb-…
bot_user_id: U0BOT
```

### 8.2 Inbound: verify → parse → gate (`channels/verify/slack.ts`)

- Verify + parse with Chat SDK **functional primitives** (`@chat-adapter/slack`):
  `verifySlackSignature` (timestamp + v0 HMAC, fail-closed) then `parseSlackWebhookBody`. No
  `Chat`/`StateAdapter` — we own session state. Keep `@chat-adapter/slack`; drop
  `chat`/`@chat-adapter/state-*`.
- `url_verification` → echo `challenge`.
- Self-filter on `bot_user_id` (no reply loops).
- **Gate before any write:** `app_mention`, DM (`channel_type=im`), or a **subscribed thread**
  (`continue_threads` and a `channel_thread` row exists). Else 200, stop. The `channel_thread`
  lookup is a cheap keyed hit; unaddressed chatter in unsubscribed threads costs one verify
  and nothing else (add a short negative cache if needed).
- Dedup `event_id`.

### 8.3 Thread → session + subscription

- `thread_ref = slack:{team_id}:{channel_id}:{thread_ts ?? ts}`.
- `external_id = ${trigger_id}:${thread_ref}` → `getOrCreateByExternalId`; owner = channel
  principal; `source = {type:'trigger', trigger_type:'slack', trigger_id, connection_id, thread_ref}`.
- Upsert `channel_thread(connection_id, thread_ref) → session`, so later replies route back
  without a re-mention (`continue_threads`).
- Input (`channels/context.ts`): current message as the user turn; prepend curated prior
  thread messages up to the bot's last reply (`fetch_thread` backward to last `isMe`), labeled
  as background; include participant list. Capped.

### 8.4 Outbound tools (`channels/tools/slack.ts`)

Capabilities `{ max_chars:39_000, formatting:'mrkdwn', can_react:true, can_set_status:true, can_upload_files:true, can_fetch_history:true, can_stream:false }`.

- `reply`/`post_message` → `postSlackMessage(bot_token, { channel, thread_ts?, text|blocks })`;
  overflow > `max_chars` → upload full reply as a Markdown **snippet** (`files.uploadV2`) with
  a preamble; never trim/edit. **Both upsert `channel_thread`.**
- `set_status` → `assistant.threads.setStatus` ("Thinking…"); safe no-op where unsupported.
- `react` → `reactions.add`; `fetch_thread` → `conversations.replies`.
- Idempotent on `(turn_id, tool_call_id)`. Errors: permanent Slack `PlatformError`s
  (`msg_too_long` post-overflow, `channel_not_found`, `not_in_channel`, `is_archived`,
  `invalid_*`) → failed tool result; transient (429/`rate_limited`/5xx/network) → retry/backoff.

### 8.5 Ack, scopes

200 returns before the turn runs (Slack 3 s met). Scopes: `app_mentions:read`,
`im:history`/`im:read`, `channels:history` (+ `groups:history`), `chat:write`,
`reactions:write`, `files:write`, `users:read`, assistant scopes. Events: `app_mention`,
`message.im`, and `message.channels`/`message.groups` when `continue_threads`.

---

## 9. Error handling & edge cases

- Turn fails before any post → `postError` to the thread.
- Superseded message (newer message cancels the in-flight turn) → partial/nothing, not an error.
- Redelivery/crash after post → tool idempotency on `(turn_id, tool_call_id)` + event dedup.
- Unknown/paused connection or trigger → 200 ignore.
- Secret rotation → re-read on next event (`updated_at`-keyed cache).
- Bot removed from a channel → posts fail permanent; stale `channel_thread` rows age out by
  `last_activity_at`.

---

## 10. Migration from `schedule`

Low-risk (low-write table; standard Kysely `Migrator`):

1. Rename `schedule` → `agent_trigger`; add `type DEFAULT 'schedule'`, nullable

   `connection_id`; recreate/rename indexes. Keep `schedule_run` + FK.

2. Backfill `manifest || {"type":"schedule"}` for legacy rows.
3. Add new tables `channel_connection`, `channel_thread`.
4. `SessionSource`: add the `trigger` arm; leave existing `schedule`-source rows as-is.
5. Keep `/api/v1/schedules` delegating to the trigger store.
6. Per `AGENTS.md`: Postgres + SQLite migrations + both `Database` type interfaces + store

   literals change together; add a `patch` changeset; contract suites stay green.

---

## 11. Build order

1. `agent_trigger` schema + store + migration (`type='schedule'` only, behavior-preserving);

   `/schedules` facade green. Big mechanical diff, lands alone.

2. `SessionSource` trigger arm + `startTriggerTurn` (generalize `startScheduleRun`).
3. `channel_connection` CRUD + schemas + secret-ref resolution + the `agent_channel` principal

   & its computed grant in the authorizer.

4. `slack` trigger CRUD (references a connection) + RBAC.
5. Inbound webhook: resolve → verify → gate → 200 (log, no turn).
6. Fire → per-thread session (channel principal) → `channel_thread` upsert → `createTurn` →

   ack; event-id dedup. Turn runs; no waiter.

7. Connection toolset (`channels/tools/slack.ts`): `reply`/`post_message` + capabilities +

   subscription upsert + idempotency + default-deliver + error notice; `set_status`.

8. Thread-context + participants; subscribed-thread continuation; then WhatsApp/Teams

   (one verify + one toolset + one connection arm each), generic `webhook`, streaming `reply`.

---

## 12. Open questions

1. **Default-deliver fallback vs. mandatory `reply`** — recommend the thin fallback.
2. **Webhook routing** — path `{trigger_id}` (recommended) vs. shared URL by signed `app_id`

   (needs connection lookup by `external_ref`).

3. **Connection ↔ Slack MCP coexistence** — if an agent attaches both, connection wins + warn;

   confirm we don't want to auto-adopt an existing Slack MCP's token into a connection.

4. **Channel-principal grant scope** — exactly bound agent + its skills/prompts + connection

   token; confirm nothing broader.

5. **Secret-at-rest** — reuse the MCP-server secret path or a dedicated encrypted column.
6. **Subscription lifecycle** — TTL/cap on `channel_thread`; when does the agent _unsubscribe_

   (explicit tool, inactivity, thread archived)?

7. **Hosted execution** — run-on-receiving-replica vs. route-to-owner via `request-reply`.
8. **Per-user identity (future)** — linking Slack users to real principals; the session-owner

   model it requires.
