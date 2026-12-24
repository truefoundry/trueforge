## [0.191.0] - 2026-12-24

## [0.191.0-rc.2] - 2026-12-24

## [0.191.0-rc.1] - 2026-12-23

## [0.190.0] - 2026-12-17

## [0.190.0-rc.1] - 2026-12-16

## [0.189.0] - 2026-12-09

## [0.189.0-rc.1] - 2026-12-07

## [0.0.0] - 2026-12-03

## 0.191.0

### Patch Changes

- 2b30517: Add `DELETE /api/v1/artifacts/{artifact_id}` to delete an artifact with its versions, stored files and access grants. Only the artifact's creator or a manager may delete it. `IObjectStore` gains `deleteObjects`.
- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.
  
  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.
- b25f014: Channels: `status` moves from the Slack manifest to the channel, and the Slack manifest gains `self_subscribe` (default `false`), which subscribes to responses on threads started by the agent.
- 0908261: Start the 0.191.0 release candidate line.
- d249012: Revert the tenant `models.names` setting added in #1685.
- 7e98477: Add agent channels: people who can manage an agent can connect a Slack app to it through `/api/v1/channels` (create, list, get, update, delete, with credentials redacted on read). Deleting an agent deletes its channels.
- d60af65: Slack channels receive events: `POST /api/v1/webhooks/slack` verifies and classifies @mentions, direct messages and thread replies for the channel's Slack app (no agent turn yet). The Slack manifest gains `team_id`, checked with Slack together with the app and bot token when saved, and `continues_conversation` to keep answering a thread without another mention.
- 26aaa41: Persist TrueFoundry tenant model selection in `model_provider` rows via `/api/v1/settings/model-providers` and expose gateway models via `GET /api/v1/catalogs/model-providers`. With no stored selection, `GET /api/v1/settings/model-providers` returns an empty list while every gateway model stays accessible. Selected models the gateway no longer offers are listed in `unavailable_models` beside `manifest`.

## 0.191.0-rc.2

### Patch Changes

- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.
  
  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.

## 0.191.0-rc.1

### Patch Changes

- 2b30517: Add `DELETE /api/v1/artifacts/{artifact_id}` to delete an artifact with its versions, stored files and access grants. Only the artifact's creator or a manager may delete it. `IObjectStore` gains `deleteObjects`.
- b25f014: Channels: `status` moves from the Slack manifest to the channel, and the Slack manifest gains `self_subscribe` (default `false`), which subscribes to responses on threads started by the agent.
- Start the 0.191.0 release candidate line.
- d249012: Revert the tenant `models.names` setting added in #1685.
- 7e98477: Add agent channels: people who can manage an agent can connect a Slack app to it through `/api/v1/channels` (create, list, get, update, delete, with credentials redacted on read). Deleting an agent deletes its channels.
- d60af65: Slack channels receive events: `POST /api/v1/webhooks/slack` verifies and classifies @mentions, direct messages and thread replies for the channel's Slack app (no agent turn yet). The Slack manifest gains `team_id`, checked with Slack together with the app and bot token when saved, and `continues_conversation` to keep answering a thread without another mention.
- 26aaa41: Persist TrueFoundry tenant model selection in `model_provider` rows via `/api/v1/settings/model-providers` and expose gateway models via `GET /api/v1/catalogs/model-providers`. With no stored selection, `GET /api/v1/settings/model-providers` returns an empty list while every gateway model stays accessible. Selected models the gateway no longer offers are listed in `unavailable_models` beside `manifest`.

## 0.190.0

### Patch Changes

- 8b11400: Store session shares as resource role grants (`resource_type`, `resource_id`, `role`) in `access_control`; tenant-wide shares are stored as a `user` grant on `*`. Session grants no longer include `granted_by_subject`.
- 68978fb: Breaking: `POST /api/internal/list-permissions` changed its request and response shapes. Requests now send `resources: [{ resource_type, resource_ids }]` instead of a single top-level `resource_type` and `resource_ids`, and responses return `data` as an array with one `{ type, permissions }` entry per requested type instead of a single object, with per-type actions for sessions and artifacts. Direct callers of the internal SDK `listPermissions` method must update their requests and response handling.
- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 5ee1b1d: Add `config.artifacts.enabled` to the agent spec (default `false`, requires the sandbox); when on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`. Capabilities report artifacts as `disabled` when the feature flag is on but no sandbox is available.
- d5bdd12: Tool calls made from inside a Code Mode script now ask for approval instead of being refused. A gated
  call parks the script, raises an approval card naming the sandbox run that made it, and resumes with
  the user's answer. The decision is made only on the host: the sandbox MCP client no longer runs its
  own destructive-tool check, and the new `CODE_MODE_APPROVALS_ENABLED` flag (default off) turns the
  wait on. The Sandbox owns the approval broker and enable flag; the orchestrator drains, settles, and
  cancels through that shared reference.
  
  A refused call is an answer rather than a failure, so `call_tool` returns a `ToolCallDenied` instead
  of raising: its `cause` separates a person's "no" from a wait that timed out, and a tool that ran and
  genuinely broke still raises. The card counts down to the deadline so it is clear how long is left to
  answer, and reads as expired once it passes. Approving a tool for the session also clears any other
  calls already waiting on that tool. `tool.approval_required` gained `sandbox_source_tool_call_id` and
  `expires_at`, and its `tool_calls` may now carry a whole tool call rather than a reference, since no
  model message names a harness-minted call.
  
  A gated call waits `CODE_MODE_APPROVAL_TIMEOUT_MS` (default 1 minute) for an answer. The sandbox run
  waiting on it now outlives the whole wait, covering the decision window and the MCP call an allow
  replays, so it is no longer killed before the answer lands; an operator who configured a longer
  `exec_timeout_ms` keeps it. The default `exec_timeout_ms` is also raised from 1 minute to 2 minutes.
- decb216: Accept optional `metadata` on `POST /api/internal/sessions/get-or-create-by-external-id`. It is applied only when the session is created and ignored when the session already exists, so callers no longer need a follow-up `PATCH /api/v1/sessions/{id}`.
- e126450: Auto model routing now works in open source mode. Configure a decision model under Settings → Models, then choose the models Auto may pick from.
- 3e208c4: Start the 0.190.0 release candidate line.
- abdb45c: `server_name` on built-in tool info is optional, so tool calls saved before it was added still validate. New tool calls always include it.
- 6cc7e81: Built-in tool calls now always include the name of the server that provides them.
- 1e4d522: Add `models.names` to the tenant settings API so admins can save a list of model names. Saving the list does not change model selection for Auto, agents, or chats.
- a0d68aa: Tool info accepts `trueforge-system` as an alias of `truefoundry-system` for built-in tools. The server continues emitting `truefoundry-system`, and the UI runtime treats both as the same type.

## 0.190.0-rc.1

### Patch Changes

- 8b11400: Store session shares as resource role grants (`resource_type`, `resource_id`, `role`) in `access_control`; tenant-wide shares are stored as a `user` grant on `*`. Session grants no longer include `granted_by_subject`.
- 68978fb: Breaking: `POST /api/internal/list-permissions` changed its request and response shapes. Requests now send `resources: [{ resource_type, resource_ids }]` instead of a single top-level `resource_type` and `resource_ids`, and responses return `data` as an array with one `{ type, permissions }` entry per requested type instead of a single object, with per-type actions for sessions and artifacts. Direct callers of the internal SDK `listPermissions` method must update their requests and response handling.
- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 5ee1b1d: Add `config.artifacts.enabled` to the agent spec (default `false`, requires the sandbox); when on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`. Capabilities report artifacts as `disabled` when the feature flag is on but no sandbox is available.
- d5bdd12: Tool calls made from inside a Code Mode script now ask for approval instead of being refused. A gated
  call parks the script, raises an approval card naming the sandbox run that made it, and resumes with
  the user's answer. The decision is made only on the host: the sandbox MCP client no longer runs its
  own destructive-tool check, and the new `CODE_MODE_APPROVALS_ENABLED` flag (default off) turns the
  wait on. The Sandbox owns the approval broker and enable flag; the orchestrator drains, settles, and
  cancels through that shared reference.
  
  A refused call is an answer rather than a failure, so `call_tool` returns a `ToolCallDenied` instead
  of raising: its `cause` separates a person's "no" from a wait that timed out, and a tool that ran and
  genuinely broke still raises. The card counts down to the deadline so it is clear how long is left to
  answer, and reads as expired once it passes. Approving a tool for the session also clears any other
  calls already waiting on that tool. `tool.approval_required` gained `sandbox_source_tool_call_id` and
  `expires_at`, and its `tool_calls` may now carry a whole tool call rather than a reference, since no
  model message names a harness-minted call.
  
  A gated call waits `CODE_MODE_APPROVAL_TIMEOUT_MS` (default 1 minute) for an answer. The sandbox run
  waiting on it now outlives the whole wait, covering the decision window and the MCP call an allow
  replays, so it is no longer killed before the answer lands; an operator who configured a longer
  `exec_timeout_ms` keeps it. The default `exec_timeout_ms` is also raised from 1 minute to 2 minutes.
- decb216: Accept optional `metadata` on `POST /api/internal/sessions/get-or-create-by-external-id`. It is applied only when the session is created and ignored when the session already exists, so callers no longer need a follow-up `PATCH /api/v1/sessions/{id}`.
- e126450: Auto model routing now works in open source mode. Configure a decision model under Settings → Models, then choose the models Auto may pick from.
- Start the 0.190.0 release candidate line.
- abdb45c: `server_name` on built-in tool info is optional, so tool calls saved before it was added still validate. New tool calls always include it.
- 6cc7e81: Built-in tool calls now always include the name of the server that provides them.
- 1e4d522: Add `models.names` to the tenant settings API so admins can save a list of model names. Saving the list does not change model selection for Auto, agents, or chats.
- a0d68aa: Tool info accepts `trueforge-system` as an alias of `truefoundry-system` for built-in tools. The server continues emitting `truefoundry-system`, and the UI runtime treats both as the same type.

## 0.189.0

### Patch Changes

- 0ac38fc: Expose `artifacts` on get-capabilities with the same `status` field as auto model routing. The `ARTIFACTS` env flag reports `enabled` or `not_configured`; `disabled` is reserved for an explicit configuration switch. The UI shows Artifacts chrome when that status is `enabled`.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- 4897a60: Auto model routing can only be turned on with a valid candidate model list. New tenants start with it off, the server refuses to turn it on without a valid list, and the settings switch now reveals the list with a Save button that turns Auto on together with the models.
- c2bc46b: Add `GET /api/v1/artifacts/{artifact_id}`, which returns the artifact, and `GET /api/v1/artifacts/{artifact_id}/files?path=`, which lists one directory of the latest version with `path`, `is_dir`, `s3_url` (short-lived download URL), `size_bytes` and `last_modified` (the last two null for directories). The list, session list, get and update artifact APIs now all return the same `Artifact` with `files_metadata` (`is_dir`, `size_bytes`, `entry_point`) from the latest version; the update API no longer returns `UpdatedArtifact`. Artifacts now store their latest version's files metadata (replacing `latest_entry_point`, backfilled by a migration), and `is_dir` defaults to false when missing. `S3_CONFIG` credentials now also need `s3:GetObject`.
- 7bd6886: Start the 0.189.0 release candidate line.
- e15b095: Rename the `not_configured` status to `not_supported` for `artifacts` and `auto_model_routing` in the get-capabilities response.
- d3aff18: Auto routing clusters cover more models (16 to 47) and place them consistently. Each pair of model and effort is in one category, models of a family are listed alike, premium models only serve the categories their price fits, and Sonnet is no longer offered `frontier`. Opus 4.x, GPT-5.x, `gpt-6-sol` and older Sonnet and Gemini Flash models now route.
  Auto needs at least 3 candidate models instead of 4, for saved agents (`model.candidate_models`) and for the tenant's Auto settings (`auto_model_routing.candidate_models`).
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.

## 0.189.0-rc.1

### Patch Changes

- 0ac38fc: Expose `artifacts` on get-capabilities with the same `status` field as auto model routing. The `ARTIFACTS` env flag reports `enabled` or `not_configured`; `disabled` is reserved for an explicit configuration switch. The UI shows Artifacts chrome when that status is `enabled`.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- 4897a60: Auto model routing can only be turned on with a valid candidate model list. New tenants start with it off, the server refuses to turn it on without a valid list, and the settings switch now reveals the list with a Save button that turns Auto on together with the models.
- c2bc46b: Add `GET /api/v1/artifacts/{artifact_id}`, which returns the artifact, and `GET /api/v1/artifacts/{artifact_id}/files?path=`, which lists one directory of the latest version with `path`, `is_dir`, `s3_url` (short-lived download URL), `size_bytes` and `last_modified` (the last two null for directories). The list, session list, get and update artifact APIs now all return the same `Artifact` with `files_metadata` (`is_dir`, `size_bytes`, `entry_point`) from the latest version; the update API no longer returns `UpdatedArtifact`. Artifacts now store their latest version's files metadata (replacing `latest_entry_point`, backfilled by a migration), and `is_dir` defaults to false when missing. `S3_CONFIG` credentials now also need `s3:GetObject`.
- Start the 0.189.0 release candidate line.
- e15b095: Rename the `not_configured` status to `not_supported` for `artifacts` and `auto_model_routing` in the get-capabilities response.
- d3aff18: Auto routing clusters cover more models (16 to 47) and place them consistently. Each pair of model and effort is in one category, models of a family are listed alike, premium models only serve the categories their price fits, and Sonnet is no longer offered `frontier`. Opus 4.x, GPT-5.x, `gpt-6-sol` and older Sonnet and Gemini Flash models now route.
  Auto needs at least 3 candidate models instead of 4, for saved agents (`model.candidate_models`) and for the tenant's Auto settings (`auto_model_routing.candidate_models`).
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.

## 0.187.0

### Patch Changes

- e4fd3d4: Regenerate SDK from updated OpenAPI spec.
- bf0fa02: The agent spec `model` is now `{ type: "fixed", name, params? }` or `{ type: "auto", candidate_models }` (4 to 10 models).
  A migration rewrites saved agents and inline sessions. Requests without `type` still work.
- 5fa1a8f: Add `POST /api/v1/artifacts/{artifact_id}/update` to rename the caller's artifacts. The SDK gains `artifacts.update`.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- b636956: Regenerate the TypeScript and Python SDKs after the Fern core/generator bump (schema validation fixes; Python distribution name `trueforge-sdk`).
- e5ae93c: Remove the `created_by_session_id` filter from the list artifacts API, and trim each listed artifact to `id`, `name`, `created_by_subject`, `created_at` and `updated_at`.
- a83cfd8: `GET /api/v1/models` now reports `properties.auto_routing` for each model: whether the model supports Auto routing, then the categories it serves and whether it is in the Auto candidate list, or why it is unsupported. It also always returns `canonical_model`, `null` when unknown. The read shape is the new `ResolvedModelProperties`; `ModelProperties` is unchanged.
- b0742ee: Add `GET /api/v1/sessions/{session_id}/artifacts` to list the artifacts that have a version created in a session.
- 62aae0c: Start the 0.187.0 release candidate line.
- 80803da: Revert the internal `POST /api/internal/sessions/{session_id}/turns` endpoint and the `service` session source arm. Keep `getSessionById` for service-key assume-user turn flows.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.
- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- 8732a95: Persist the model each subagent runs on, including the effort returned with it, so a rebuilt subagent resumes on both. A subagent on a different model from its parent runs on that model's own defaults instead of the parent's params. `AgentDefinition` no longer carries the model; it's a separate `AgentModel`.

## 0.187.0-rc.2

### Patch Changes

- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.

## 0.187.0-rc.1

### Patch Changes

- e4fd3d4: Regenerate SDK from updated OpenAPI spec.
- bf0fa02: The agent spec `model` is now `{ type: "fixed", name, params? }` or `{ type: "auto", candidate_models }` (4 to 10 models).
  A migration rewrites saved agents and inline sessions. Requests without `type` still work.
- 5fa1a8f: Add `POST /api/v1/artifacts/{artifact_id}/update` to rename the caller's artifacts. The SDK gains `artifacts.update`.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- b636956: Regenerate the TypeScript and Python SDKs after the Fern core/generator bump (schema validation fixes; Python distribution name `trueforge-sdk`).
- e5ae93c: Remove the `created_by_session_id` filter from the list artifacts API, and trim each listed artifact to `id`, `name`, `created_by_subject`, `created_at` and `updated_at`.
- a83cfd8: `GET /api/v1/models` now reports `properties.auto_routing` for each model: whether the model supports Auto routing, then the categories it serves and whether it is in the Auto candidate list, or why it is unsupported. It also always returns `canonical_model`, `null` when unknown. The read shape is the new `ResolvedModelProperties`; `ModelProperties` is unchanged.
- b0742ee: Add `GET /api/v1/sessions/{session_id}/artifacts` to list the artifacts that have a version created in a session.
- Start the 0.187.0 release candidate line.
- 80803da: Revert the internal `POST /api/internal/sessions/{session_id}/turns` endpoint and the `service` session source arm. Keep `getSessionById` for service-key assume-user turn flows.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.
- 8732a95: Persist the model each subagent runs on, including the effort returned with it, so a rebuilt subagent resumes on both. A subagent on a different model from its parent runs on that model's own defaults instead of the parent's params. `AgentDefinition` no longer carries the model; it's a separate `AgentModel`.
## 0.186.0

### Patch Changes

- a80ed4a: Regenerate the TypeScript and Python SDKs after the Fern core/generator bump (schema validation fixes; Python distribution name `trueforge-sdk`).

## 0.186.0-rc.1

### Patch Changes

- a80ed4a: Regenerate the TypeScript and Python SDKs after the Fern core/generator bump (schema validation fixes; Python distribution name `trueforge-sdk`).

## 0.185.0

### Patch Changes

- 5714397: Add a Memory toggle to the agent builder, shown once the tenant has a memory provider. In OSS, admins configure Zep in Settings → Memory (`/api/v1/settings/memory-providers`); in TrueFoundry mode it comes from `TRUEFOUNDRY_MEMORY_*` env. A tenant-wide memory switch, off by default, gates memory in chats, ingestion, and agent specs.
- 475c0c2: Add POST `/api/internal/sessions/{session_id}/turns` (service API key): non-streaming body, getSessionById, requires external_id + non-null source (skips memory ingest), SessionSource `service` arm.
- 1998de5: Turns now pause, instead of finishing, while waiting for user input such as tool approvals, questions, or MCP authentication. The same turn resumes once every required interaction is answered. Clients send those answers as events on the paused turn and can reconnect to its event stream at any point.
  
  - While a turn is paused, its cost and time so far stay visible. Time spent waiting on the user does not count. Cancelling a paused turn still shows its final cost and time.
  - Conversations that were already waiting on the user stay waiting after upgrade, with the same cost, time, and status.
  - The chat shows a waiting notice instead of a running indicator while a turn is paused or cannot continue.
  - A conversation is saved to memory only after it finishes, not while it is waiting on the user.
  - Creating a turn requires a user message. Omitting `input` or sending an empty message is rejected.
  - Sending a new message while a sub-agent is waiting runs that message, instead of leaving the turn stuck.
  - A conversation paused longer than the memory window is still saved once it finishes.
  - An old `pause_timeout_ms` memory setting is ignored, instead of stopping startup.
  
  Breaking changes for package consumers:
  
  - `@truefoundry/trueforge-assistant-ui-runtime`: `useTrueForgeResumeMcpAuth` is renamed to `useTrueForgeContinueMcpAuth`, and `findCurrentPausedAssistantMessage` to `findPausedAssistantMessage`. `collectRequiredActionInputs`, `collectApprovalInputs`, `toTrueForgeApprovalInputs`, `collectResponseInputs`, and `TOOL_RESPONSE_THREAD_ID_CUSTOM_KEY` are removed; answer approvals and questions with `useTrueForgeRespondToToolApproval` and `useTrueForgeRespondToToolResponse` instead.
  - Custom chat servers must implement `sendTurnEvents` to deliver answers to a paused turn. `CreateTurnRequest.input` is required.
  - `@truefoundry/trueforge-ui`: `ToolApprovalContainer` takes `approvalId` and `onRespond` instead of `options` and `onSelectOption`.
- 8ef66cc: Replace the session sharing capability's enabled flag with required tenant or subject granularity across the API and UI contracts, and use subject granularity to enable user invitations.

## 0.185.0-rc.1

### Patch Changes

- 5714397: Add a Memory toggle to the agent builder, shown once the tenant has a memory provider. In OSS, admins configure Zep in Settings → Memory (`/api/v1/settings/memory-providers`); in TrueFoundry mode it comes from `TRUEFOUNDRY_MEMORY_*` env. A tenant-wide memory switch, off by default, gates memory in chats, ingestion, and agent specs.
- 475c0c2: Add POST `/api/internal/sessions/{session_id}/turns` (service API key): non-streaming body, getSessionById, requires external_id + non-null source (skips memory ingest), SessionSource `service` arm.
- 1998de5: Turns now pause, instead of finishing, while waiting for user input such as tool approvals, questions, or MCP authentication. The same turn resumes once every required interaction is answered. Clients send those answers as events on the paused turn and can reconnect to its event stream at any point.
  
  - While a turn is paused, its cost and time so far stay visible. Time spent waiting on the user does not count. Cancelling a paused turn still shows its final cost and time.
  - Conversations that were already waiting on the user stay waiting after upgrade, with the same cost, time, and status.
  - The chat shows a waiting notice instead of a running indicator while a turn is paused or cannot continue.
  - A conversation is saved to memory only after it finishes, not while it is waiting on the user.
  - Creating a turn requires a user message. Omitting `input` or sending an empty message is rejected.
  - Sending a new message while a sub-agent is waiting runs that message, instead of leaving the turn stuck.
  - A conversation paused longer than the memory window is still saved once it finishes.
  - An old `pause_timeout_ms` memory setting is ignored, instead of stopping startup.
  
  Breaking changes for package consumers:
  
  - `@truefoundry/trueforge-assistant-ui-runtime`: `useTrueForgeResumeMcpAuth` is renamed to `useTrueForgeContinueMcpAuth`, and `findCurrentPausedAssistantMessage` to `findPausedAssistantMessage`. `collectRequiredActionInputs`, `collectApprovalInputs`, `toTrueForgeApprovalInputs`, `collectResponseInputs`, and `TOOL_RESPONSE_THREAD_ID_CUSTOM_KEY` are removed; answer approvals and questions with `useTrueForgeRespondToToolApproval` and `useTrueForgeRespondToToolResponse` instead.
  - Custom chat servers must implement `sendTurnEvents` to deliver answers to a paused turn. `CreateTurnRequest.input` is required.
  - `@truefoundry/trueforge-ui`: `ToolApprovalContainer` takes `approvalId` and `onRespond` instead of `options` and `onSelectOption`.
- 8ef66cc: Replace the session sharing capability's enabled flag with required tenant or subject granularity across the API and UI contracts, and use subject granularity to enable user invitations.

## 0.184.0

### Patch Changes

- f3998c9: Gate Environments chrome and CRUD on provider env support: hide UI and return 422 when the shared sandbox has no snapshot/env concept. Capabilities expose `sandbox.environments.enabled` for that gate.
- 1b30b71: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.

## 0.184.0-rc.1

### Patch Changes

- f3998c9: Gate Environments chrome and CRUD on provider env support: hide UI and return 422 when the shared sandbox has no snapshot/env concept. Capabilities expose `sandbox.environments.enabled` for that gate.
- 1b30b71: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.

## 0.183.0

### Patch Changes

- 61872ac: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.

## 0.183.0-rc.1

### Patch Changes

- 61872ac: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.

## 0.182.0

### Patch Changes

- cf786ee: Enable Fern `outputEsm` so the SDK package is `"type": "module"` and `trueforge-dev` star re-exports resolve for workspace ESM importers.

## 0.182.0-rc.1

### Patch Changes

- cf786ee: Enable Fern `outputEsm` so the SDK package is `"type": "module"` and `trueforge-dev` star re-exports resolve for workspace ESM importers.

## 0.181.0

### Patch Changes

- 5bb093e: Regenerate SDK from updated OpenAPI spec.
- 90c7b1c: Unify admin checks with `hasAdminRole` (tenant-admin in TrueFoundry) and gate sandbox environment create to admins while allowing the creator or an admin to update or delete. Expose schedule and sandbox environment `MANAGE`/`DELETE` (and tenant `sandbox_environment` `CREATE`) via list-permissions so the UI matches the API; settings access remains disabled in TrueFoundry via `canAccessSettings`.

## 0.181.0-rc.1

### Patch Changes

- 5bb093e: Regenerate SDK from updated OpenAPI spec.
- 90c7b1c: Unify admin checks with `hasAdminRole` (tenant-admin in TrueFoundry) and gate sandbox environment create to admins while allowing the creator or an admin to update or delete. Expose schedule and sandbox environment `MANAGE`/`DELETE` (and tenant `sandbox_environment` `CREATE`) via list-permissions so the UI matches the API; settings access remains disabled in TrueFoundry via `canAccessSettings`.

## 0.180.0

No changes in this release.

## 0.179.0

### Patch Changes

- 694a572: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.

## 0.179.0-rc.1

### Patch Changes

- 694a572: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.

## 0.178.0

### Patch Changes

- 8c24138: Regenerate SDK from updated OpenAPI spec.
- 9bb142d: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.

## 0.178.0-rc.2

### Patch Changes

- 9bb142d: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.

## 0.178.0-rc.1

### Patch Changes

- 8c24138: Regenerate SDK from updated OpenAPI spec.

## 0.177.0

### Patch Changes

- 5b7abb6: Regenerate SDK from updated OpenAPI spec.

## 0.177.0-rc.1

### Patch Changes

- 5b7abb6: Regenerate SDK from updated OpenAPI spec.

## 0.2.1

### Patch Changes

- 829ac6e: Regenerate SDK from updated OpenAPI spec.
- 829ac6e: Regenerate SDK from updated OpenAPI spec.
- 829ac6e: Regenerate SDK from updated OpenAPI spec.
- 33cbe52: Default MCP tool approval to `@write` and `@destructive` again. Unlabeled tools still run without a pause unless named or covered by `@all`.
- 829ac6e: Regenerate SDK from updated OpenAPI spec.

## [0.2.0] - 2026-09-18

## 0.2.1-rc.0

### Patch Changes

- 829ac6e: Regenerate SDK from updated OpenAPI spec.

## [0.2.0-rc.9] - 2026-09-17

## 0.2.0

### Minor Changes

- 74eae6c: Remove pagination from list MCP servers across the API, SDK, and UI; return and search the complete configured MCP catalog client-side.

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 2dcb3a0: Add `created_by_me` to list sessions and list schedules so callers can restrict results to resources they created (excluding managed-agent visibility).
- a000b47: List sessions accepts `metadata[key]=value` query params (OpenAPI deepObject) for exact metadata containment filtering. Bare JSON-string `metadata` query params are rejected. Metadata keys are limited to 32 characters and cannot include `[]` or whitespace so they do not collide with the bracket query form.
- 9501536: [truefoundry] Make MCPServerManifest a type-discriminated oneOf of RemoteMCPServerManifest and TrueFoundryMCPServerManifest.
- 0ec8dc6: Omit session `total_cost_in_usd` when cost is unavailable (instead of defaulting to 0), matching turn metrics.
- dc2151f: Paginate `GET /api/v1/agents` with `limit` / `page_token` and a `pagination` envelope; optional `agent_name` filters by case-insensitive substring. Agents library uses rows-per-page and prev/next against the token-paginated API. Schedule create and the schedules listing agent filter use a searchable agent combobox backed by the same filtered list API.
- 134dcb9: Python SDK `is_event_delta` / `merge_event_delta` (PyPI version locksteps with this package on Version Packages).
- 52987a7: Add `internal.agents.getCodeSnippets` API under the new SDK `internal` namespace.
- 38ce068: Add tenant-unique optional session `external_id`, `Sessions.getOrCreateByExternalId`, and an idempotent `POST /internal/sessions/get-or-create-by-external-id` endpoint and SDK method.
- b654052: Add caller-owned session `metadata` (`Record<string, string>` with size limits) on create, update, and read. Persist as a new `session.metadata` jsonb column; leave session `custom` unchanged.
- 11865b4: Add optional session `source`. Persist as nullable JSONB with a list filter index; expose on session responses and list via `source_type` / `source_id`. Schedule dispatch sets source on create; public create/update do not accept it.
- 4c1260e: [truefoundry] Wire TrueFoundry MCP authorize, status, and delete through ServiceFoundry; stub list auth_status; gate oauth2 invoke mid-turn with authRequired; paginate MCP server lists. UI treats SFY consent `code`/`error` on the FE landing like local DCR success/failure.
- 44f9cbe: [truefoundry] TrueFoundry mode: env-backed Daytona | truefoundry sandbox via TRUEFOUNDRY_SANDBOX_* (static SETTINGS JSON). Settings OpenAPI stays Daytona-only (`SandboxProviderManifest`); truefoundry is store-internal (`StoredSandboxProviderManifest`).
- f175245: [truefoundry] Add TrueFoundry-managed MCP list/get (SFY registry, gateway proxy URL, create/update 424).

## [0.2.0-rc.8] - 2026-09-15

## 0.2.0-rc.9

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.

## [0.2.0-rc.7] - 2026-09-14

## 0.2.0-rc.8

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.
- 134dcb9: Python SDK `is_event_delta` / `merge_event_delta` (PyPI version locksteps with this package on Version Packages).

## [0.2.0-rc.6] - 2026-09-14

## 0.2.0-rc.7

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.

## [0.2.0-rc.5] - 2026-09-11

## 0.2.0-rc.6

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.

## [0.2.0-rc.4] - 2026-09-11

## 0.2.0-rc.5

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.
- 9501536: [truefoundry] Make MCPServerManifest a type-discriminated oneOf of RemoteMCPServerManifest and TrueFoundryMCPServerManifest.
- dc2151f: Paginate `GET /api/v1/agents` with `limit` / `page_token` and a `pagination` envelope; optional `agent_name` filters by case-insensitive substring. Agents library uses rows-per-page and prev/next against the token-paginated API. Schedule create and the schedules listing agent filter use a searchable agent combobox backed by the same filtered list API.

## [0.2.0-rc.3] - 2026-09-10

## 0.2.0-rc.4

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.

## [0.1.4-rc.2] - 2026-09-08

## 0.2.0-rc.3

### Minor Changes

- 74eae6c: Remove pagination from list MCP servers across the API, SDK, and UI; return and search the complete configured MCP catalog client-side.

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 44f9cbe: [truefoundry] TrueFoundry mode: env-backed Daytona | truefoundry sandbox via TRUEFOUNDRY_SANDBOX_* (static SETTINGS JSON). Settings OpenAPI stays Daytona-only (`SandboxProviderManifest`); truefoundry is store-internal (`StoredSandboxProviderManifest`).

## [0.1.4-rc.1] - 2026-09-07

## 0.1.4-rc.2

### Patch Changes

- a000b47: List sessions accepts `metadata[key]=value` query params (OpenAPI deepObject) for exact metadata containment filtering. Bare JSON-string `metadata` query params are rejected. Metadata keys are limited to 32 characters and cannot include `[]` or whitespace so they do not collide with the bracket query form.
- 0ec8dc6: Omit session `total_cost_in_usd` when cost is unavailable (instead of defaulting to 0), matching turn metrics.
- 11865b4: Add optional session `source`. Persist as nullable JSONB with a list filter index; expose on session responses and list via `source_type` / `source_id`. Schedule dispatch sets source on create; public create/update do not accept it.

## [0.1.4-rc.0] - 2026-08-27

## 0.1.4-rc.1

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.
- 648273b: Regenerate SDK from updated OpenAPI spec.
- 2dcb3a0: Add `created_by_me` to list sessions and list schedules so callers can restrict results to resources they created (excluding managed-agent visibility).
- 52987a7: Add `internal.agents.getCodeSnippets` API under the new SDK `internal` namespace.
- 38ce068: Add tenant-unique optional session `external_id`, `Sessions.getOrCreateByExternalId`, and an idempotent `POST /internal/sessions/get-or-create-by-external-id` endpoint and SDK method.
- b654052: Add caller-owned session `metadata` (`Record<string, string>` with size limits) on create, update, and read. Persist as a new `session.metadata` jsonb column; leave session `custom` unchanged.
- 4c1260e: [truefoundry] Wire TrueFoundry MCP authorize, status, and delete through ServiceFoundry; stub list auth_status; gate oauth2 invoke mid-turn with authRequired; paginate MCP server lists. UI treats SFY consent `code`/`error` on the FE landing like local DCR success/failure.
- f175245: [truefoundry] Add TrueFoundry-managed MCP list/get (SFY registry, gateway proxy URL, create/update 424).

## [0.1.3] - 2026-08-19

## 0.1.4-rc.0

### Patch Changes

- 648273b: Regenerate SDK from updated OpenAPI spec.

## [0.1.3-rc.0] - 2026-08-19

## 0.1.3

### Patch Changes

- cc49d4a: Regenerate SDK from updated OpenAPI spec.

## [0.1.2] - 2026-08-18

## 0.1.3-rc.0

### Patch Changes

- cc49d4a: Regenerate SDK from updated OpenAPI spec.

## [0.1.1] - 2026-08-17

## 0.1.2

### Patch Changes

- 3113aa4: Regenerate SDK from updated OpenAPI spec.
- 45dc6cd: Replace MCP authorize `redirect_url` with a same-origin `return_to` path to prevent open redirects after OAuth.

## [0.1.0] - 2026-08-16

## 0.1.1

### Patch Changes

- 5100c59: Regenerate SDK from updated OpenAPI spec.

## [0.1.0-rc.1] - 2026-08-14

## 0.1.0

### Minor Changes

- b56c003: Initial 0.1.0-rc.1 prerelease of all public packages.

### Patch Changes

- e9bf976: Wrap settings MCP, skills, model-provider, and sandbox create/put bodies as `{ manifest }`. List/get items nest the stored document (`name` plus `manifest`, plus derived fields). Create returns 201. Chat lists and catalogs stay flat. Adapter catalogs follow the new SDK shapes.

## [0.1.0-rc.0] - 2026-08-13

## 0.1.0-rc.1

### Patch Changes

- e9bf976: Wrap settings MCP, skills, model-provider, and sandbox create/put bodies as `{ manifest }`. List/get items nest the stored document (`name` plus `manifest`, plus derived fields). Create returns 201. Chat lists and catalogs stay flat. Adapter catalogs follow the new SDK shapes.

# @truefoundry/trueforge-sdk

## 0.1.0-rc.0

### Minor Changes

- b56c003: Initial 0.1.0-rc.1 prerelease of all public packages.
