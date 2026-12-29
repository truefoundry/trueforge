# @truefoundry/trueforge-core

## 0.191.1

### Patch Changes

- 30b3d6b: Security: refresh the lockfile so `axios` resolves to 1.23.0 (GHSA-6746-99mh-37fc) and every `zod` 4.x copy resolves to 4.6.7 (GHSA-mrhx-c7xc-m3w5). No manifest changes.

## 0.191.0

### Patch Changes

- 2b30517: Add `DELETE /api/v1/artifacts/{artifact_id}` to delete an artifact with its versions, stored files and access grants. Only the artifact's creator or a manager may delete it. `IObjectStore` gains `deleteObjects`.
- 7d08b4d: Budget the decision model's input at 60% of its context window, and fix middle truncation of very small budgets, so routing no longer sends requests that exceed the decision model's context.
- 3694e62: `push_artifact` tells the Agent that a new artifact is private until the user shares it. The artifacts instruction and all artifact tool descriptions are shorter and drop their examples.
- cd06730: Upgrade the Daytona sandbox SDK (`@daytona/sdk`) to 0.240.0 and align its OpenTelemetry and AWS S3 dependencies with it. Daytona now shares the server's OpenTelemetry API instance, so its traces and metrics use the same meter and tracer, and the S3 client satisfies the peer range of `@aws-sdk/lib-storage`.
- 00b2228: Failed artifact uploads and downloads in the sandbox are now logged, and every object store failure is logged with `Object store error`.
- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.

  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.

- b25f014: Channels: `status` moves from the Slack manifest to the channel, and the Slack manifest gains `self_subscribe` (default `false`), which subscribes to responses on threads started by the agent.
- c3e7ebd: Code Mode approvals are always on: a script that calls an approval-gated tool waits for the user's decision instead of being refused. The `CODE_MODE_APPROVALS_ENABLED` flag is removed, and `Sandbox` no longer takes `codeModeApprovalsEnabled`.
- 2fb301d: Security: refresh engine.io-client to 6.6.9 (via @daytona/sdk), which pulls ws >= 8.23.0 and fixes a High advisory.
- 595b611: Model calls to non-TrueFoundry providers now carry `x-tfg-session-id`, `x-tfg-turn-id`, `x-tfg-thread-id` and, for saved agents, `x-tfg-agent-id`, so a gateway can group a session's calls and tell sub-agent calls apart. The headers are taken from the call's `tfg.*` tags; other tags, including the agent name, are not sent as headers. TrueFoundry calls are unchanged and keep getting the ids in `x-tfy-metadata`.
- fcd9c55: Refuse to run a resumed MCP tool call when its server or tool now resolves to a different destination than the one it was recorded for.
- 2602547: Security: bump `hono` to 4.13.16, `vite` to 6.4.6 and `ws` to 8.23.3 (npm-security dependency group).
- 0908261: Start the 0.191.0 release candidate line.
- cd06730: Require Node.js 24 or newer (`engines.node` is now `>=24`). Container images and CI already run on Node 24.
- b7efa62: Retry HTTP 529 (Anthropic overloaded_error) on model and outbound requests like other not-processed statuses.
- 20c5b65: Slack channels post: every turn of an agent with a Slack channel gets channel tools, including `list_destinations` and `start_thread` to start a new thread that the session then follows. The Slack app needs the `channels:read` and `groups:read` scopes to list where it can post.
- 8efa1fc: Slack channels reply: a turn started from Slack gets channel tools to reply in, react to and read the Slack threads its session follows.

## 0.191.0-rc.3

### Patch Changes

- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.

  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.

## 0.191.0-rc.2

### Patch Changes

- 00b2228: Failed artifact uploads and downloads in the sandbox are now logged, and every object store failure is logged with `Object store error`.

## 0.191.0-rc.1

### Patch Changes

- 2b30517: Add `DELETE /api/v1/artifacts/{artifact_id}` to delete an artifact with its versions, stored files and access grants. Only the artifact's creator or a manager may delete it. `IObjectStore` gains `deleteObjects`.
- 7d08b4d: Budget the decision model's input at 60% of its context window, and fix middle truncation of very small budgets, so routing no longer sends requests that exceed the decision model's context.
- 3694e62: `push_artifact` tells the Agent that a new artifact is private until the user shares it. The artifacts instruction and all artifact tool descriptions are shorter and drop their examples.
- cd06730: Upgrade the Daytona sandbox SDK (`@daytona/sdk`) to 0.240.0 and align its OpenTelemetry and AWS S3 dependencies with it. Daytona now shares the server's OpenTelemetry API instance, so its traces and metrics use the same meter and tracer, and the S3 client satisfies the peer range of `@aws-sdk/lib-storage`.
- b25f014: Channels: `status` moves from the Slack manifest to the channel, and the Slack manifest gains `self_subscribe` (default `false`), which subscribes to responses on threads started by the agent.
- c3e7ebd: Code Mode approvals are always on: a script that calls an approval-gated tool waits for the user's decision instead of being refused. The `CODE_MODE_APPROVALS_ENABLED` flag is removed, and `Sandbox` no longer takes `codeModeApprovalsEnabled`.
- 2fb301d: Security: refresh engine.io-client to 6.6.9 (via @daytona/sdk), which pulls ws >= 8.23.0 and fixes a High advisory.
- 595b611: Model calls to non-TrueFoundry providers now carry `x-tfg-session-id`, `x-tfg-turn-id`, `x-tfg-thread-id` and, for saved agents, `x-tfg-agent-id`, so a gateway can group a session's calls and tell sub-agent calls apart. The headers are taken from the call's `tfg.*` tags; other tags, including the agent name, are not sent as headers. TrueFoundry calls are unchanged and keep getting the ids in `x-tfy-metadata`.
- fcd9c55: Refuse to run a resumed MCP tool call when its server or tool now resolves to a different destination than the one it was recorded for.
- 2602547: Security: bump `hono` to 4.13.16, `vite` to 6.4.6 and `ws` to 8.23.3 (npm-security dependency group).
- Start the 0.191.0 release candidate line.
- cd06730: Require Node.js 24 or newer (`engines.node` is now `>=24`). Container images and CI already run on Node 24.
- b7efa62: Retry HTTP 529 (Anthropic overloaded_error) on model and outbound requests like other not-processed statuses.
- 20c5b65: Slack channels post: every turn of an agent with a Slack channel gets channel tools, including `list_destinations` and `start_thread` to start a new thread that the session then follows. The Slack app needs the `channels:read` and `groups:read` scopes to list where it can post.
- 8efa1fc: Slack channels reply: a turn started from Slack gets channel tools to reply in, react to and read the Slack threads its session follows.

## 0.190.0

### Patch Changes

- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 5ee1b1d: Add `config.artifacts.enabled` to the agent spec (default `false`, requires the sandbox); when on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`. Capabilities report artifacts as `disabled` when the feature flag is on but no sandbox is available.
- 563706b: Show calls made by a Code Mode script one level below the sandbox card that ran them, and add metrics for Code Mode approval wait time, pending approvals, refused calls, and dispatch failures.
- 048903e: Retry the Code Mode NATS connect for about 16 seconds (15 attempts, 1s apart, 3s per attempt) instead of 3 attempts over 0.75s. A sandbox that just started or resumed serves exec before its NATS listener is up, and the preview proxy answers 502 until then, which made Code Mode fail the turn with "NATS bridge setup failed".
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

- dff0eec: When Auto routing switches a thread to a model whose context window cannot hold the conversation, the context is now compacted on the previous model before the switch, instead of failing the summary call on the smaller model.
- 024d5f4: Handle Daytona sandbox states explicitly when resuming: call `recover()` only for recoverable `error` sandboxes, delete and throw `SandboxNotAvailableError` for unrecoverable `error` and `destroying`/`destroyed` sandboxes so callers recreate them, wait via `waitUntilStarted()` for in-progress starts, call `start()` for `stopped`/`paused`/`archived` sandboxes, and fail fast on `build_failed` and other non-resumable states.
- c67b6e4: Emit resolved MCP tool info for deferred `call_tool` invocations on their finish stream delta and persist the resolved tool info on the final `model.message` event.
- 899fc38: A tool approved for the session, or for a number of minutes, now keeps that approval across later turns. When an MCP server first connected while running a tool, it recorded that connection without the tool's stored approval policies, which erased them from the session and made the next turn ask for approval again. This hit servers reached through deferred tool loading, where the tools are discovered on demand rather than preloaded.
- 53e8b53: Security: refresh body-parser, cross-spawn, follow-redirects, node-forge and tar in the lockfile (pnpm up) and bump the direct ws dependency, fixing Critical/High advisories in the server image.
- e126450: Auto model routing keeps only the offered categories, with scores between 0 and 1, from a decision model's response before recording it in session events.
- 3368627: `pull_artifact` now writes to one sandbox directory per artifact, replacing the previous pull only after every file downloads, and is limited to 10 pulls per turn.
- c6d548d: Clarify in the `push_artifact` tool description that it must be called only after sandbox file creation or modification completes, never in parallel.
- 3e208c4: Start the 0.190.0 release candidate line.
- 1105244: Move model request options and outbound header building out of the LLM client files so LLM and decision models share one owner.
- abdb45c: `server_name` on built-in tool info is optional, so tool calls saved before it was added still validate. New tool calls always include it.
- 6cc7e81: Built-in tool calls now always include the name of the server that provides them.
- a0d68aa: Tool info accepts `trueforge-system` as an alias of `truefoundry-system` for built-in tools. The server continues emitting `truefoundry-system`, and the UI runtime treats both as the same type.
- f368cf0: Add the `update_artifact` tool to rename an artifact, returning it like the update artifact API. `push_artifact` now takes a file or directory `path` (`entry_point` is optional for a single file) and no longer returns a URL. The artifacts instructions tell the Agent to pull earlier work before editing it and to push files only when the user asks to save, keep, share, publish or export them, or to change an artifact, in any words (the user need not say "artifact"); a rename renames both the artifact and the file it names. A push path containing a symlink is rejected.
- c5ed857: MCP tools/list pagination now fails once a listing exceeds aggregate page, item, or byte caps instead of walking fresh cursors indefinitely. The byte cap counts each full response, including fields such as `_meta` that the harness does not keep.

## 0.190.0-rc.1

### Patch Changes

- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 5ee1b1d: Add `config.artifacts.enabled` to the agent spec (default `false`, requires the sandbox); when on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`. Capabilities report artifacts as `disabled` when the feature flag is on but no sandbox is available.
- 563706b: Show calls made by a Code Mode script one level below the sandbox card that ran them, and add metrics for Code Mode approval wait time, pending approvals, refused calls, and dispatch failures.
- 048903e: Retry the Code Mode NATS connect for about 16 seconds (15 attempts, 1s apart, 3s per attempt) instead of 3 attempts over 0.75s. A sandbox that just started or resumed serves exec before its NATS listener is up, and the preview proxy answers 502 until then, which made Code Mode fail the turn with "NATS bridge setup failed".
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

- dff0eec: When Auto routing switches a thread to a model whose context window cannot hold the conversation, the context is now compacted on the previous model before the switch, instead of failing the summary call on the smaller model.
- 024d5f4: Handle Daytona sandbox states explicitly when resuming: call `recover()` only for recoverable `error` sandboxes, delete and throw `SandboxNotAvailableError` for unrecoverable `error` and `destroying`/`destroyed` sandboxes so callers recreate them, wait via `waitUntilStarted()` for in-progress starts, call `start()` for `stopped`/`paused`/`archived` sandboxes, and fail fast on `build_failed` and other non-resumable states.
- c67b6e4: Emit resolved MCP tool info for deferred `call_tool` invocations on their finish stream delta and persist the resolved tool info on the final `model.message` event.
- 899fc38: A tool approved for the session, or for a number of minutes, now keeps that approval across later turns. When an MCP server first connected while running a tool, it recorded that connection without the tool's stored approval policies, which erased them from the session and made the next turn ask for approval again. This hit servers reached through deferred tool loading, where the tools are discovered on demand rather than preloaded.
- 53e8b53: Security: refresh body-parser, cross-spawn, follow-redirects, node-forge and tar in the lockfile (pnpm up) and bump the direct ws dependency, fixing Critical/High advisories in the server image.
- e126450: Auto model routing keeps only the offered categories, with scores between 0 and 1, from a decision model's response before recording it in session events.
- 3368627: `pull_artifact` now writes to one sandbox directory per artifact, replacing the previous pull only after every file downloads, and is limited to 10 pulls per turn.
- c6d548d: Clarify in the `push_artifact` tool description that it must be called only after sandbox file creation or modification completes, never in parallel.
- Start the 0.190.0 release candidate line.
- 1105244: Move model request options and outbound header building out of the LLM client files so LLM and decision models share one owner.
- abdb45c: `server_name` on built-in tool info is optional, so tool calls saved before it was added still validate. New tool calls always include it.
- 6cc7e81: Built-in tool calls now always include the name of the server that provides them.
- a0d68aa: Tool info accepts `trueforge-system` as an alias of `truefoundry-system` for built-in tools. The server continues emitting `truefoundry-system`, and the UI runtime treats both as the same type.
- f368cf0: Add the `update_artifact` tool to rename an artifact, returning it like the update artifact API. `push_artifact` now takes a file or directory `path` (`entry_point` is optional for a single file) and no longer returns a URL. The artifacts instructions tell the Agent to pull earlier work before editing it and to push files only when the user asks to save, keep, share, publish or export them, or to change an artifact, in any words (the user need not say "artifact"); a rename renames both the artifact and the file it names. A push path containing a symlink is rejected.
- c5ed857: MCP tools/list pagination now fails once a listing exceeds aggregate page, item, or byte caps instead of walking fresh cursors indefinitely. The byte cap counts each full response, including fields such as `_meta` that the harness does not keep.

## 0.189.0

### Patch Changes

- 2e60e78: `push_artifact` records whether an artifact version is a directory (`is_dir`) in its files metadata.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- dde5601: Auto mode moves the root thread to a lower category only when the decision model is confident. Routing prompts are configurable through `TRUEFOUNDRY_MODEL_ROUTING`.
- c2bc46b: Add `GET /api/v1/artifacts/{artifact_id}`, which returns the artifact, and `GET /api/v1/artifacts/{artifact_id}/files?path=`, which lists one directory of the latest version with `path`, `is_dir`, `s3_url` (short-lived download URL), `size_bytes` and `last_modified` (the last two null for directories). The list, session list, get and update artifact APIs now all return the same `Artifact` with `files_metadata` (`is_dir`, `size_bytes`, `entry_point`) from the latest version; the update API no longer returns `UpdatedArtifact`. Artifacts now store their latest version's files metadata (replacing `latest_entry_point`, backfilled by a migration), and `is_dir` defaults to false when missing. `S3_CONFIG` credentials now also need `s3:GetObject`.
- 7b47961: Add the `list_artifacts` tool: lists artifacts the Agent can pull, most recently updated first, one page at a time, with their files metadata.
- 948405d: Approving a tool for 10 minutes, or for the session, now records a user.tool_approval for each call already waiting. Later calls allowed by that policy do not record another one.
- d73e56e: Add the `pull_artifact` tool: downloads the latest files of an artifact into the sandbox from S3 with presigned URLs passed only through the exec env, into a fresh `artifacts/downloads/{artifact_id}/{pull_id}` directory.
- aa8caec: Add the `push_artifact` tool (per-tenant `ARTIFACTS` setting; needs `S3_CONFIG`, non-standalone only): checks a sandbox directory against the limits, uploads it to S3 from the sandbox with presigned URLs, verifies it and records a new artifact version.
- c8c0e54: Add the `push_artifact` tool (per-tenant `ARTIFACTS` setting; needs `S3_CONFIG`, non-standalone only): checks a sandbox directory against the limits, uploads it to S3 from the sandbox with presigned URLs, verifies it and records a new artifact version.
- 7bd6886: Start the 0.189.0 release candidate line.
- d3aff18: Auto routing clusters cover more models (16 to 47) and place them consistently. Each pair of model and effort is in one category, models of a family are listed alike, premium models only serve the categories their price fits, and Sonnet is no longer offered `frontier`. Opus 4.x, GPT-5.x, `gpt-6-sol` and older Sonnet and Gemini Flash models now route.
  Auto needs at least 3 candidate models instead of 4, for saved agents (`model.candidate_models`) and for the tenant's Auto settings (`auto_model_routing.candidate_models`).
- de6dbd4: Auto routing failures are now reported to Sentry: a root thread where routing picked no model, a failed decision-model call, a sub-agent that falls back to the root's model (as a warning), and a resumed auto thread with no saved model.
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- 9dc078a: Tag gateway model calls with `tfg.model_type` (`auto` or `fixed`), the same values as the agent spec's `model.type`. Routing ownership is `autoRouted`.

  Store request and response bodies for global model calls only when `TRUEFOUNDRY_GLOBAL_MODEL_LOGGING_ENABLED` is true.

- e88faf3: Model call metadata carries `tfg.usage_reason` (`session`, `compaction` or `auto_selection`) alongside `tfg.thread_id`; when `metadata` is set it must include both. Replaces the `tfg.compaction` tag. The auto-routing classifier call now keeps `tfg.model_type`, which the decision-call wrapper used to drop.

## 0.189.0-rc.1

### Patch Changes

- 2e60e78: `push_artifact` records whether an artifact version is a directory (`is_dir`) in its files metadata.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- dde5601: Auto mode moves the root thread to a lower category only when the decision model is confident. Routing prompts are configurable through `TRUEFOUNDRY_MODEL_ROUTING`.
- c2bc46b: Add `GET /api/v1/artifacts/{artifact_id}`, which returns the artifact, and `GET /api/v1/artifacts/{artifact_id}/files?path=`, which lists one directory of the latest version with `path`, `is_dir`, `s3_url` (short-lived download URL), `size_bytes` and `last_modified` (the last two null for directories). The list, session list, get and update artifact APIs now all return the same `Artifact` with `files_metadata` (`is_dir`, `size_bytes`, `entry_point`) from the latest version; the update API no longer returns `UpdatedArtifact`. Artifacts now store their latest version's files metadata (replacing `latest_entry_point`, backfilled by a migration), and `is_dir` defaults to false when missing. `S3_CONFIG` credentials now also need `s3:GetObject`.
- 7b47961: Add the `list_artifacts` tool: lists artifacts the Agent can pull, most recently updated first, one page at a time, with their files metadata.
- 948405d: Approving a tool for 10 minutes, or for the session, now records a user.tool_approval for each call already waiting. Later calls allowed by that policy do not record another one.
- d73e56e: Add the `pull_artifact` tool: downloads the latest files of an artifact into the sandbox from S3 with presigned URLs passed only through the exec env, into a fresh `artifacts/downloads/{artifact_id}/{pull_id}` directory.
- aa8caec: Add the `push_artifact` tool (per-tenant `ARTIFACTS` setting; needs `S3_CONFIG`, non-standalone only): checks a sandbox directory against the limits, uploads it to S3 from the sandbox with presigned URLs, verifies it and records a new artifact version.
- c8c0e54: Add the `push_artifact` tool (per-tenant `ARTIFACTS` setting; needs `S3_CONFIG`, non-standalone only): checks a sandbox directory against the limits, uploads it to S3 from the sandbox with presigned URLs, verifies it and records a new artifact version.
- Start the 0.189.0 release candidate line.
- d3aff18: Auto routing clusters cover more models (16 to 47) and place them consistently. Each pair of model and effort is in one category, models of a family are listed alike, premium models only serve the categories their price fits, and Sonnet is no longer offered `frontier`. Opus 4.x, GPT-5.x, `gpt-6-sol` and older Sonnet and Gemini Flash models now route.
  Auto needs at least 3 candidate models instead of 4, for saved agents (`model.candidate_models`) and for the tenant's Auto settings (`auto_model_routing.candidate_models`).
- de6dbd4: Auto routing failures are now reported to Sentry: a root thread where routing picked no model, a failed decision-model call, a sub-agent that falls back to the root's model (as a warning), and a resumed auto thread with no saved model.
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- 9dc078a: Tag gateway model calls with `tfg.model_type` (`auto` or `fixed`), the same values as the agent spec's `model.type`. Routing ownership is `autoRouted`.

  Store request and response bodies for global model calls only when `TRUEFOUNDRY_GLOBAL_MODEL_LOGGING_ENABLED` is true.

- e88faf3: Model call metadata carries `tfg.usage_reason` (`session`, `compaction` or `auto_selection`) alongside `tfg.thread_id`; when `metadata` is set it must include both. Replaces the `tfg.compaction` tag. The auto-routing classifier call now keeps `tfg.model_type`, which the decision-call wrapper used to drop.

## 0.187.0

### Patch Changes

- bf0fa02: The agent spec `model` is now `{ type: "fixed", name, params? }` or `{ type: "auto", candidate_models }` (4 to 10 models).
  A migration rewrites saved agents and inline sessions. Requests without `type` still work.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- 8d93e1c: Close remote MCP connections when a turn ends, so an SSE session does not stay open until its GET times out.
- 8487786: When Code Mode has user MCP servers, register the deferred meta tools (including system toolSets) so `get_tool_output_schema` can resolve result shapes for `preload: true` tools. A sandbox alone with only builtins does not add them.
- 4b8a354: Make the per-turn sub-agent concurrency limit configurable with `MAX_PARALLEL_SUB_AGENTS`, defaulting to 10.
- 485a1de: On Daytona, immediately recover sandboxes that are in a recoverable error state instead of only calling start().
- 18b5718: Built-in TrueForge MCP tools no longer require approval. Session approval policies do not target system tool sets yet, so write and destructive tools from this server run without pausing.
- 0a7ae41: Report cache write tokens for gateway models. The OpenAI-compatible adapter drops the cache write count, so sessions showed cache reads with no writes; the count is now recovered from the raw usage payload.
- fe41f24: Replace the AI SDK's "Response stream ended without a finish reason" wording when a provider closes
  the model stream mid-answer. The turn now fails with "Response interrupted: the model provider
  closed the stream before the response finished. Retry the request.", which describes what actually
  happened instead of reading like a harness bug.
- a83cfd8: `GET /api/v1/models` now reports `properties.auto_routing` for each model: whether the model supports Auto routing, then the categories it serves and whether it is in the Auto candidate list, or why it is unsupported. It also always returns `canonical_model`, `null` when unknown. The read shape is the new `ResolvedModelProperties`; `ModelProperties` is unchanged.
- 28b3711: The MCP headers resolver's 401 hook is `onUnauthorized` and returns consent. Omitting the hook fails the 401. An `x-tfg-mcp-headers` entry whose `Authorization` is spelled in any casing still skips DCR.
- fe199af: Tag every model call with `tfg.thread_id` in TrueFoundry gateway metadata, including context-compaction calls, so gateway traces can be grouped by thread.
- 62aae0c: Start the 0.187.0 release candidate line.
- 41ffa49: Rename the model routing categories `direct`, `fixed_steps` and `adaptive` to `basic`, `standard` and `advanced`. Each category description now stands on its own, without referring to another category. `TRUEFOUNDRY_MODEL_ROUTING` `categories` takes the new keys.
- 80803da: Revert the internal `POST /api/internal/sessions/{session_id}/turns` endpoint and the `service` session source arm. Keep `getSessionById` for service-key assume-user turn flows.
- f8ad5f0: Route the root thread when the spec model is `auto`. The spec is accepted only when model routing is on for the tenant, and it cannot carry model params. The root runs on the cheapest model and effort in the chosen cluster. If routing cannot choose one, the turn fails. A rebuilt turn resumes on the saved model and effort.
- 8e000d0: Route an auto root thread to a new `frontier` model cluster. Subagents are never offered it, and `RouteInput` now takes the `categories` the classifier may choose from. GPT-6.1 Sol and Sonnet 5.5 at `max` move from `adaptive` to `frontier`. The `fixed_steps` and `adaptive` descriptions are sharpened. `TRUEFOUNDRY_MODEL_ROUTING.categories` takes an optional `frontier`.
- 50ae5e0: Auto mode routes the root thread on the last few exchanges and their topic, not only the latest user message, and the `basic` category describes the conversation's work rather than a single request. A simple follow-up on a hard topic no longer drops the conversation to a lower category; it moves lower when simpler requests repeat, or when a new topic starts.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.
- e4fd3d4: Backfill missing `config.sandbox.environment_name` on saved agents and inline session specs that have sandbox enabled, pinning each to the tenant default environment (or `trueforge-sandbox-env` when no default is set). Docs now require the field when sandbox is enabled instead of documenting omit-as-default.
- cb4eff6: Add subagent model routing, off by default and enabled per tenant with `TRUEFOUNDRY_MODEL_ROUTING` in TrueFoundry mode. A classifier picks the task's cluster of model and effort pairs, and the subagent runs on the cheapest pair the caller has. Core adds the routing module (`createModelRouter`, which classifies with any `IDecisionModel`), `IDecisionModel` and `OpenAIDecisionModel`.
- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- 4f26e1f: Record a fixed model spec's model on the main thread in the createTurn insert, and emit `thread.switch_model` only when routing picks a different model or effort.
- c12c126: Built-in capabilities read the thread's model on each call instead of capturing it when built, and `ITurnResourceResolver` resolves a thread's model through a separate `resolveModel`; `resolveAgentDefinition` no longer takes or returns a model.
- 8732a95: Persist the model each subagent runs on, including the effort returned with it, so a rebuilt subagent resumes on both. A subagent on a different model from its parent runs on that model's own defaults instead of the parent's params. `AgentDefinition` no longer carries the model; it's a separate `AgentModel`.
- 5f25401: Built-in TrueForge MCP write and destructive tools require approval again, and "approve for this session" and timed approvals now work for them and carry over to later turns. `IToolSet` gains a required `supportsApprovals` flag, and approval policies apply to any tool set (system or user) where it is true. `AgentThread.getUserToolSets()` is replaced by `getToolSets()`.

  - The built-in TrueForge MCP now tells the agent it can attach configured MCP servers and skills to the current chat. After attaching one, the agent asks the user to send another message, because the new tools are available from the next message.
  - TrueForge MCP internal API tool calls use the process mTLS fetch and the caller's credential directly, instead of the Fern SDK passthrough client.

- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- 5e8183a: Replay Claude reasoning signatures for OpenAI-compatible providers (`truefoundry`, `custom`, `fireworks`, `zai`, `together`) so turns keep their plan across tool calls instead of looping to the iteration limit
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- 3050b24: `x-tfg-mcp-headers` passes per-MCP-server headers. Open-source mode merges a server's entry over its registered headers, and an entry `Authorization` skips DCR. TrueFoundry mode sends the entry (flat, or a nested virtual MCP map) as `x-tfy-mcp-headers` and no longer calls authorize before connecting. On a 401: open-source fails when the entry carried `Authorization`, otherwise a DCR server restarts consent; TrueFoundry fails whenever the server had an entry, otherwise asks authorize for a consent URL and fails with 422 when authorize returns none or reports no consent is needed.

## 0.187.0-rc.2

### Patch Changes

- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.

## 0.187.0-rc.1

### Patch Changes

- bf0fa02: The agent spec `model` is now `{ type: "fixed", name, params? }` or `{ type: "auto", candidate_models }` (4 to 10 models).
  A migration rewrites saved agents and inline sessions. Requests without `type` still work.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- 8d93e1c: Close remote MCP connections when a turn ends, so an SSE session does not stay open until its GET times out.
- 8487786: When Code Mode has user MCP servers, register the deferred meta tools (including system toolSets) so `get_tool_output_schema` can resolve result shapes for `preload: true` tools. A sandbox alone with only builtins does not add them.
- 4b8a354: Make the per-turn sub-agent concurrency limit configurable with `MAX_PARALLEL_SUB_AGENTS`, defaulting to 10.
- 485a1de: On Daytona, immediately recover sandboxes that are in a recoverable error state instead of only calling start().
- 18b5718: Built-in TrueForge MCP tools no longer require approval. Session approval policies do not target system tool sets yet, so write and destructive tools from this server run without pausing.
- 0a7ae41: Report cache write tokens for gateway models. The OpenAI-compatible adapter drops the cache write count, so sessions showed cache reads with no writes; the count is now recovered from the raw usage payload.
- fe41f24: Replace the AI SDK's "Response stream ended without a finish reason" wording when a provider closes
  the model stream mid-answer. The turn now fails with "Response interrupted: the model provider
  closed the stream before the response finished. Retry the request.", which describes what actually
  happened instead of reading like a harness bug.
- a83cfd8: `GET /api/v1/models` now reports `properties.auto_routing` for each model: whether the model supports Auto routing, then the categories it serves and whether it is in the Auto candidate list, or why it is unsupported. It also always returns `canonical_model`, `null` when unknown. The read shape is the new `ResolvedModelProperties`; `ModelProperties` is unchanged.
- 28b3711: The MCP headers resolver's 401 hook is `onUnauthorized` and returns consent. Omitting the hook fails the 401. An `x-tfg-mcp-headers` entry whose `Authorization` is spelled in any casing still skips DCR.
- fe199af: Tag every model call with `tfg.thread_id` in TrueFoundry gateway metadata, including context-compaction calls, so gateway traces can be grouped by thread.
- Start the 0.187.0 release candidate line.
- 41ffa49: Rename the model routing categories `direct`, `fixed_steps` and `adaptive` to `basic`, `standard` and `advanced`. Each category description now stands on its own, without referring to another category. `TRUEFOUNDRY_MODEL_ROUTING` `categories` takes the new keys.
- 80803da: Revert the internal `POST /api/internal/sessions/{session_id}/turns` endpoint and the `service` session source arm. Keep `getSessionById` for service-key assume-user turn flows.
- f8ad5f0: Route the root thread when the spec model is `auto`. The spec is accepted only when model routing is on for the tenant, and it cannot carry model params. The root runs on the cheapest model and effort in the chosen cluster. If routing cannot choose one, the turn fails. A rebuilt turn resumes on the saved model and effort.
- 8e000d0: Route an auto root thread to a new `frontier` model cluster. Subagents are never offered it, and `RouteInput` now takes the `categories` the classifier may choose from. GPT-6.1 Sol and Sonnet 5.5 at `max` move from `adaptive` to `frontier`. The `fixed_steps` and `adaptive` descriptions are sharpened. `TRUEFOUNDRY_MODEL_ROUTING.categories` takes an optional `frontier`.
- 50ae5e0: Auto mode routes the root thread on the last few exchanges and their topic, not only the latest user message, and the `basic` category describes the conversation's work rather than a single request. A simple follow-up on a hard topic no longer drops the conversation to a lower category; it moves lower when simpler requests repeat, or when a new topic starts.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.
- e4fd3d4: Backfill missing `config.sandbox.environment_name` on saved agents and inline session specs that have sandbox enabled, pinning each to the tenant default environment (or `trueforge-sandbox-env` when no default is set). Docs now require the field when sandbox is enabled instead of documenting omit-as-default.
- cb4eff6: Add subagent model routing, off by default and enabled per tenant with `TRUEFOUNDRY_MODEL_ROUTING` in TrueFoundry mode. A classifier picks the task's cluster of model and effort pairs, and the subagent runs on the cheapest pair the caller has. Core adds the routing module (`createModelRouter`, which classifies with any `IDecisionModel`), `IDecisionModel` and `OpenAIDecisionModel`.
- 4f26e1f: Record a fixed model spec's model on the main thread in the createTurn insert, and emit `thread.switch_model` only when routing picks a different model or effort.
- c12c126: Built-in capabilities read the thread's model on each call instead of capturing it when built, and `ITurnResourceResolver` resolves a thread's model through a separate `resolveModel`; `resolveAgentDefinition` no longer takes or returns a model.
- 8732a95: Persist the model each subagent runs on, including the effort returned with it, so a rebuilt subagent resumes on both. A subagent on a different model from its parent runs on that model's own defaults instead of the parent's params. `AgentDefinition` no longer carries the model; it's a separate `AgentModel`.
- 5f25401: Built-in TrueForge MCP write and destructive tools require approval again, and "approve for this session" and timed approvals now work for them and carry over to later turns. `IToolSet` gains a required `supportsApprovals` flag, and approval policies apply to any tool set (system or user) where it is true. `AgentThread.getUserToolSets()` is replaced by `getToolSets()`.

  - The built-in TrueForge MCP now tells the agent it can attach configured MCP servers and skills to the current chat. After attaching one, the agent asks the user to send another message, because the new tools are available from the next message.
  - TrueForge MCP internal API tool calls use the process mTLS fetch and the caller's credential directly, instead of the Fern SDK passthrough client.

- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- 5e8183a: Replay Claude reasoning signatures for OpenAI-compatible providers (`truefoundry`, `custom`, `fireworks`, `zai`, `together`) so turns keep their plan across tool calls instead of looping to the iteration limit
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- 3050b24: `x-tfg-mcp-headers` passes per-MCP-server headers. Open-source mode merges a server's entry over its registered headers, and an entry `Authorization` skips DCR. TrueFoundry mode sends the entry (flat, or a nested virtual MCP map) as `x-tfy-mcp-headers` and no longer calls authorize before connecting. On a 401: open-source fails when the entry carried `Authorization`, otherwise a DCR server restarts consent; TrueFoundry fails whenever the server had an entry, otherwise asks authorize for a consent URL and fails with 422 when authorize returns none or reports no consent is needed.

## 0.186.0

### Patch Changes

- 4b8a354: Make the per-turn sub-agent concurrency limit configurable with `MAX_PARALLEL_SUB_AGENTS`, defaulting to 10.
- 18b5718: Built-in TrueForge MCP tools no longer require approval. Session approval policies do not target system tool sets yet, so write and destructive tools from this server run without pausing.
- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.

## 0.186.0-rc.1

### Patch Changes

- 4b8a354: Make the per-turn sub-agent concurrency limit configurable with `MAX_PARALLEL_SUB_AGENTS`, defaulting to 10.
- 18b5718: Built-in TrueForge MCP tools no longer require approval. Session approval policies do not target system tool sets yet, so write and destructive tools from this server run without pausing.
- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.

## 0.185.0

### Patch Changes

- a966ce0: Round context token counts up to whole numbers in backend context compaction events.
- 660f649: Remove the deprecated session `shared` field and PATCH sharing flow in favor of access grants, and drop the unused `session.shared` database column. Rename the exported `CreatedBySubject` schema/type to `Subject` without changing creator fields. These API and type removals are breaking changes for consumers.
- 475c0c2: Add POST `/api/internal/sessions/{session_id}/turns` (service API key): non-streaming body, getSessionById, requires external_id + non-null source (skips memory ingest), SessionSource `service` arm.
- cadd0d1: Add the built-in TrueForge MCP server for managing agents and supporting resources from draft sessions.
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

- 63ab385: A session's `updated_at` now moves when its turn pauses, so a conversation waiting on the user rises in the session list. It still moves again when the turn finishes.
- c5dea02: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- c5dea02: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.

## 0.185.0-rc.2

### Patch Changes

- c5dea02: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- c5dea02: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.

## 0.185.0-rc.1

### Patch Changes

- a966ce0: Round context token counts up to whole numbers in backend context compaction events.
- 660f649: Remove the deprecated session `shared` field and PATCH sharing flow in favor of access grants, and drop the unused `session.shared` database column. Rename the exported `CreatedBySubject` schema/type to `Subject` without changing creator fields. These API and type removals are breaking changes for consumers.
- 475c0c2: Add POST `/api/internal/sessions/{session_id}/turns` (service API key): non-streaming body, getSessionById, requires external_id + non-null source (skips memory ingest), SessionSource `service` arm.
- cadd0d1: Add the built-in TrueForge MCP server for managing agents and supporting resources from draft sessions.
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

- 63ab385: A session's `updated_at` now moves when its turn pauses, so a conversation waiting on the user rises in the session list. It still moves again when the turn finishes.

## 0.184.0

### Patch Changes

- e05589c: Add long-term memory to chat sessions.

  - On a session's first turn, the user's memory summary is added once as a hidden message, capped at about 1,000 tokens.
  - UI chats and sessions on agents with `config.memory.enabled` get `memory_search` and `memory_add` tools on the main agent only; `memory_add` runs only when the user asks to remember something.
  - Memory works in TrueFoundry mode only, behind the `TRUEFOUNDRY_MEMORY_*` settings and the tenant allowlist.
  - Saving an agent or inline spec that turns memory on while it is unavailable for the deployment or tenant returns 422.

- 379d26a: Default the model HTTP header timeout to 20 seconds in the core client and server configuration. Keep the model body timeout at 120 seconds and preserve the environment override.
- 9c116a9: Prepend `user-agent: trueforge/<version>` on model and MCP outbound fetches (via `OutboundFetchOptions.userAgent`) and on ServiceFoundry server calls so TrueFoundry can identify TrueForge traffic and its version.
- 033a3c1: Add long-term memory ingestion behind `TRUEFOUNDRY_MEMORY_ENABLED` (TrueFoundry mode only, off by default), configured like the shared sandbox with `TRUEFOUNDRY_MEMORY_PROVIDER` (`zep`), `TRUEFOUNDRY_MEMORY_API_KEY` an optional `TRUEFOUNDRY_MEMORY_SERVER_URL` and optional `TRUEFOUNDRY_MEMORY_SETTINGS` JSON for the loop, for the tenants in `TRUEFOUNDRY_MEMORY_TENANT_ALLOWLIST` (every tenant when it is empty). Only ids reach Zep, never a user's or agent's name: Zep users map back to TrueForge users through their metadata. A `memory-ingest` controller loop sends finished UI chats, and sessions on registry agents whose manifest enables memory, to Zep: user messages, `ask_user_question` answers and the final agent reply (context only). Progress is kept in a new `memory_ingest_cursor` table. Export `ASK_USER_QUESTION_TOOL_NAME` from core.

## 0.184.0-rc.1

### Patch Changes

- e05589c: Add long-term memory to chat sessions.

  - On a session's first turn, the user's memory summary is added once as a hidden message, capped at about 1,000 tokens.
  - UI chats and sessions on agents with `config.memory.enabled` get `memory_search` and `memory_add` tools on the main agent only; `memory_add` runs only when the user asks to remember something.
  - Memory works in TrueFoundry mode only, behind the `TRUEFOUNDRY_MEMORY_*` settings and the tenant allowlist.
  - Saving an agent or inline spec that turns memory on while it is unavailable for the deployment or tenant returns 422.

- 379d26a: Default the model HTTP header timeout to 20 seconds in the core client and server configuration. Keep the model body timeout at 120 seconds and preserve the environment override.
- 9c116a9: Prepend `user-agent: trueforge/<version>` on model and MCP outbound fetches (via `OutboundFetchOptions.userAgent`) and on ServiceFoundry server calls so TrueFoundry can identify TrueForge traffic and its version.
- 033a3c1: Add long-term memory ingestion behind `TRUEFOUNDRY_MEMORY_ENABLED` (TrueFoundry mode only, off by default), configured like the shared sandbox with `TRUEFOUNDRY_MEMORY_PROVIDER` (`zep`), `TRUEFOUNDRY_MEMORY_API_KEY` an optional `TRUEFOUNDRY_MEMORY_SERVER_URL` and optional `TRUEFOUNDRY_MEMORY_SETTINGS` JSON for the loop, for the tenants in `TRUEFOUNDRY_MEMORY_TENANT_ALLOWLIST` (every tenant when it is empty). Only ids reach Zep, never a user's or agent's name: Zep users map back to TrueForge users through their metadata. A `memory-ingest` controller loop sends finished UI chats, and sessions on registry agents whose manifest enables memory, to Zep: user messages, `ask_user_question` answers and the final agent reply (context only). Progress is kept in a new `memory_ingest_cursor` table. Export `ASK_USER_QUESTION_TOOL_NAME` from core.

## 0.183.0

### Patch Changes

- e7c661a: Sandbox instructions now tell the model to save fetched remote content to a file before grepping or filtering.
- 4d0c0f9: Session grants now give read access, and sharing with everyone in the tenant is a `tenant` grant. `Session.shared` reflects the tenant grant, and the deprecated `PATCH /sessions/{id} { shared }` now grants or revokes it. Adds the `session_sharing.enabled` capability.
- a718e71: Accept `x-tfg-tools` as an array of MCP tool definitions (`inputSchema`, optional `outputSchema`) on a TrueFoundry-mode turn. The header is read by a per-request store and mounted on the main thread through `TurnResourceResolver`. Local tool lists keep `outputSchema` and `annotations`.

## 0.183.0-rc.1

### Patch Changes

- e7c661a: Sandbox instructions now tell the model to save fetched remote content to a file before grepping or filtering.
- 4d0c0f9: Session grants now give read access, and sharing with everyone in the tenant is a `tenant` grant. `Session.shared` reflects the tenant grant, and the deprecated `PATCH /sessions/{id} { shared }` now grants or revokes it. Adds the `session_sharing.enabled` capability.
- a718e71: Accept `x-tfg-tools` as an array of MCP tool definitions (`inputSchema`, optional `outputSchema`) on a TrueFoundry-mode turn. The header is read by a per-request store and mounted on the main thread through `TurnResourceResolver`. Local tool lists keep `outputSchema` and `annotations`.

## 0.182.0

### Patch Changes

- 7a7a0b6: Trim context compaction prompt: drop analysis scratchpad; list at most 15 relevant files with short reasons instead of full code dumps.
- 7b325d9: Drop the redundant `last_turn_id` column from sessions; the session tip is now read from `last_turn_details.id`.
- e6a2e9e: Large tool response guidance now includes content size in the blocked preamble for MCP and sandbox dumps, shares the same "Content too big (size; reason)" framing, uses RFC 2119 wording (MUST/MAY/SHOULD), and states the per-response character limit for dumped-file reads and oversized sandbox stdout. Elevated tools (deferred-tools `get_tool_info` only) skip offload up to min(50000 characters, 80% of remaining context). Individual offload uses a strict `>` threshold so the stated character cap is usable. Size figures are plain digits without thousands separators.
- 6722969: Add session grants API (share, list, revoke) and user listing.
- ae7c705: Session grants now give read access, and sharing with everyone in the tenant is a `tenant` grant. `Session.shared` reflects the tenant grant, and the deprecated `PATCH /sessions/{id} { shared }` now grants or revokes it. Adds the `session_sharing.enabled` capability.
- e87e9f2: Accept `x-tfg-tools` as an array of MCP tool definitions (`inputSchema`, optional `outputSchema`) on a TrueFoundry-mode turn. The header is read by a per-request store and mounted on the main thread through `TurnResourceResolver`. Local tool lists keep `outputSchema` and `annotations`.

## 0.182.0-rc.3

### Patch Changes

- e87e9f2: Accept `x-tfg-tools` as an array of MCP tool definitions (`inputSchema`, optional `outputSchema`) on a TrueFoundry-mode turn. The header is read by a per-request store and mounted on the main thread through `TurnResourceResolver`. Local tool lists keep `outputSchema` and `annotations`.

## 0.182.0-rc.2

### Patch Changes

- ae7c705: Session grants now give read access, and sharing with everyone in the tenant is a `tenant` grant. `Session.shared` reflects the tenant grant, and the deprecated `PATCH /sessions/{id} { shared }` now grants or revokes it. Adds the `session_sharing.enabled` capability.

## 0.182.0-rc.1

### Patch Changes

- 7a7a0b6: Trim context compaction prompt: drop analysis scratchpad; list at most 15 relevant files with short reasons instead of full code dumps.
- 7b325d9: Drop the redundant `last_turn_id` column from sessions; the session tip is now read from `last_turn_details.id`.
- e6a2e9e: Large tool response guidance now includes content size in the blocked preamble for MCP and sandbox dumps, shares the same "Content too big (size; reason)" framing, uses RFC 2119 wording (MUST/MAY/SHOULD), and states the per-response character limit for dumped-file reads and oversized sandbox stdout. Elevated tools (deferred-tools `get_tool_info` only) skip offload up to min(50000 characters, 80% of remaining context). Individual offload uses a strict `>` threshold so the stated character cap is usable. Size figures are plain digits without thousands separators.
- 6722969: Add session grants API (share, list, revoke) and user listing.

## 0.181.0

### Patch Changes

- 9bed345: Emit `thread.context_compaction_started` / `thread.context_compaction_finished` around context compaction (trigger, usage, duration_ms).
- f5427d9: Pass each MCP server's saved description into deferred tool instructions. A server with `preload: false` now shows its description before its tools are listed.
- a527e57: Send `x-tfy-forward-pings: true` on TrueFoundry-mode model invokes. Support per-call LLM `headers` and `metadata` (TrueFoundry folds metadata into `x-tfy-metadata`), and stamp `tfg.compaction: true` on context-compaction calls so those requests are visible in traces.
- 7318806: Blocked large tool response messages now state the exact content size and which limit blocked it, in characters (`Content too large (50,000 characters; this response exceeds the 24,000-character limit for a single response). Result saved to: …`, at the default thresholds; responses blocked by the parallel total instead say the parallel responses together exceed the combined limit), and the file-dump message prompts the model to plan reads against the total instead of guessing with small incremental reads.
- fcb48de: Keep local `$defs`/`definitions` containers when converting preloaded MCP tool input schemas, so `$ref` pointers resolve instead of being dropped.
- 6247d67: Prefix model and MCP failures so logs and the chat error show which system failed.
- 4682d87: Bump npm-security dependencies: `@modelcontextprotocol/sdk`, `hono`, and `undici`.
- e0566ef: Record outbound HTTP, model calls, MCP, harness limits, tool-call duration, active threads, turn lifetime, Parallel web search, ServiceFoundry requests, and Postgres query duration on the existing Prometheus scrape. Daytona and Redis SDK meters are included on that same scrape.
- 82e50e2: Report logged failures to Sentry except HTTP statuses from 200 through 499, including when that status sits on a wrapped cause. The log message is the Sentry title, and the thrown error is the cause and stack. Those events include the active tenant, request, session, and turn ids. Printed lines omit that marker even when Sentry is off.
- c21132e: Sessions now return `last_turn_details` (`{ id, state: { status } }`, null before the first turn), kept in sync as the last turn changes status. Existing sessions are backfilled.
- 012f8fc: Block HTTPS-to-HTTP redirects in the outbound SSRF-guarded fetch so cleartext downgrades cannot follow a secure hop.

## 0.181.0-rc.1

### Patch Changes

- 9bed345: Emit `thread.context_compaction_started` / `thread.context_compaction_finished` around context compaction (trigger, usage, duration_ms).
- f5427d9: Pass each MCP server's saved description into deferred tool instructions. A server with `preload: false` now shows its description before its tools are listed.
- a527e57: Send `x-tfy-forward-pings: true` on TrueFoundry-mode model invokes. Support per-call LLM `headers` and `metadata` (TrueFoundry folds metadata into `x-tfy-metadata`), and stamp `tfg.compaction: true` on context-compaction calls so those requests are visible in traces.
- 7318806: Blocked large tool response messages now state the exact content size and which limit blocked it, in characters (`Content too large (50,000 characters; this response exceeds the 24,000-character limit for a single response). Result saved to: …`, at the default thresholds; responses blocked by the parallel total instead say the parallel responses together exceed the combined limit), and the file-dump message prompts the model to plan reads against the total instead of guessing with small incremental reads.
- fcb48de: Keep local `$defs`/`definitions` containers when converting preloaded MCP tool input schemas, so `$ref` pointers resolve instead of being dropped.
- 6247d67: Prefix model and MCP failures so logs and the chat error show which system failed.
- 4682d87: Bump npm-security dependencies: `@modelcontextprotocol/sdk`, `hono`, and `undici`.
- e0566ef: Record outbound HTTP, model calls, MCP, harness limits, tool-call duration, active threads, turn lifetime, Parallel web search, ServiceFoundry requests, and Postgres query duration on the existing Prometheus scrape. Daytona and Redis SDK meters are included on that same scrape.
- 82e50e2: Report logged failures to Sentry except HTTP statuses from 200 through 499, including when that status sits on a wrapped cause. The log message is the Sentry title, and the thrown error is the cause and stack. Those events include the active tenant, request, session, and turn ids. Printed lines omit that marker even when Sentry is off.
- c21132e: Sessions now return `last_turn_details` (`{ id, state: { status } }`, null before the first turn), kept in sync as the last turn changes status. Existing sessions are backfilled.
- 012f8fc: Block HTTPS-to-HTTP redirects in the outbound SSRF-guarded fetch so cleartext downgrades cannot follow a secure hop.

## 0.180.0

### Patch Changes

- 5dd0089: Fail the turn with an explanatory error (`Output blocked: the model's content safety filter stopped the response. Rephrase the request and retry.`) when the content filter stops the response, instead of finishing with empty output.
- 36a0bfa: Preserve supervisord ENTRYPOINT on Daytona custom-environment buildInfo snapshots so the sandbox NATS bridge starts (Daytona otherwise defaults to sleep infinity).
- 0a1606d: Blocked large tool response messages now state the exact content size and which limit blocked it, in characters (`Content too large (50,000 characters; this response exceeds the 24,000-character limit for a single response). Result saved to: …`, at the default thresholds; responses blocked by the parallel total instead say the parallel responses together exceed the combined limit), and the file-dump message prompts the model to plan reads against the total instead of guessing with small incremental reads.
- 5fd9cca: Prefix model and MCP failures so logs and the chat error show which system failed.
- 26c77c4: Add optional AgentSpec-shaped `model` (`{ name: provider/model, params? }`) on `model.message` events, stamp it from the bound agent definition for new turns, and backfill the session tip turn's events / turn output from the session agent model FQN.
- be2bb87: When a model stops at its output token limit, fail the turn with `Output truncated: hit the <N> token limit. Raise max_tokens and retry.` (or "the provider's default token limit" when none was sent) instead of `max_tokens breached`. The tokens used are included when they differ from the limit.
- 248e768: Enable fine-grained tool streaming via TrueFoundry `anthropic-beta` header and Anthropic `toolStreaming`, and report invalid tool-arg JSON as a distinct parse error
- 05cef0b: Add 502 and 503 status codes to SSRF fetch retry logic. These errors indicate temporary upstream failures and are now eligible for automatic retries across model, MCP, and outbound fetch operations.

## 0.180.0-rc.3

### Patch Changes

- 5fd9cca: Prefix model and MCP failures so logs and the chat error show which system failed.

## 0.180.0-rc.2

### Patch Changes

- 0a1606d: The sandbox file-dump message for a blocked large tool response now states its exact size (`Content too large (50,000 characters). Result saved to: …`) and prompts the model to plan reads against that total, instead of guessing with small incremental reads.

## 0.180.0-rc.1

### Patch Changes

- 5dd0089: Fail the turn with an explanatory error (`Output blocked: the model's content safety filter stopped the response. Rephrase the request and retry.`) when the content filter stops the response, instead of finishing with empty output.
- 36a0bfa: Preserve supervisord ENTRYPOINT on Daytona custom-environment buildInfo snapshots so the sandbox NATS bridge starts (Daytona otherwise defaults to sleep infinity).
- 26c77c4: Add optional AgentSpec-shaped `model` (`{ name: provider/model, params? }`) on `model.message` events, stamp it from the bound agent definition for new turns, and backfill the session tip turn's events / turn output from the session agent model FQN.
- be2bb87: When a model stops at its output token limit, fail the turn with `Output truncated: hit the <N> token limit. Raise max_tokens and retry.` (or "the provider's default token limit" when none was sent) instead of `max_tokens breached`. The tokens used are included when they differ from the limit.
- 248e768: Enable fine-grained tool streaming via TrueFoundry `anthropic-beta` header and Anthropic `toolStreaming`, and report invalid tool-arg JSON as a distinct parse error
- 05cef0b: Add 502 and 503 status codes to SSRF fetch retry logic. These errors indicate temporary upstream failures and are now eligible for automatic retries across model, MCP, and outbound fetch operations.

## 0.179.0

### Patch Changes

- 97f7d7f: Bump `@modelcontextprotocol/sdk` from 1.30.1 to 1.31.0.
- bbe23c8: Preserve supervisord ENTRYPOINT on Daytona custom-environment buildInfo snapshots so the sandbox NATS bridge starts (Daytona otherwise defaults to sleep infinity).
- f975575: On Daytona sandbox create, reactivate inactive snapshots with a clear retry error, and raise a P1 for unexpected create failures (not authz).
- 8cc8453: `extractErrorLogFields` appends each `cause` stack after the outer stack, joined with `Caused by:`. A wrapper captures the boundary rather than the throw site, so the origin frames stay on the same traceback.
- e1f470f: Raise the default model HTTP headers and body timeouts to 2 minutes so slow first-token and idle stream responses are not dropped.
- bbe23c8: Add 502 and 503 status codes to SSRF fetch retry logic. These errors indicate temporary upstream failures and are now eligible for automatic retries across model, MCP, and outbound fetch operations.

## 0.179.0-rc.2

### Patch Changes

- bbe23c8: Preserve supervisord ENTRYPOINT on Daytona custom-environment buildInfo snapshots so the sandbox NATS bridge starts (Daytona otherwise defaults to sleep infinity).
- bbe23c8: Add 502 and 503 status codes to SSRF fetch retry logic. These errors indicate temporary upstream failures and are now eligible for automatic retries across model, MCP, and outbound fetch operations.

## 0.179.0-rc.1

### Patch Changes

- 97f7d7f: Bump `@modelcontextprotocol/sdk` from 1.30.1 to 1.31.0.
- f975575: On Daytona sandbox create, reactivate inactive snapshots with a clear retry error, and raise a P1 for unexpected create failures (not authz).
- 8cc8453: `extractErrorLogFields` appends each `cause` stack after the outer stack, joined with `Caused by:`. A wrapper captures the boundary rather than the throw site, so the origin frames stay on the same traceback.
- e1f470f: Raise the default model HTTP headers and body timeouts to 2 minutes so slow first-token and idle stream responses are not dropped.

## 0.178.0

### Patch Changes

- 8b6c4bf: Raise the default model HTTP body timeout to 60s and shorten the default MCP request timeout to 2 minutes.
- 8c24138: Raise the default agent `config.iteration_limit` from 100 to 512.
- b6a7781: Raise the default model HTTP headers timeout to 60 seconds so slow first-token responses are not dropped.
- 06884d0: Raise the default model HTTP headers and body timeouts to 2 minutes so slow first-token and idle stream responses are not dropped.

## 0.178.0-rc.2

### Patch Changes

- 06884d0: Raise the default model HTTP headers and body timeouts to 2 minutes so slow first-token and idle stream responses are not dropped.

## 0.178.0-rc.1

### Patch Changes

- 8b6c4bf: Raise the default model HTTP body timeout to 60s and shorten the default MCP request timeout to 2 minutes.
- 8c24138: Raise the default agent `config.iteration_limit` from 100 to 512.
- b6a7781: Raise the default model HTTP headers timeout to 60 seconds so slow first-token responses are not dropped.

## 0.177.0

### Patch Changes

- 5b7abb6: Default sandbox environment on provider configure (with provider status-column drop), capabilities/resolve via default env status, and a controller loop that builds the latest pending environment version per env. Core: generic SandboxProvider/Sandbox, HarnessSandbox, and Daytona build/getBuildStatus on the provider.
- 5b7abb6: Bump dependencies to address known vulnerabilities (Dependabot), including `undici`, AI SDK providers, `zod`, and related transitive fixes.
- 5b7abb6: Reset in-flight sub-agents and open tool calls when a turn starts with a user message, without emitting public thread.done for cancelled children.
- b9429a0: Raise the default model HTTP body timeout to 60s and shorten the default MCP request timeout to 2 minutes.
- fc99f4e: Raise the default model HTTP headers timeout to 60 seconds so slow first-token responses are not dropped.
- 4fde7e9: Split outbound HTTP into an agnostic SSRF `createOutboundFetch` plus separate generic/model/MCP Agents (`OUTBOUND_HTTP_*`, `MODEL_HTTP_*`, `MCP_HTTP_*`) with configurable connect/headers/body timeouts and retries.
- 5b7abb6: Add sandbox-environment CRUD (tables, PUT upsert, subject ownership, soft-delete). Versions land as `pending` for a future controller. AgentSpec `config.sandbox.environment_name` names a caller-owned env; name `default` is reserved; delete returns 409 while agents reference it. Turn create clones the env snapshot (when built) and applies resources, env vars, and networking.
- fde4d4a: Sync sandbox-environment networking secrets to Daytona org secrets on PUT (plaintext is never stored), keep Daytona refs in `sandbox_environment_secret`, and mount those secret names at sandbox create time.
- 5b7abb6: Treat `paused` as a live turn. `updateTurnNonTerminalState` switches `running` and `paused` and appends `turn.update` without session metrics. Terminal writes and `freezeAndGetTurn` accept a paused tip. `createTurn` rejects a paused predecessor until it is frozen. `updateTurnState` is now `updateTurnTerminalState`.

## 0.177.0-rc.3

### Patch Changes

- fc99f4e: Raise the default model HTTP headers timeout to 60 seconds so slow first-token responses are not dropped.

## 0.177.0-rc.2

### Patch Changes

- b9429a0: Raise the default model HTTP body timeout to 60s and shorten the default MCP request timeout to 2 minutes.

## 0.177.0-rc.1

### Patch Changes

- 5b7abb6: Default sandbox environment on provider configure (with provider status-column drop), capabilities/resolve via default env status, and a controller loop that builds the latest pending environment version per env. Core: generic SandboxProvider/Sandbox, HarnessSandbox, and Daytona build/getBuildStatus on the provider.
- 5b7abb6: Bump dependencies to address known vulnerabilities (Dependabot), including `undici`, AI SDK providers, `zod`, and related transitive fixes.
- 5b7abb6: Reset in-flight sub-agents and open tool calls when a turn starts with a user message, without emitting public thread.done for cancelled children.
- 4fde7e9: Split outbound HTTP into an agnostic SSRF `createOutboundFetch` plus separate generic/model/MCP Agents (`OUTBOUND_HTTP_*`, `MODEL_HTTP_*`, `MCP_HTTP_*`) with configurable connect/headers/body timeouts and retries.
- 5b7abb6: Add sandbox-environment CRUD (tables, PUT upsert, subject ownership, soft-delete). Versions land as `pending` for a future controller. AgentSpec `config.sandbox.environment_name` names a caller-owned env; name `default` is reserved; delete returns 409 while agents reference it. Turn create clones the env snapshot (when built) and applies resources, env vars, and networking.
- fde4d4a: Sync sandbox-environment networking secrets to Daytona org secrets on PUT (plaintext is never stored), keep Daytona refs in `sandbox_environment_secret`, and mount those secret names at sandbox create time.
- 5b7abb6: Treat `paused` as a live turn. `updateTurnNonTerminalState` switches `running` and `paused` and appends `turn.update` without session metrics. Terminal writes and `freezeAndGetTurn` accept a paused tip. `createTurn` rejects a paused predecessor until it is frozen. `updateTurnState` is now `updateTurnTerminalState`.

## 0.3.0

### Minor Changes

- 829ac6e: Add OSS web-search provider settings and catalog (Parallel): singleton settings/catalog APIs, optional API key, and UI adapter without mode config so built-in web search works outside TrueFoundry mode.
- cf55de9: Add Redis Sentinel + TLS with exclusive transport fail-fast (`REDIS_CONNECTION` DU). Redis is optional at config load for controller/migrate; server still requires it at connect. Sentinel shared-client errors no longer stop the peering heartbeat.

### Patch Changes

- 33cbe52: Default MCP tool approval to `@write` and `@destructive` again. Unlabeled tools still run without a pause unless named or covered by `@all`.
- 4726a31: Let a session owner mark a session shared so any subject in the tenant can read it by id, including turns and events (not subscribe or sandbox downloads).
- 0c82412: Add `POST /sessions/{session_id}/turns/{turn_id}/events` for tip HITL / policy events.
- 5adde28: Add `turn_inbound_events` store API for durable tip HITL send-event inbox (insert / list unconsumed / mark consumed), with Postgres and SQLite migrations.
- bbc4f7d: Add `user.mcp_auth_continue` (`{ "type": "user.mcp_auth_continue" }`) on POST `/events`, session events, and the SSE stream. Add paused to turn state.
- b342a21: Add `user.tool_approval_policy` send-event schema (`allow_session`, optional ISO `expire_at`). Send-only like `user.tool_approval` / `user.tool_response` — not on the durable stream.
- 5b209be: Persist exact streamed reasoning_content on model.message session events (omit from thread context).
- 1b1050a: [truefoundry] Surface nested `Error.cause` and the sandbox URL when TFY sandbox fetch calls fail, so undici "fetch failed" errors include ECONNREFUSED (and similar) instead of an opaque message. Log when a TFY sandbox file upload starts and finishes.

## 0.3.0-rc.0

### Minor Changes

- 829ac6e: Add OSS web-search provider settings and catalog (Parallel): singleton settings/catalog APIs, optional API key, and UI adapter without mode config so built-in web search works outside TrueFoundry mode.
- cf55de9: Add Redis Sentinel + TLS with exclusive transport fail-fast (`REDIS_CONNECTION` DU). Redis is optional at config load for controller/migrate; server still requires it at connect. Sentinel shared-client errors no longer stop the peering heartbeat.

### Patch Changes

- 5b209be: Persist exact streamed reasoning_content on model.message session events (omit from thread context).
- 1b1050a: [truefoundry] Surface nested `Error.cause` and the sandbox URL when TFY sandbox fetch calls fail, so undici "fetch failed" errors include ECONNREFUSED (and similar) instead of an opaque message. Log when a TFY sandbox file upload starts and finishes.

## 0.2.1

### Patch Changes

- f905d9f: Keep a shared remote MCP transport open while sibling tool calls are in flight so a session-expired reset cannot fail them with a non-retried close error.
- 6a97f6a: Block RFC1918, CGNAT, reserved, link-local, and loopback destinations on outbound MCP and model-provider HTTP, plus in-cluster hostnames, with optional host allow/block lists and NETWORK_POLICY_ENABLED (default on).
- e5e651c: Upload TFY sandbox files via POST /files/upload so large files are not stuffed onto exec argv.

## 0.2.0

### Minor Changes

- a70543b: Agent access is decided only by the `Authorizer`: standalone/OIDC lets everyone list and use agents and restricts update/delete to the creator; TrueFoundry uses external permissions api.

  You can read a session, turn, events, metrics, schedule, or its runs if you created it, or if you manage the named agent it is bound to. Creating still requires permission to use that agent. Only the creator can update, delete, or cancel a session, create a turn, or download sandbox files. Only the creator can update, delete, pause, resume, or run a schedule. An OIDC settings admin can no longer see other users' schedules.

- 9bfcdaa: Replace string creator fields (`created_by` / `triggered_by`) with a non-null `created_by_subject` JSON object on agent, session, schedule, and schedule_run. Ownership and list filters use `tenant_id` + `created_by_subject.subject_id`.
- 0297727: Add context-management compaction triggers with model-aware defaults and migrate persisted legacy token thresholds.
- 8f1a2dc: [truefoundry] Add a TrueFoundry-managed model registry. When `TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL` is set, models are listed from the TrueFoundry ServiceFoundry server and turns are routed through the tenant's default AI Gateway with the caller's token. Mutually exclusive with OIDC. Supports internal mutual TLS to the ServiceFoundry server via `TRUEFOUNDRY_MTLS_ENABLED`/`TRUEFOUNDRY_MTLS_CERTS_DIR`.
- e4c4b56: Add built-in web search/fetch system tools (Parallel via `parallel-web`), gated by `AgentSpec.config.web_search` (default off) and TrueFoundry-mode host env `TRUEFOUNDRY_WEB_SEARCH_PROVIDER`. New drafts seed `web_search.enabled` from `/capabilities` when a provider is configured.

### Patch Changes

- 354991d: Prefer OpenUI for inline charts over sandbox plot images when OpenUI is available.
- fad55d8: Persist turn ownership as `active_executor_id` on the turn row, mint plain ULID turn ids, and peer cancel via the DB owner instead of embedding the executor in the turn id.
- d89b2ff: Persist zero-initialized metrics on agent sessions.
- 172bf14: Add caller-scoped session metrics meters, charts, and chart-data under `/internal/metrics` via a server-owned `ISessionMetricsStore`.
- d89b2ff: Fold session metrics totals on createTurn and terminal writes.
- db37b6e: Sandbox skills: unify git and registry mounts onto `.tfy-desired-skills.json` (SkillMounter + skill_downloader), and always attach a mounter so existing skills are cleaned up.
- 762ecc0: [truefoundry] TrueFoundry skills catalog: proxy GET /skills and /skills/versions from ServiceFoundry; settings skill writes return 424. SkillManifest is a type-discriminated oneOf of GitSkill | TrueFoundryRegistrySkill (`type: truefoundry`; name is FQN, display_name is short). AvailableSkill exposes optional metadata (display_name, repository_name, version). AgentSpec skill refs allow opaque FQN names, optional preload (registry), and max 50. UI draft skill mounts map catalog `id` to AgentSpec `name`.
- fc38f74: AgentSpec skills: TrueFoundry save/turn resolve via SFY; standalone git validate/resolve on the skill store.
- 01ee934: Abort timed-out remote MCP `client.connect()` so the handshake does not leak sockets.
- 940c4e5: Prefer MCP Python SDK 2.0 snake_case tool annotation fields, with camelCase fallback for older SDKs, without changing destructive-tool detection behavior.
- c40129c: Cap Daytona status-refresh calls at 1 minute so a stalled provider cannot hang request handlers.
- a655537: Update published dependency ranges (AI SDK, Hono, MCP SDK, Redis, assistant-ui, and related packages).
- 4111287: Add POST `/api/internal/list-permissions` via `Authorizer.getPermissions` (owner grants for schedules/sessions; agents include `USE`, with TrueFoundry agents mapped from SFY `USE_AGENT`/`MANAGE_AGENT`/`DELETE_AGENT`).
- a000b47: List sessions accepts `metadata[key]=value` query params (OpenAPI deepObject) for exact metadata containment filtering. Bare JSON-string `metadata` query params are rejected. Metadata keys are limited to 32 characters and cannot include `[]` or whitespace so they do not collide with the bracket query form.
- 551b6a8: Default MCP tool approval to `@destructive` only. Selecting Other/read-only tools clears approval; selecting destructive tools keeps it on. Migrate mounts still carrying the old `@write`+`@destructive` default.
- 2cb51a5: Raise remote MCP undici bodyTimeout to 30m so idle SSE streams are not killed at 5m; warn on Body Timeout and stringify other transport errors.
- c83145a: Abort remote MCP HTTP response bodies over 50MB (`MCP_TOOL_CALL_MAX_RESPONSE_BYTES`) so oversized tool results cannot OOM the process.
- 0ec8dc6: Omit session `total_cost_in_usd` when cost is unavailable (instead of defaulting to 0), matching turn metrics.
- bf5233d: Fail Redis request-reply waits when the executor heartbeat expires during polling instead of waiting until replyTimeoutMs.
- a36ffaf: Namespace all Redis keys and pub/sub channels under `tfg:` so TrueForge can share a Redis instance without colliding with other apps.
- 38ce068: Add tenant-unique optional session `external_id`, `Sessions.getOrCreateByExternalId`, and an idempotent `POST /internal/sessions/get-or-create-by-external-id` endpoint and SDK method.
- b654052: Add caller-owned session `metadata` (`Record<string, string>` with size limits) on create, update, and read. Persist as a new `session.metadata` jsonb column; leave session `custom` unchanged.
- 11865b4: Add optional session `source`. Persist as nullable JSONB with a list filter index; expose on session responses and list via `source_type` / `source_id`. Schedule dispatch sets source on create; public create/update do not accept it.
- 44f9cbe: [truefoundry] TrueFoundry mode: env-backed Daytona | truefoundry sandbox via TRUEFOUNDRY_SANDBOX_* (static SETTINGS JSON). Settings OpenAPI stays Daytona-only (`SandboxProviderManifest`); truefoundry is store-internal (`StoredSandboxProviderManifest`).
- ba79ce5: [truefoundry] Add TFY sandbox agent instructions to discover the working directory via `pwd` before writing files.
- afe816e: [truefoundry] Default `cache_control` to `{ type: 'ephemeral' }` for `truefoundry` provider model calls (overridable via request body).
- a5f220f: Dedupe LLM resolve within a turn so parent and sub-agents sharing a model name call deps.llm once.
- a655537: Add a `turn.update` event schema with paused/running status and `action_required_on_events`.
- 5d72138: Keep `npx @truefoundry/trueforge` working on native Windows: import Kysely migrations with `pathToFileURL`, and keep sandbox guest paths POSIX. Source development stays Unix/WSL; CI also runs unit and SQLite store tests on Windows.

## 0.2.0-rc.6

### Minor Changes

- e4c4b56: Add built-in web search/fetch system tools (Parallel via `parallel-web`), gated by `AgentSpec.config.web_search` (default off) and TrueFoundry-mode host env `TRUEFOUNDRY_WEB_SEARCH_PROVIDER`. New drafts seed `web_search.enabled` from `/capabilities` when a provider is configured.

### Patch Changes

- 551b6a8: Default MCP tool approval to `@destructive` only. Selecting Other/read-only tools clears approval; selecting destructive tools keeps it on. Migrate mounts still carrying the old `@write`+`@destructive` default.
- c83145a: Abort remote MCP HTTP response bodies over 50MB (`MCP_TOOL_CALL_MAX_RESPONSE_BYTES`) so oversized tool results cannot OOM the process.
- a655537: Add a `turn.update` event schema with paused/running status and `action_required_on_events`.

## 0.2.0-rc.5

### Patch Changes

- 01ee934: Abort timed-out remote MCP `client.connect()` so the handshake does not leak sockets.
- 2cb51a5: Raise remote MCP undici bodyTimeout to 30m so idle SSE streams are not killed at 5m; warn on Body Timeout and stringify other transport errors.
- bf5233d: Fail Redis request-reply waits when the executor heartbeat expires during polling instead of waiting until replyTimeoutMs.

## 0.2.0-rc.4

### Patch Changes

- ba79ce5: [truefoundry] Add TFY sandbox agent instructions to discover the working directory via `pwd` before writing files.

## 0.2.0-rc.3

### Patch Changes

- db37b6e: Sandbox skills: unify git and registry mounts onto `.tfy-desired-skills.json` (SkillMounter + skill_downloader), and always attach a mounter so existing skills are cleaned up.
- 762ecc0: [truefoundry] TrueFoundry skills catalog: proxy GET /skills and /skills/versions from ServiceFoundry; settings skill writes return 424. SkillManifest is a type-discriminated oneOf of GitSkill | TrueFoundryRegistrySkill (`type: truefoundry`; name is FQN, display_name is short). AvailableSkill exposes optional metadata (display_name, repository_name, version). AgentSpec skill refs allow opaque FQN names, optional preload (registry), and max 50. UI draft skill mounts map catalog `id` to AgentSpec `name`.
- fc38f74: AgentSpec skills: TrueFoundry save/turn resolve via SFY; standalone git validate/resolve on the skill store.
- 4111287: Add POST `/api/internal/list-permissions` via `Authorizer.getPermissions` (owner grants for schedules/sessions; agents include `USE`, with TrueFoundry agents mapped from SFY `USE_AGENT`/`MANAGE_AGENT`/`DELETE_AGENT`).
- a36ffaf: Namespace all Redis keys and pub/sub channels under `tfg:` so TrueForge can share a Redis instance without colliding with other apps.
- 44f9cbe: [truefoundry] TrueFoundry mode: env-backed Daytona | truefoundry sandbox via TRUEFOUNDRY_SANDBOX_* (static SETTINGS JSON). Settings OpenAPI stays Daytona-only (`SandboxProviderManifest`); truefoundry is store-internal (`StoredSandboxProviderManifest`).
- afe816e: [truefoundry] Default `cache_control` to `{ type: 'ephemeral' }` for `truefoundry` provider model calls (overridable via request body).
- a5f220f: Dedupe LLM resolve within a turn so parent and sub-agents sharing a model name call deps.llm once.

## 0.2.0-rc.2

### Patch Changes

- a000b47: List sessions accepts `metadata[key]=value` query params (OpenAPI deepObject) for exact metadata containment filtering. Bare JSON-string `metadata` query params are rejected. Metadata keys are limited to 32 characters and cannot include `[]` or whitespace so they do not collide with the bracket query form.
- 0ec8dc6: Omit session `total_cost_in_usd` when cost is unavailable (instead of defaulting to 0), matching turn metrics.
- 11865b4: Add optional session `source`. Persist as nullable JSONB with a list filter index; expose on session responses and list via `source_type` / `source_id`. Schedule dispatch sets source on create; public create/update do not accept it.
- 5d72138: Keep `npx @truefoundry/trueforge` working on native Windows: import Kysely migrations with `pathToFileURL`, and keep sandbox guest paths POSIX. Source development stays Unix/WSL; CI also runs unit and SQLite store tests on Windows.

## 0.2.0-rc.1

### Minor Changes

- a70543b: Agent access is decided only by the `Authorizer`: standalone/OIDC lets everyone list and use agents and restricts update/delete to the creator; TrueFoundry uses external permissions api.

  You can read a session, turn, events, metrics, schedule, or its runs if you created it, or if you manage the named agent it is bound to. Creating still requires permission to use that agent. Only the creator can update, delete, or cancel a session, create a turn, or download sandbox files. Only the creator can update, delete, pause, resume, or run a schedule. An OIDC settings admin can no longer see other users' schedules.

- 9bfcdaa: Replace string creator fields (`created_by` / `triggered_by`) with a non-null `created_by_subject` JSON object on agent, session, schedule, and schedule_run. Ownership and list filters use `tenant_id` + `created_by_subject.subject_id`.
- 8f1a2dc: [truefoundry] Add a TrueFoundry-managed model registry. When `TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL` is set, models are listed from the TrueFoundry ServiceFoundry server and turns are routed through the tenant's default AI Gateway with the caller's token. Mutually exclusive with OIDC. Supports internal mutual TLS to the ServiceFoundry server via `TRUEFOUNDRY_MTLS_ENABLED`/`TRUEFOUNDRY_MTLS_CERTS_DIR`.

### Patch Changes

- d89b2ff: Persist zero-initialized metrics on agent sessions.
- 172bf14: Add caller-scoped session metrics meters, charts, and chart-data under `/internal/metrics` via a server-owned `ISessionMetricsStore`.
- d89b2ff: Fold session metrics totals on createTurn and terminal writes.
- c40129c: Cap Daytona status-refresh calls at 1 minute so a stalled provider cannot hang request handlers.
- 38ce068: Add tenant-unique optional session `external_id`, `Sessions.getOrCreateByExternalId`, and an idempotent `POST /internal/sessions/get-or-create-by-external-id` endpoint and SDK method.
- b654052: Add caller-owned session `metadata` (`Record<string, string>` with size limits) on create, update, and read. Persist as a new `session.metadata` jsonb column; leave session `custom` unchanged.

## 0.2.0-rc.0

### Minor Changes

- 0297727: Add context-management compaction triggers with model-aware defaults and migrate persisted legacy token thresholds.

### Patch Changes

- 940c4e5: Prefer MCP Python SDK 2.0 snake_case tool annotation fields, with camelCase fallback for older SDKs, without changing destructive-tool detection behavior.
- a655537: Update published dependency ranges (AI SDK, Hono, MCP SDK, Redis, assistant-ui, and related packages).

## 0.1.4

### Patch Changes

- 42eee39: Enable a standalone in-memory local sandbox fallback (no settings row), persist fancy `v1:type:raw` sandbox ids, drop tenant-prefix ownership checks, keep TFY sandbox writes cwd-relative (no `/opt` / `/usr/local`), let each sandbox provider own PATH (no hardcoded Daytona tail in Sandbox), and grant only the Code Mode socket parent in SRT (not host `/tmp`).
- d7a640f: Align OpenAPI type names across AgentSpec, settings, catalogs, and chat pickers: Catalog/Configured/Available resource views, AgentSpec nested Model/Skill/InitialUserMessage, Put*Request → Update*Request, MCP acronym casing, GetMeResponse, and explicit names for nested AgentSpec/capabilities schemas.
- 7ae5376: Update SANDBOX_IMAGE_URI to the image pushed by CI.
- 889caca: Persist `model.message` with omitted null content and deferred `call_tool` wrapper `tool_info`, matching the live stream.
- 2ca7fb2: Remove unused `config.sandbox.network_policy` (git auth inject) from the public AgentSpec.
- 43d780e: Load SANDBOX_IMAGE_URI from sandboxImage.json so CI can rewrite the pin.

## 0.1.4-rc.0

### Patch Changes

- 42eee39: Enable a standalone in-memory local sandbox fallback (no settings row), persist fancy `v1:type:raw` sandbox ids, drop tenant-prefix ownership checks, keep TFY sandbox writes cwd-relative (no `/opt` / `/usr/local`), let each sandbox provider own PATH (no hardcoded Daytona tail in Sandbox), and grant only the Code Mode socket parent in SRT (not host `/tmp`).
- d7a640f: Align OpenAPI type names across AgentSpec, settings, catalogs, and chat pickers: Catalog/Configured/Available resource views, AgentSpec nested Model/Skill/InitialUserMessage, Put*Request → Update*Request, MCP acronym casing, GetMeResponse, and explicit names for nested AgentSpec/capabilities schemas.
- 7ae5376: Update SANDBOX_IMAGE_URI to the image pushed by CI.
- 889caca: Persist `model.message` with omitted null content and deferred `call_tool` wrapper `tool_info`, matching the live stream.
- 2ca7fb2: Remove unused `config.sandbox.network_policy` (git auth inject) from the public AgentSpec.
- 43d780e: Load SANDBOX_IMAGE_URI from sandboxImage.json so CI can rewrite the pin.

## 0.1.3

### Patch Changes

- 08700d1: Pin `mcp==1.29.0` in the sandbox image so Code Mode can import `mcp.types`.
- c546350: Pass `tenantName` on `SandboxOptions` instead of injecting `TFY_TENANT_NAME` via exec env.

## 0.1.2

### Patch Changes

- 363a522: Wire shared sandbox Code Mode once in SessionHandle from main toolSets before building threads.
- 5b981ab: Cancel a session even when the owning executor is gone (restart) or Redis cannot confirm abort. Freeze the running turn in the store so a new turn can start. `freezeAndGetTurn` now takes the cancellation reason (barge-in stays `cancelled-for-next-turn`; explicit cancel stays `client-cancelled`). Redis timeout and transport failures still freeze, with a warning that the cancel is not clean.

## 0.1.1

### Patch Changes

- 69237db: Await Daytona snapshot registration on sandbox provider configure so auth failures return 422 instead of a false pending status, and keep GET status refreshes persisted.
- 7783fc0: Instruct ask_user_question to mark a first option as (Recommended) when context clearly favors one.

## 0.1.0

### Minor Changes

- b56c003: Initial 0.1.0-rc.1 prerelease of all public packages.

## 0.1.0-rc.0

### Minor Changes

- b56c003: Initial 0.1.0-rc.1 prerelease of all public packages.
