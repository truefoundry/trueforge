# @truefoundry/trueforge-assistant-ui-runtime

## 0.191.0

### Patch Changes

- 8c0b149: Hide Add artifact and Save as artifact when the agent or chat has Artifacts turned off, when a resumed draft spec failed to load, or when a saved session has no agent to confirm the setting with. Keep Save available when a named-agent Artifacts lookup fails, and keep the last confirmed setting if a later refresh fails.

  Show a static file card (name, type, download) in chat for artifacts and sandbox files without an inline preview, and a "No preview available" state in the preview panel.

- 54855ff: Fetch the model listing on the Models settings tab only when Auto routing is shown, show saved context limits otherwise, and keep the provider lists visible when a refetch fails.
- 2ea8b7f: Add artifact sharing: an artifact access server port (viewer, editor and manager roles) with a role-assignments adapter, and a share popover with a copyable link and a role menu. Share is available from the artifacts table, the preview header and the session artifacts list, and a dedicated share route opens shared previews maximized.
- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.

  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.

- c1c6775: Show agent icon and name under the chat title in the history hover tip; place Agents, Schedules, schedule task, and agents-registry name tooltips below and text-anchored.
- 6e13ef7: Add Delete to the Artifacts page row menu, shown to artifact managers. It asks for confirmation, then removes the artifact and its files. `ArtifactServer` gains `deleteArtifact`.

  Artifact preview, folder list and deep-link errors now show the API's own message instead of fixed access and not-found copy.

- 54855ff: The Models settings page no longer calls `GET /models`, on load or after a save. It reads Auto routing tiers and context limits from the provider list, or from the gateway catalog when no TrueFoundry models are selected. In TrueFoundry mode, saving or removing models no longer lists the providers again, so it doesn't wait for a second gateway read.
- 0908261: Start the 0.191.0 release candidate line.
- 26aaa41: In TrueFoundry mode, Settings > Models lets an admin choose which gateway models TrueForge may use. `+ Add Models` opens an account and model picker, and each row has a remove button with a confirmation. Selected models the gateway no longer lists show "Unavailable in TrueFoundry" and can still be removed. Auto is configured on the same provider-grouped rows, with the Use-in-Auto switch and tier columns. When no allow-list is stored, every gateway model stays reachable and Auto can be turned on from that full catalog. Saving an empty picker selection asks before clearing the allow-list. A catalog load failure no longer opens the standalone provider editor, and model-load errors stay visible if Auto settings also fail.

## 0.191.0-rc.3

### Patch Changes

- 54855ff: Fetch the model listing on the Models settings tab only when Auto routing is shown, show saved context limits otherwise, and keep the provider lists visible when a refetch fails.
- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.

  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.

- 54855ff: The Models settings page no longer calls `GET /models`, on load or after a save. It reads Auto routing tiers and context limits from the provider list, or from the gateway catalog when no TrueFoundry models are selected. In TrueFoundry mode, saving or removing models no longer lists the providers again, so it doesn't wait for a second gateway read.

## 0.191.0-rc.2

### Patch Changes

- 8c0b149: Hide Add artifact and Save as artifact when the agent or chat has Artifacts turned off, when a resumed draft spec failed to load, or when a saved session has no agent to confirm the setting with. Keep Save available when a named-agent Artifacts lookup fails, and keep the last confirmed setting if a later refresh fails.

  Show a static file card (name, type, download) in chat for artifacts and sandbox files without an inline preview, and a "No preview available" state in the preview panel.

## 0.191.0-rc.1

### Patch Changes

- 2ea8b7f: Add artifact sharing: an artifact access server port (viewer, editor and manager roles) with a role-assignments adapter, and a share popover with a copyable link and a role menu. Share is available from the artifacts table, the preview header and the session artifacts list, and a dedicated share route opens shared previews maximized.
- c1c6775: Show agent icon and name under the chat title in the history hover tip; place Agents, Schedules, schedule task, and agents-registry name tooltips below and text-anchored.
- 6e13ef7: Add Delete to the Artifacts page row menu, shown to artifact managers. It asks for confirmation, then removes the artifact and its files. `ArtifactServer` gains `deleteArtifact`.

  Artifact preview, folder list and deep-link errors now show the API's own message instead of fixed access and not-found copy.

- Start the 0.191.0 release candidate line.
- 26aaa41: In TrueFoundry mode, Settings > Models lets an admin choose which gateway models TrueForge may use. `+ Add Models` opens an account and model picker, and each row has a remove button with a confirmation. Selected models the gateway no longer lists show "Unavailable in TrueFoundry" and can still be removed. Auto is configured on the same provider-grouped rows, with the Use-in-Auto switch and tier columns. When no allow-list is stored, every gateway model stays reachable and Auto can be turned on from that full catalog. Saving an empty picker selection asks before clearing the allow-list. A catalog load failure no longer opens the standalone provider editor, and model-load errors stay visible if Auto settings also fail.

## 0.190.0

### Patch Changes

- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 2ec802b: Show the wall-clock time of each Agent steps group on the right of its header.
- 5ee1b1d: Add `config.artifacts.enabled` to the agent spec (default `false`, requires the sandbox); when on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`. Capabilities report artifacts as `disabled` when the feature flag is on but no sandbox is available.
- 563706b: Show calls made by a Code Mode script one level below the sandbox card that ran them, and add metrics for Code Mode approval wait time, pending approvals, refused calls, and dispatch failures.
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

- 5d5cb73: Add capability-gated artifact attachment in the composer plus menu, with a searchable infinite-scroll picker, file/folder attachment icons, and a session artifacts panel header separator.
- c67b6e4: Emit resolved MCP tool info for deferred `call_tool` invocations on their finish stream delta and persist the resolved tool info on the final `model.message` event.
- 3e208c4: New chats with a sandbox send `config.artifacts.enabled: true` when artifacts are enabled for the tenant.
- e126450: Auto model routing now works in open source mode. Configure a decision model under Settings → Models, then choose the models Auto may pick from.
- b896c81: Tool calls covered by an approval policy now clear from their own user.tool_approval events instead of the client matching the policy against pending calls. A call that already has a result is no longer shown as waiting for approval.
- 3e208c4: Start the 0.190.0 release candidate line.
- d3e5d8e: Show the running loader after a paused turn is resumed.
- d65a7ec: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.
- 6cc7e81: Built-in tool calls now always include the name of the server that provides them.
- a0d68aa: Tool info accepts `trueforge-system` as an alias of `truefoundry-system` for built-in tools. The server continues emitting `truefoundry-system`, and the UI runtime treats both as the same type.

## 0.190.0-rc.1

### Patch Changes

- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 2ec802b: Show the wall-clock time of each Agent steps group on the right of its header.
- 5ee1b1d: Add `config.artifacts.enabled` to the agent spec (default `false`, requires the sandbox); when on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`. Capabilities report artifacts as `disabled` when the feature flag is on but no sandbox is available.
- 563706b: Show calls made by a Code Mode script one level below the sandbox card that ran them, and add metrics for Code Mode approval wait time, pending approvals, refused calls, and dispatch failures.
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

- 5d5cb73: Add capability-gated artifact attachment in the composer plus menu, with a searchable infinite-scroll picker, file/folder attachment icons, and a session artifacts panel header separator.
- c67b6e4: Emit resolved MCP tool info for deferred `call_tool` invocations on their finish stream delta and persist the resolved tool info on the final `model.message` event.
- 3e208c4: New chats with a sandbox send `config.artifacts.enabled: true` when artifacts are enabled for the tenant.
- e126450: Auto model routing now works in open source mode. Configure a decision model under Settings → Models, then choose the models Auto may pick from.
- b896c81: Tool calls covered by an approval policy now clear from their own user.tool_approval events instead of the client matching the policy against pending calls. A call that already has a result is no longer shown as waiting for approval.
- Start the 0.190.0 release candidate line.
- d3e5d8e: Show the running loader after a paused turn is resumed.
- d65a7ec: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.
- 6cc7e81: Built-in tool calls now always include the name of the server that provides them.
- a0d68aa: Tool info accepts `trueforge-system` as an alias of `truefoundry-system` for built-in tools. The server continues emitting `truefoundry-system`, and the UI runtime treats both as the same type.

## 0.189.0

### Patch Changes

- 28abc85: Open folder artifacts on their entry file, with the file list beside it, and expand a folder in the session card to preview its entry file. Show an access message when an artifact or its files are refused (403) and a not-found message on 404, instead of a generic failure. Show artifact size in the Artifacts table, drop its Created by column, and show file modified times in the folder tree. Renaming an artifact keeps its cached file listings. `Artifact.filesMetadata.sizeBytes` and `entryPoint` are no longer nullable, `ArtifactFile` gains `lastModified`, and `ArtifactServer` drops the unsupported `deleteArtifact` and `readArtifactFile` `version`.
- 28abc85: `Artifact` carries `filesMetadata` (`isDir`, `sizeBytes`, `entryPoint`) from the get, list and session list responses, replacing `isDir` and `ArtifactDetail`. `ArtifactServer.getArtifact` resolves an `Artifact`, and `ArtifactServer` gains `listArtifactFiles`. The harness adapter wires get, list files and `readArtifactFile` (by path, defaulting to the entry file). A single-file artifact previews its entry file by extension. A folder artifact previews with its file list beside the open file (hidden when maximized), shows folder and file icons, and has no Download action. The session artifacts card shows a loading skeleton and lists a folder's files as an expandable tree; picking a file previews just that file. Folder listings are cached per artifact version.
- 0ac38fc: Expose `artifacts` on get-capabilities with the same `status` field as auto model routing. The `ARTIFACTS` env flag reports `enabled` or `not_configured`; `disabled` is reserved for an explicit configuration switch. The UI shows Artifacts chrome when that status is `enabled`.
- eec623d: Add an Artifacts page after Environments. The standalone app shows it when `VITE_ENABLE_ARTIFACTS=true`. The list reads `GET /api/v1/artifacts` with name search, and rename calls the update route. Preview, delete, share, and file read stay unwired until those routes exist.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- 2fe8e55: Tenant admins now see an "Auto is available" prompt when Auto is switched off, with a shortcut to the Models settings where it can be configured.
- fc563ab: Fix New Chat staying stuck on "Loading environment…" after switching from a session, so pasted or typed messages can submit again.
- 7bd6886: Start the 0.189.0 release candidate line.
- e15b095: Rename the `not_configured` status to `not_supported` for `artifacts` and `auto_model_routing` in the get-capabilities response.
- 28abc85: Show a session Artifacts card in the chat with type labels, "Show N more", and expandable folder rows for files that share a directory. `ArtifactServer` gains `listSessionArtifacts`. Add an Artifacts button before Share in the chat header, shown once the session has artifacts, to hide or show the session artifacts card. Use the Lucide `image` icon for image artifacts in the session tree and file preview header.
- d75ebc1: Session lists, details, and history are cached through the server query client and never leak across a server swap. Send stays blocked for an unavailable model while skills and connectors load.
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- d702da5: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.

## 0.189.0-rc.2

### Patch Changes

- d702da5: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.

## 0.189.0-rc.1

### Patch Changes

- 28abc85: Open folder artifacts on their entry file, with the file list beside it, and expand a folder in the session card to preview its entry file. Show an access message when an artifact or its files are refused (403) and a not-found message on 404, instead of a generic failure. Show artifact size in the Artifacts table, drop its Created by column, and show file modified times in the folder tree. Renaming an artifact keeps its cached file listings. `Artifact.filesMetadata.sizeBytes` and `entryPoint` are no longer nullable, `ArtifactFile` gains `lastModified`, and `ArtifactServer` drops the unsupported `deleteArtifact` and `readArtifactFile` `version`.
- 28abc85: `Artifact` carries `filesMetadata` (`isDir`, `sizeBytes`, `entryPoint`) from the get, list and session list responses, replacing `isDir` and `ArtifactDetail`. `ArtifactServer.getArtifact` resolves an `Artifact`, and `ArtifactServer` gains `listArtifactFiles`. The harness adapter wires get, list files and `readArtifactFile` (by path, defaulting to the entry file). A single-file artifact previews its entry file by extension. A folder artifact previews with its file list beside the open file (hidden when maximized), shows folder and file icons, and has no Download action. The session artifacts card shows a loading skeleton and lists a folder's files as an expandable tree; picking a file previews just that file. Folder listings are cached per artifact version.
- 0ac38fc: Expose `artifacts` on get-capabilities with the same `status` field as auto model routing. The `ARTIFACTS` env flag reports `enabled` or `not_configured`; `disabled` is reserved for an explicit configuration switch. The UI shows Artifacts chrome when that status is `enabled`.
- eec623d: Add an Artifacts page after Environments. The standalone app shows it when `VITE_ENABLE_ARTIFACTS=true`. The list reads `GET /api/v1/artifacts` with name search, and rename calls the update route. Preview, delete, share, and file read stay unwired until those routes exist.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- 2fe8e55: Tenant admins now see an "Auto is available" prompt when Auto is switched off, with a shortcut to the Models settings where it can be configured.
- fc563ab: Fix New Chat staying stuck on "Loading environment…" after switching from a session, so pasted or typed messages can submit again.
- Start the 0.189.0 release candidate line.
- e15b095: Rename the `not_configured` status to `not_supported` for `artifacts` and `auto_model_routing` in the get-capabilities response.
- 28abc85: Show a session Artifacts card in the chat with type labels, "Show N more", and expandable folder rows for files that share a directory. `ArtifactServer` gains `listSessionArtifacts`. Add an Artifacts button before Share in the chat header, shown once the session has artifacts, to hide or show the session artifacts card. Use the Lucide `image` icon for image artifacts in the session tree and file preview header.
- d75ebc1: Session lists, details, and history are cached through the server query client and never leak across a server swap. Send stays blocked for an unavailable model while skills and connectors load.
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.

## 0.187.0

### Patch Changes

- c09039b: The agent config model picker can switch an agent to Auto and choose its candidate models. Auto sits above the provider list, and a warning label on the candidates explains when saved models are no longer in the workspace list, with Review changes and Sync with workspace actions on hover.
  Model picker rows now carry `properties.autoRouting`.
- bf0fa02: The agent spec `model` is now `{ type: "fixed", name, params? }` or `{ type: "auto", candidate_models }` (4 to 10 models).
  A migration rewrites saved agents and inline sessions. Requests without `type` still work.
- 3a10a28: Report agent metrics as a pair: the caller's own figures plus the agent-wide ones, which are null when the caller may not see other users' sessions. The agent library spend column now shows "yours / total", with a dash when the total is withheld.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- fd24f4c: The Auto model routing settings card shows which tiers each selected model covers, warns when a tier has no model, and locks models that do not support Auto routing with the reason on hover.
  Model picker rows now carry `properties.autoRouting`.
- 7f02071: Keep agent-builder sessions in Chat History and reopen them in Agent Builder with their saved config; normal chats keep the existing chat flow.
- 0790a1a: The first time Auto model routing is enabled for a tenant, New Chat switches the draft model preference to Auto once. A stored marker keeps later model choices from being overwritten. The model picker shows a hover tooltip explaining Auto routing. Draft spec updates made back to back before a re-render now build on each other instead of the last one winning.
- 85eee2c: Keep a context summarization abandoned by steering on the cancelled turn, so the next message does not show a second stuck "Summarizing context..." row.
- 1f8966c: Show a denied tool call's result as `reason` instead of `error`.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- f301505: Rewind Try Again from the open chat when the parent turn is already loaded, instead of refetching that turn and its events before the new reply starts.
- 2edb343: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- 62aae0c: Start the 0.187.0 release candidate line.
- 25a7dd7: Render `thread.switch_model` in the chat thread as an expandable Agent steps row with the event JSON, mirroring context compaction.
- 9bff4a3: Try Again and edit rewind from the loaded history when the parent turn is loaded, even if older turns are still on history pages. When the parent is not loaded, the fallback fetches only the newest window of its chain instead of downloading every earlier page before the new reply starts.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.
- f90acdb: Ask before turning off tenant web search or deleting a chat from history. Show last-turn status on session lists (warning/failure dots, running title shimmer and jumping dots, desktop full-title hover tip), and sync Chat History status when the live thread starts or finishes so polling resumes after idle/done rows. The shared text shimmer also updates the assistant "Working..." indicator in light mode.
- a218542: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.

## 0.187.0-rc.2

### Patch Changes

- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.

## 0.187.0-rc.1

### Patch Changes

- c09039b: The agent config model picker can switch an agent to Auto and choose its candidate models. Auto sits above the provider list, and a warning label on the candidates explains when saved models are no longer in the workspace list, with Review changes and Sync with workspace actions on hover.
  Model picker rows now carry `properties.autoRouting`.
- bf0fa02: The agent spec `model` is now `{ type: "fixed", name, params? }` or `{ type: "auto", candidate_models }` (4 to 10 models).
  A migration rewrites saved agents and inline sessions. Requests without `type` still work.
- 3a10a28: Report agent metrics as a pair: the caller's own figures plus the agent-wide ones, which are null when the caller may not see other users' sessions. The agent library spend column now shows "yours / total", with a dash when the total is withheld.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- fd24f4c: The Auto model routing settings card shows which tiers each selected model covers, warns when a tier has no model, and locks models that do not support Auto routing with the reason on hover.
  Model picker rows now carry `properties.autoRouting`.
- 7f02071: Keep agent-builder sessions in Chat History and reopen them in Agent Builder with their saved config; normal chats keep the existing chat flow.
- 0790a1a: The first time Auto model routing is enabled for a tenant, New Chat switches the draft model preference to Auto once. A stored marker keeps later model choices from being overwritten. The model picker shows a hover tooltip explaining Auto routing. Draft spec updates made back to back before a re-render now build on each other instead of the last one winning.
- 85eee2c: Keep a context summarization abandoned by steering on the cancelled turn, so the next message does not show a second stuck "Summarizing context..." row.
- 1f8966c: Show a denied tool call's result as `reason` instead of `error`.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- f301505: Rewind Try Again from the open chat when the parent turn is already loaded, instead of refetching that turn and its events before the new reply starts.
- 2edb343: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- Start the 0.187.0 release candidate line.
- 25a7dd7: Render `thread.switch_model` in the chat thread as an expandable Agent steps row with the event JSON, mirroring context compaction.
- 9bff4a3: Try Again and edit rewind from the loaded history when the parent turn is loaded, even if older turns are still on history pages. When the parent is not loaded, the fallback fetches only the newest window of its chain instead of downloading every earlier page before the new reply starts.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.

## 0.186.0

### Patch Changes

- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 2edb343: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- f90acdb: Ask before turning off tenant web search or deleting a chat from history. Show last-turn status on session lists (warning/failure dots, running title shimmer and jumping dots, desktop full-title hover tip), and sync Chat History status when the live thread starts or finishes so polling resumes after idle/done rows. The shared text shimmer also updates the assistant "Working..." indicator in light mode.
- a218542: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.

## 0.186.0-rc.1

### Patch Changes

- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 2edb343: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- f90acdb: Ask before turning off tenant web search or deleting a chat from history. Show last-turn status on session lists (warning/failure dots, running title shimmer and jumping dots, desktop full-title hover tip), and sync Chat History status when the live thread starts or finishes so polling resumes after idle/done rows. The shared text shimmer also updates the assistant "Working..." indicator in light mode.
- a218542: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.

## 0.185.0

### Patch Changes

- 5714397: Add a Memory toggle to the agent builder, shown once the tenant has a memory provider. In OSS, admins configure Zep in Settings → Memory (`/api/v1/settings/memory-providers`); in TrueFoundry mode it comes from `TRUEFOUNDRY_MEMORY_*` env. A tenant-wide memory switch, off by default, gates memory in chats, ingestion, and agent specs.
- 11c7a95: Fill the first-chat sidebar title from GET /sessions via generateTitle instead of a rename PATCH that Ask TFY rejects.
- 660f649: Remove the deprecated session `shared` field and PATCH sharing flow in favor of access grants, and drop the unused `session.shared` database column. Rename the exported `CreatedBySubject` schema/type to `Subject` without changing creator fields. These API and type removals are breaking changes for consumers.
- 57ef77a: Make the list session events and list turn events page size configurable.

  - `LIST_EVENTS_PAGE_LIMIT_MAX` (default 500) sets the default and max `limit` for `GET /sessions/{session_id}/events` and `GET /sessions/{session_id}/turns/{turn_id}/events`. Larger values return 400.
  - The `listEvents`, `listTurnEvents`, and `listSessionEvents` server ports no longer take `limit`; the server setting controls the page size.

- 0a9699f: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- c5dea02: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- 236d74b: Group tools issued in the same model step under an “N tool calls in parallel” row in Agent steps (including nested sub-agent transcripts). Sub-agent steps now draw a tree branch per step instead of a plain vertical line.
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

- 5e1e78f: Let admins turn sandbox environments off and choose which one is the default.

  - Sandbox environments carry `enabled` and `is_default`, changed through `PATCH /api/v1/sandbox-environments/{name}` with those fields. PUT still only updates the definition and creates a version.
  - A disabled environment stays listed and keeps working for chats and agents that already name it, but cannot be newly selected. It also cannot be made the default.
  - Saving an agent is the exception: create and update return 422 while the named environment is disabled, even if the agent already named it, so an edit cannot leave an agent pointing at an environment nobody may select. Running an agent that already names one is unaffected.
  - Setting `is_default` reads the target's `enabled` flag under the same lock that guards the write, so a disable committed just beforehand can no longer hand the default slot to a disabled environment and drop the previous default.
  - A draft keeps an environment that is still building or whose last build failed, instead of being moved to the tenant default. Only an environment that has left the catalog or been disabled is replaced, since those are the ones no chat may run on.
  - Choosing the default is admin-only, since every chat or agent that names no environment follows it. Enabling and disabling a single environment stays open to its creator.
  - Disabling the default releases the default slot, leaving the tenant without one until another is chosen. Bootstrap only claims the slot when it first creates the environment, so a cleared default is not restored on restart.
  - New chats and agents start with the environment flagged as default already selected by name, so a later change of default does not move work that was already started. With no default, they start with no environment.
  - API callers that omit the environment still resolve the flagged default at request time, rather than the environment named `trueforge-sandbox-env`.
  - The default environment cannot be deleted; delete returns 409 on the flagged row.
  - The reserved platform-provisioned environment (named `trueforge-sandbox-env`) can only be turned on or off: delete returns 409 on it and create/update reject the reserved name.
  - The environment pickers list every environment. Ones that cannot be picked - disabled, still building, or failed - are greyed out and say why on hover. A remembered environment that has left the catalog is repointed at the default.
  - `capabilities.sandbox.enabled` now reflects any enabled, ready environment instead of only the one named `trueforge-sandbox-env`.
  - Enabling, disabling, or changing the default no longer moves an environment's `updated_at`, which tracks edits to its definition.
  - Hovering the `Default` badge on the Envs page explains that agents without an environment run in that one.
  - The row actions menu on the Envs page always lists Edit, Set as default, Enable/Disable, and Delete. Ones that do not apply to that row are greyed out and say why on hover, instead of disappearing.
  - With no selectable environment, the new-chat and agent-builder pickers say none exist instead of offering a `Default` entry that resolves to nothing.

- 8ef66cc: Replace the session sharing capability's enabled flag with required tenant or subject granularity across the API and UI contracts, and use subject granularity to enable user invitations.
- c5dea02: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- 2343fe7: Treat empty create_sub_agent tool.response as a completed tool call so finished sub-agent cards stop showing Working… while sibling agents are still running.
- c5dea02: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.

## 0.185.0-rc.3

### Patch Changes

- 0a9699f: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.

## 0.185.0-rc.2

### Patch Changes

- c5dea02: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- c5dea02: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- c5dea02: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.

## 0.185.0-rc.1

### Patch Changes

- 5714397: Add a Memory toggle to the agent builder, shown once the tenant has a memory provider. In OSS, admins configure Zep in Settings → Memory (`/api/v1/settings/memory-providers`); in TrueFoundry mode it comes from `TRUEFOUNDRY_MEMORY_*` env. A tenant-wide memory switch, off by default, gates memory in chats, ingestion, and agent specs.
- 11c7a95: Fill the first-chat sidebar title from GET /sessions via generateTitle instead of a rename PATCH that Ask TFY rejects.
- 660f649: Remove the deprecated session `shared` field and PATCH sharing flow in favor of access grants, and drop the unused `session.shared` database column. Rename the exported `CreatedBySubject` schema/type to `Subject` without changing creator fields. These API and type removals are breaking changes for consumers.
- 57ef77a: Make the list session events and list turn events page size configurable.

  - `LIST_EVENTS_PAGE_LIMIT_MAX` (default 100) sets the default and max `limit` for `GET /sessions/{session_id}/events` and `GET /sessions/{session_id}/turns/{turn_id}/events`. Larger values return 400.
  - The `listEvents`, `listTurnEvents`, and `listSessionEvents` server ports no longer take `limit`; the server setting controls the page size.

- 236d74b: Group tools issued in the same model step under an “N tool calls in parallel” row in Agent steps (including nested sub-agent transcripts). Sub-agent steps now draw a tree branch per step instead of a plain vertical line.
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

- 5e1e78f: Let admins turn sandbox environments off and choose which one is the default.

  - Sandbox environments carry `enabled` and `is_default`, changed through `PATCH /api/v1/sandbox-environments/{name}` with those fields. PUT still only updates the definition and creates a version.
  - A disabled environment stays listed and keeps working for chats and agents that already name it, but cannot be newly selected. It also cannot be made the default.
  - Saving an agent is the exception: create and update return 422 while the named environment is disabled, even if the agent already named it, so an edit cannot leave an agent pointing at an environment nobody may select. Running an agent that already names one is unaffected.
  - Setting `is_default` reads the target's `enabled` flag under the same lock that guards the write, so a disable committed just beforehand can no longer hand the default slot to a disabled environment and drop the previous default.
  - A draft keeps an environment that is still building or whose last build failed, instead of being moved to the tenant default. Only an environment that has left the catalog or been disabled is replaced, since those are the ones no chat may run on.
  - Choosing the default is admin-only, since every chat or agent that names no environment follows it. Enabling and disabling a single environment stays open to its creator.
  - Disabling the default releases the default slot, leaving the tenant without one until another is chosen. Bootstrap only claims the slot when it first creates the environment, so a cleared default is not restored on restart.
  - New chats and agents start with the environment flagged as default already selected by name, so a later change of default does not move work that was already started. With no default, they start with no environment.
  - API callers that omit the environment still resolve the flagged default at request time, rather than the environment named `trueforge-sandbox-env`.
  - The default environment cannot be deleted; delete returns 409 on the flagged row.
  - The reserved platform-provisioned environment (named `trueforge-sandbox-env`) can only be turned on or off: delete returns 409 on it and create/update reject the reserved name.
  - The environment pickers list every environment. Ones that cannot be picked - disabled, still building, or failed - are greyed out and say why on hover. A remembered environment that has left the catalog is repointed at the default.
  - `capabilities.sandbox.enabled` now reflects any enabled, ready environment instead of only the one named `trueforge-sandbox-env`.
  - Enabling, disabling, or changing the default no longer moves an environment's `updated_at`, which tracks edits to its definition.
  - Hovering the `Default` badge on the Envs page explains that agents without an environment run in that one.
  - The row actions menu on the Envs page always lists Edit, Set as default, Enable/Disable, and Delete. Ones that do not apply to that row are greyed out and say why on hover, instead of disappearing.
  - With no selectable environment, the new-chat and agent-builder pickers say none exist instead of offering a `Default` entry that resolves to nothing.

- 8ef66cc: Replace the session sharing capability's enabled flag with required tenant or subject granularity across the API and UI contracts, and use subject granularity to enable user invitations.
- 2343fe7: Treat empty create_sub_agent tool.response as a completed tool call so finished sub-agent cards stop showing Working… while sibling agents are still running.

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

- ecb51f7: Share sessions with specific users when capabilities report `session_sharing.users`: Harness implements the session access port (invite search, grants, revoke); tenant-wide access still uses the session `shared` flag.
- 61872ac: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.

## 0.183.0-rc.2

### Patch Changes

- 61872ac: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.

## 0.183.0-rc.1

### Patch Changes

- ecb51f7: Share sessions with specific users when capabilities report `session_sharing.users`: Harness implements the session access port (invite search, grants, revoke); tenant-wide access still uses the session `shared` flag.

## 0.182.0

### Patch Changes

- 48efe38: Show context compaction in chat agent steps as Summarizing/Summarized context with expandable event JSON, and mark Summary on the session event timeline.
- cc28923: Stamp `tfg.source: ui` metadata on UI-created sessions and filter Chat History on it so scheduled sessions are hidden by default.
- 834d1f6: Show the model catalog warning in the composer and agent-config model pickers when reasoning effort or context length is not configured.
- ee31bcd: Fix older chat history not rendering when a session event page ends mid-turn: the split turn is now held and joined with the next older page instead of being dropped.
- ae7c705: Share sessions with specific users when capabilities report `session_sharing.users`: Harness implements the session access port (invite search, grants, revoke); tenant-wide access still uses the session `shared` flag.
- ac5c91f: Render in-progress tip turns in session detail from already-loaded events and show that the turn may still be incomplete.

## 0.182.0-rc.2

### Patch Changes

- ae7c705: Share sessions with specific users when capabilities report `session_sharing.users`: Harness implements the session access port (invite search, grants, revoke); tenant-wide access still uses the session `shared` flag.

## 0.182.0-rc.1

### Patch Changes

- 48efe38: Show context compaction in chat agent steps as Summarizing/Summarized context with expandable event JSON, and mark Summary on the session event timeline.
- cc28923: Stamp `tfg.source: ui` metadata on UI-created sessions and filter Chat History on it so scheduled sessions are hidden by default.
- 834d1f6: Show the model catalog warning in the composer and agent-config model pickers when reasoning effort or context length is not configured.
- ee31bcd: Fix older chat history not rendering when a session event page ends mid-turn: the split turn is now held and joined with the next older page instead of being dropped.
- ac5c91f: Render in-progress tip turns in session detail from already-loaded events and show that the turn may still be incomplete.

## 0.181.0

### Patch Changes

- 9bed345: Emit `thread.context_compaction_started` / `thread.context_compaction_finished` around context compaction (trigger, usage, duration_ms).
- 2b88c4b: Paint a loaded session from its events window before confirming the tip, and stop fetching the oldest turn to decide whether that tip is still running. A send that applies its message in that window is kept, a send that fails before then still lets the load finish, and a tip that finishes before its done event is still shown.
- 90c7b1c: Unify admin checks with `hasAdminRole` (tenant-admin in TrueFoundry) and gate sandbox environment create to admins while allowing the creator or an admin to update or delete. Expose schedule and sandbox environment `MANAGE`/`DELETE` (and tenant `sandbox_environment` `CREATE`) via list-permissions so the UI matches the API; settings access remains disabled in TrueFoundry via `canAccessSettings`.
- 36f95f5: Open the linked session in the Sessions page when clicking a schedule run on the Schedules page.
- 457d16e: Show the model name in each turn header of the session view.
- 28f5105: Stop showing a "cancelled" banner on a turn that paused for user input when the user sends a new message instead of answering.

## 0.181.0-rc.1

### Patch Changes

- 9bed345: Emit `thread.context_compaction_started` / `thread.context_compaction_finished` around context compaction (trigger, usage, duration_ms).
- 2b88c4b: Paint a loaded session from its events window before confirming the tip, and stop fetching the oldest turn to decide whether that tip is still running. A send that applies its message in that window is kept, a send that fails before then still lets the load finish, and a tip that finishes before its done event is still shown.
- 90c7b1c: Unify admin checks with `hasAdminRole` (tenant-admin in TrueFoundry) and gate sandbox environment create to admins while allowing the creator or an admin to update or delete. Expose schedule and sandbox environment `MANAGE`/`DELETE` (and tenant `sandbox_environment` `CREATE`) via list-permissions so the UI matches the API; settings access remains disabled in TrueFoundry via `canAccessSettings`.
- 36f95f5: Open the linked session in the Sessions page when clicking a schedule run on the Schedules page.
- 457d16e: Show the model name in each turn header of the session view.
- 28f5105: Stop showing a "cancelled" banner on a turn that paused for user input when the user sends a new message instead of answering.

## 0.180.0

### Patch Changes

- 5d9b938: Paint a loaded session from its events window before confirming the tip, and stop fetching the oldest turn to decide whether that tip is still running. A send that applies its message in that window is kept, a send that fails before then still lets the load finish, and a tip that finishes before its done event is still shown.
- aa58442: Reject folder drops in chat attachments so they cannot block message send.
- c6ef7d1: Adopt the loaded session agent spec when resuming chat history so New Chat draft edits no longer PATCH over the saved sandbox environment; lock composer environment selection after a session exists; read/write sandbox `environmentName` so resumed chats show the correct environment; and keep showing a deleted environment from the agent spec.
- 5c22006: Show the session creator avatar in the sessions list meta row, with the subject name on hover.
- e4caefb: Surface cancelled turn reasons and failed sub-agents on the Agent Sessions timeline and metrics; project unfinished nested sub-agents as cancelled when the parent turn is already terminal, remap abort-shaped child thread.done errors (e.g. LLM stream aborted) to cancelled on cancelled turns, and close unfinished sub-agent chart bars at turn.done when thread.done is missing.

## 0.180.0-rc.2

### Patch Changes

- 5d9b938: Paint a loaded session from its events window before confirming the tip, and stop fetching the oldest turn to decide whether that tip is still running. A send that applies its message in that window is kept, a send that fails before then still lets the load finish, and a tip that finishes before its done event is still shown.

## 0.180.0-rc.1

### Patch Changes

- aa58442: Reject folder drops in chat attachments so they cannot block message send.
- c6ef7d1: Adopt the loaded session agent spec when resuming chat history so New Chat draft edits no longer PATCH over the saved sandbox environment; lock composer environment selection after a session exists; read/write sandbox `environmentName` so resumed chats show the correct environment; and keep showing a deleted environment from the agent spec.
- 5c22006: Show the session creator avatar in the sessions list meta row, with the subject name on hover.
- e4caefb: Surface cancelled turn reasons and failed sub-agents on the Agent Sessions timeline and metrics; project unfinished nested sub-agents as cancelled when the parent turn is already terminal, remap abort-shaped child thread.done errors (e.g. LLM stream aborted) to cancelled on cancelled turns, and close unfinished sub-agent chart bars at turn.done when thread.done is missing.

## 0.179.0

### Patch Changes

- 1513e91: Show cancelled turn reasons in chat and session detail via an orange cancelled banner, projecting the wire reason on message metadata from turn.done (including live commits).
- f5672f1: Show MCP auth resume turn boundaries and unanswered ask_user prompts in Sessions view.
- f0aa52d: Adopt the loaded session agent spec when resuming chat history so New Chat draft edits no longer PATCH over the saved sandbox environment; lock composer environment selection after a session exists; read/write sandbox `environmentName` so resumed chats show the correct environment; and keep showing a deleted environment from the agent spec.
- 694a572: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- bbe23c8: Surface cancelled turn reasons and failed sub-agents on the Agent Sessions timeline and metrics; project unfinished nested sub-agents as cancelled when the parent turn is already terminal, remap abort-shaped child thread.done errors (e.g. LLM stream aborted) to cancelled on cancelled turns, and close unfinished sub-agent chart bars at turn.done when thread.done is missing.

## 0.179.0-rc.2

### Patch Changes

- f0aa52d: Adopt the loaded session agent spec when resuming chat history so New Chat draft edits no longer PATCH over the saved sandbox environment; lock composer environment selection after a session exists; read/write sandbox `environmentName` so resumed chats show the correct environment; and keep showing a deleted environment from the agent spec.
- bbe23c8: Surface cancelled turn reasons and failed sub-agents on the Agent Sessions timeline and metrics; project unfinished nested sub-agents as cancelled when the parent turn is already terminal, remap abort-shaped child thread.done errors (e.g. LLM stream aborted) to cancelled on cancelled turns, and close unfinished sub-agent chart bars at turn.done when thread.done is missing.

## 0.179.0-rc.1

### Patch Changes

- 1513e91: Show cancelled turn reasons in chat and session detail via an orange cancelled banner, projecting the wire reason on message metadata from turn.done (including live commits).
- f5672f1: Show MCP auth resume turn boundaries and unanswered ask_user prompts in Sessions view.
- 694a572: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.

## 0.178.0

### Patch Changes

- e452b06: Preserve token and cost metrics on failed and cancelled turns in the UI adapter and types so turn headers and session totals include billable usage from non-done terminal turns.
- 68ea7ae: On refresh mid-turn, keep already-ingested running-tip model messages in live resume instead of hiding them behind the group baseline.
- 9bb142d: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- 6d91541: Display session metadata at the top of the session detail header
- d01ddc0: Reattach a live turn via subscribe after create/subscribe SSE drops, using the last ingested sequence number so the composer stays running instead of toasting a network error.

## 0.178.0-rc.2

### Patch Changes

- 9bb142d: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.

## 0.178.0-rc.1

### Patch Changes

- e452b06: Preserve token and cost metrics on failed and cancelled turns in the UI adapter and types so turn headers and session totals include billable usage from non-done terminal turns.
- 68ea7ae: On refresh mid-turn, keep already-ingested running-tip model messages in live resume instead of hiding them behind the group baseline.
- 6d91541: Display session metadata at the top of the session detail header
- d01ddc0: Reattach a live turn via subscribe after create/subscribe SSE drops, using the last ingested sequence number so the composer stays running instead of toasting a network error.

## 0.177.0

### Patch Changes

- d4bf49c: Clear `isRunning` and aborted stream controllers when a superseding send fails prior to starting `runStream`, and ensure `cancel()` clears `isRunning` after draining the in-flight run.
- d4bf49c: Keep the composer interactive during running and paused turns: Cancel only when empty, Send supersedes the prior client stream without cancelSession (preserving superseded in-flight turns in the transcript), and stacked pause chrome is abandoned after a later user message. Hosts that override ComposerSendButton and still branch only on isRunning should update to use hasContent.
- 2b76ce3: Add Environments page for sandbox environment CRUD (`/environments`), with UI Form and YAML editors, sidebar Envs nav, and a SandboxEnvironmentServer port.
- 5b7abb6: Avoid throwing agentSpec error when switching chats or rendering immutable sessions in Chat History.
- b9429a0: Preserve token and cost metrics on failed and cancelled turns in the UI adapter and types so turn headers and session totals include billable usage from non-done terminal turns.
- 5b7abb6: Prevent duplicate assistant message IDs when a turn stream finishes on mcp.auth_required without model messages.
- fc99f4e: On refresh mid-turn, keep already-ingested running-tip model messages in live resume instead of hiding them behind the group baseline.
- 6813758: On refresh mid-turn, baseline all prior root model messages for a new user tip so the previous turn's content does not leak into the resumed stream.
- 5b7abb6: Add sandbox-environment CRUD (tables, PUT upsert, subject ownership, soft-delete). Versions land as `pending` for a future controller. AgentSpec `config.sandbox.environment_name` names a caller-owned env; name `default` is reserved; delete returns 409 while agents reference it. Turn create clones the env snapshot (when built) and applies resources, env vars, and networking.
- 5b7abb6: Use session detail API metrics for the agent session strip Turns/Duration/Cost instead of list-row hints or turn-by-turn aggregation. Include optional totalCostInUsd on TurnDoneMetrics so turn.done cost matches the wire contract.
- 8057109: Reattach a live turn via subscribe after create/subscribe SSE drops, using the last ingested sequence number so the composer stays running instead of toasting a network error.
- 2b76ce3: Update SandboxEnvironmentStatus from 'active' to 'ready' to align with backend environment version readiness, remove static default environment injection from draft selectors, fix sandbox provider readiness check latching false on EnvironmentsPage, and drain all sandbox environment pages with limit up to 1000 in agent draft pickers.

## 0.177.0-rc.4

### Patch Changes

- 8057109: Reattach a live turn via subscribe after create/subscribe SSE drops, using the last ingested sequence number so the composer stays running instead of toasting a network error.

## 0.177.0-rc.3

### Patch Changes

- fc99f4e: On refresh mid-turn, keep already-ingested running-tip model messages in live resume instead of hiding them behind the group baseline.

## 0.177.0-rc.2

### Patch Changes

- b9429a0: Preserve token and cost metrics on failed and cancelled turns in the UI adapter and types so turn headers and session totals include billable usage from non-done terminal turns.

## 0.177.0-rc.1

### Patch Changes

- d4bf49c: Clear `isRunning` and aborted stream controllers when a superseding send fails prior to starting `runStream`, and ensure `cancel()` clears `isRunning` after draining the in-flight run.
- d4bf49c: Keep the composer interactive during running and paused turns: Cancel only when empty, Send supersedes the prior client stream without cancelSession (preserving superseded in-flight turns in the transcript), and stacked pause chrome is abandoned after a later user message. Hosts that override ComposerSendButton and still branch only on isRunning should update to use hasContent.
- 2b76ce3: Add Environments page for sandbox environment CRUD (`/environments`), with UI Form and YAML editors, sidebar Envs nav, and a SandboxEnvironmentServer port.
- 5b7abb6: Avoid throwing agentSpec error when switching chats or rendering immutable sessions in Chat History.
- 5b7abb6: Prevent duplicate assistant message IDs when a turn stream finishes on mcp.auth_required without model messages.
- 6813758: On refresh mid-turn, baseline all prior root model messages for a new user tip so the previous turn's content does not leak into the resumed stream.
- 5b7abb6: Add sandbox-environment CRUD (tables, PUT upsert, subject ownership, soft-delete). Versions land as `pending` for a future controller. AgentSpec `config.sandbox.environment_name` names a caller-owned env; name `default` is reserved; delete returns 409 while agents reference it. Turn create clones the env snapshot (when built) and applies resources, env vars, and networking.
- 5b7abb6: Use session detail API metrics for the agent session strip Turns/Duration/Cost instead of list-row hints or turn-by-turn aggregation. Include optional totalCostInUsd on TurnDoneMetrics so turn.done cost matches the wire contract.
- 2b76ce3: Update SandboxEnvironmentStatus from 'active' to 'ready' to align with backend environment version readiness, remove static default environment injection from draft selectors, fix sandbox provider readiness check latching false on EnvironmentsPage, and drain all sandbox environment pages with limit up to 1000 in agent draft pickers.

## 0.2.0

### Minor Changes

- c6b78d9: Make sandbox provider port types identity-only; move Daytona lifecycle fields (`execTimeoutMs`, auto-stop/archive/delete intervals) onto host `DaytonaSandboxConfig`.
- a855122: Rename the published runtime package to `@truefoundry/trueforge-assistant-ui-runtime`, move it into the TrueForge workspace, rename its public runtime APIs to TrueForge, and remove the legacy TrueFoundry server adapter and server configuration.
- 829ac6e: Add OSS web-search provider settings and catalog (Parallel): singleton settings/catalog APIs, optional API key, and UI adapter without mode config so built-in web search works outside TrueFoundry mode.
- 829ac6e: Add web-search provider settings catalog port and Settings UI so admins can configure Parallel web search (API key + mode) in standalone/OIDC deployments.

### Patch Changes

- c783700: Show schedule tasks, agent context, and failed run reasons in the schedules table.
- f4ee3dc: Share sessions with tenant members (popover, `shared` PATCH, share routes), toast and redirect on forbidden/missing deep links, and stop the New Chat → named-history max-update-depth loop.
- fdd8520: Drive Agents and Schedules table pagination from API next/previous page tokens instead of row-count heuristics.

## 0.2.0-rc.0

### Minor Changes

- a855122: Rename the published runtime package to `@truefoundry/trueforge-assistant-ui-runtime`, move it into the TrueForge workspace, rename its public runtime APIs to TrueForge, and remove the legacy TrueFoundry server adapter and server configuration.
- 829ac6e: Add OSS web-search provider settings and catalog (Parallel): singleton settings/catalog APIs, optional API key, and UI adapter without mode config so built-in web search works outside TrueFoundry mode.
- 829ac6e: Add web-search provider settings catalog port and Settings UI so admins can configure Parallel web search (API key + mode) in standalone/OIDC deployments.
