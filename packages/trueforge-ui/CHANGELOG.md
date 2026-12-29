# Changelog

## 0.191.1

### Patch Changes

- 2033fa4: Set `memory.enabled: true` on New Chat drafts when tenant memory is available so session specs reflect active memory.
- 30b3d6b: Security: refresh the lockfile so `axios` resolves to 1.23.0 (GHSA-6746-99mh-37fc) and every `zod` 4.x copy resolves to 4.6.7 (GHSA-mrhx-c7xc-m3w5). No manifest changes.

## 0.191.0

### Patch Changes

- 3e73d20: Prefetch session artifacts when opening session details and show the Artifacts control with a count only when the session has artifacts.
- 411dfbb: Maximize and minimize the file preview instantly, without the clip-path animation that made it jitter.
- 9a831a4: Open the session artifacts panel and refresh its listing when an artifact is saved during a live turn.
- 1fc6d04: The preload tooltip on agent config chips no longer blocks clicks on the preload toggle near the bottom of the window.
- 94ec84b: Right-align and narrow the Artifacts table actions column so row menus sit on the table edge.
- e58ce56: The artifacts listing table shows a Created by column after Updated.
- 8c0b149: Keep the empty chat column at 44rem and widen the transcript and composer to a full 48rem (768px) after the first message.
- 8c0b149: Smooth Agents Registry 30d session sparklines with a Chart.js line and gradient fill.
- 8c0b149: Hide Add artifact and Save as artifact when the agent or chat has Artifacts turned off, when a resumed draft spec failed to load, or when a saved session has no agent to confirm the setting with. Keep Save available when a named-agent Artifacts lookup fails, and keep the last confirmed setting if a later refresh fails.

  Show a static file card (name, type, download) in chat for artifacts and sandbox files without an inline preview, and a "No preview available" state in the preview panel.

- 02cb247: Stop the Models settings tab from fetching the model providers list and catalog several times on load and after each edit or delete.
- 54855ff: Fetch the model listing on the Models settings tab only when Auto routing is shown, show saved context limits otherwise, and keep the provider lists visible when a refetch fails.
- ff7e879: Agents Registry: merge session count with the 30d sparkline (No data empty state), widen Configuration/Sessions columns, bottom-align tooltips, open Output files in preview like artifacts, and lighten the Artifact badge weight.
- 968bcec: Hide the artifact Download control without read access, fetch artifact permissions for a whole list in one request, and drop the static "Created by me" heading from the attach-artifacts popup.
- 2ea8b7f: Add artifact sharing: an artifact access server port (viewer, editor and manager roles) with a role-assignments adapter, and a share popover with a copyable link and a role menu. Share is available from the artifacts table, the preview header and the session artifacts list, and a dedicated share route opens shared previews maximized.
- 097e6fa: Add a `secondary` Badge variant for soft chips (same look as role Tags).
- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.

  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.

- 7765979: Expand inline chat preview cards to all sandbox file types and folder artifact entry files, polish save/artifact controls and source thumbnails, and support side preview in session details.
- c1c6775: Show agent icon and name under the chat title in the history hover tip; place Agents, Schedules, schedule task, and agents-registry name tooltips below and text-anchored.
- 1832e77: The attach-artifacts picker shows each artifact's creator from createdBySubject instead of a static "You".
- 6e13ef7: Add Delete to the Artifacts page row menu, shown to artifact managers. It asks for confirmation, then removes the artifact and its files. `ArtifactServer` gains `deleteArtifact`.

  Artifact preview, folder list and deep-link errors now show the API's own message instead of fixed access and not-found copy.

- 0a034f9: Simplify Agents Library metrics: show Total Spend with details on hover, and a 30d sessions sparkline instead of the cost graph.
- 54855ff: In TrueFoundry mode, the Models settings page shows the saved models without waiting for the full gateway catalog, and listing saved model providers reads only the selected accounts from the gateway. Add Models becomes available once the catalog loads.
- 54855ff: The Models settings page no longer calls `GET /models`, on load or after a save. It reads Auto routing tiers and context limits from the provider list, or from the gateway catalog when no TrueFoundry models are selected. In TrueFoundry mode, saving or removing models no longer lists the providers again, so it doesn't wait for a second gateway read.
- 0908261: Start the 0.191.0 release candidate line.
- 0c0a6df: Reopen the session artifacts panel when a retried turn saves a new artifact, including after the last assistant remounts, without opening it for older history or for the same save remounting after a live run. Sessions detail header and drawer now use Outputs without a count badge, matching the chat panel label.
- a011d4d: Shorten the schedule action label to "Run", keep New Chat unselected while the collapsed Chat History flyout is open, add TanStack column resizing to shared list tables, and use a dark-mode gradient border on selected sidebar items.
- d2c9db9: Tell the agent to create a new artifact from the sandbox save prompt only when the file does not already exist as an artifact.
- 097e6fa: Hide save on already-saved chat artifact previews, show an Artifact badge instead, and shorten the sandbox save prompt.
- 4711fb6: Show sandbox-generated files in an Output section above Saved artifacts in the session panel. Each section sizes to its content up to half the panel height, then scrolls with a down arrow.
- 97762af: Sessions artifacts drawer lists sandbox Outputs like the chat panel, with accordion containers for Outputs and Saved artifacts, and opens output files in the drawer preview.
- 7ed4ca4: Fix the new chat title not appearing in the sidebar when the user opens another chat, opens Settings or Sessions, or starts a new chat while the first turn is still running.
- 26aaa41: Persist TrueFoundry tenant model selection in `model_provider` rows via `/api/v1/settings/model-providers` and expose gateway models via `GET /api/v1/catalogs/model-providers`. With no stored selection, `GET /api/v1/settings/model-providers` returns an empty list while every gateway model stays accessible. Selected models the gateway no longer offers are listed in `unavailable_models` beside `manifest`.
- 26aaa41: In TrueFoundry mode, Settings > Models lets an admin choose which gateway models TrueForge may use. `+ Add Models` opens an account and model picker, and each row has a remove button with a confirmation. Selected models the gateway no longer lists show "Unavailable in TrueFoundry" and can still be removed. Auto is configured on the same provider-grouped rows, with the Use-in-Auto switch and tier columns. When no allow-list is stored, every gateway model stays reachable and Auto can be turned on from that full catalog. Saving an empty picker selection asks before clearing the allow-list. A catalog load failure no longer opens the standalone provider editor, and model-load errors stay visible if Auto settings also fail.
- Updated dependencies [2b30517]
- Updated dependencies [8c0b149]
- Updated dependencies [54855ff]
- Updated dependencies [2ea8b7f]
- Updated dependencies [54855ff]
- Updated dependencies [b25f014]
- Updated dependencies [c1c6775]
- Updated dependencies [6e13ef7]
- Updated dependencies [54855ff]
- Updated dependencies [0908261]
- Updated dependencies [d249012]
- Updated dependencies [7e98477]
- Updated dependencies [d60af65]
- Updated dependencies [26aaa41]
- Updated dependencies [26aaa41]
  - @truefoundry/trueforge-sdk@0.191.0
  - @truefoundry/trueforge-assistant-ui-runtime@0.191.0

## 0.191.0-rc.4

### Patch Changes

- 54855ff: Fetch the model listing on the Models settings tab only when Auto routing is shown, show saved context limits otherwise, and keep the provider lists visible when a refetch fails.
- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.

  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.

- 54855ff: In TrueFoundry mode, the Models settings page shows the saved models without waiting for the full gateway catalog, and listing saved model providers reads only the selected accounts from the gateway. Add Models becomes available once the catalog loads.
- 54855ff: The Models settings page no longer calls `GET /models`, on load or after a save. It reads Auto routing tiers and context limits from the provider list, or from the gateway catalog when no TrueFoundry models are selected. In TrueFoundry mode, saving or removing models no longer lists the providers again, so it doesn't wait for a second gateway read.
- Updated dependencies [54855ff]
- Updated dependencies [54855ff]
- Updated dependencies [54855ff]
  - @truefoundry/trueforge-assistant-ui-runtime@0.191.0-rc.3
  - @truefoundry/trueforge-sdk@0.191.0-rc.2

## 0.191.0-rc.3

### Patch Changes

- 02cb247: Stop the Models settings tab from fetching the model providers list and catalog several times on load and after each edit or delete.

## 0.191.0-rc.2

### Patch Changes

- 8c0b149: Keep the empty chat column at 44rem and widen the transcript and composer to a full 48rem (768px) after the first message.
- 8c0b149: Smooth Agents Registry 30d session sparklines with a Chart.js line and gradient fill.
- 8c0b149: Hide Add artifact and Save as artifact when the agent or chat has Artifacts turned off, when a resumed draft spec failed to load, or when a saved session has no agent to confirm the setting with. Keep Save available when a named-agent Artifacts lookup fails, and keep the last confirmed setting if a later refresh fails.

  Show a static file card (name, type, download) in chat for artifacts and sandbox files without an inline preview, and a "No preview available" state in the preview panel.

- Updated dependencies [8c0b149]
  - @truefoundry/trueforge-assistant-ui-runtime@0.191.0-rc.2

## 0.191.0-rc.1

### Patch Changes

- 3e73d20: Prefetch session artifacts when opening session details and show the Artifacts control with a count only when the session has artifacts.
- 411dfbb: Maximize and minimize the file preview instantly, without the clip-path animation that made it jitter.
- 9a831a4: Open the session artifacts panel and refresh its listing when an artifact is saved during a live turn.
- 1fc6d04: The preload tooltip on agent config chips no longer blocks clicks on the preload toggle near the bottom of the window.
- 94ec84b: Right-align and narrow the Artifacts table actions column so row menus sit on the table edge.
- e58ce56: The artifacts listing table shows a Created by column after Updated.
- ff7e879: Agents Registry: merge session count with the 30d sparkline (No data empty state), widen Configuration/Sessions columns, bottom-align tooltips, open Output files in preview like artifacts, and lighten the Artifact badge weight.
- 968bcec: Hide the artifact Download control without read access, fetch artifact permissions for a whole list in one request, and drop the static "Created by me" heading from the attach-artifacts popup.
- 2ea8b7f: Add artifact sharing: an artifact access server port (viewer, editor and manager roles) with a role-assignments adapter, and a share popover with a copyable link and a role menu. Share is available from the artifacts table, the preview header and the session artifacts list, and a dedicated share route opens shared previews maximized.
- 097e6fa: Add a `secondary` Badge variant for soft chips (same look as role Tags).
- 7765979: Expand inline chat preview cards to all sandbox file types and folder artifact entry files, polish save/artifact controls and source thumbnails, and support side preview in session details.
- c1c6775: Show agent icon and name under the chat title in the history hover tip; place Agents, Schedules, schedule task, and agents-registry name tooltips below and text-anchored.
- 1832e77: The attach-artifacts picker shows each artifact's creator from createdBySubject instead of a static "You".
- 6e13ef7: Add Delete to the Artifacts page row menu, shown to artifact managers. It asks for confirmation, then removes the artifact and its files. `ArtifactServer` gains `deleteArtifact`.

  Artifact preview, folder list and deep-link errors now show the API's own message instead of fixed access and not-found copy.

- 0a034f9: Simplify Agents Library metrics: show Total Spend with details on hover, and a 30d sessions sparkline instead of the cost graph.
- Start the 0.191.0 release candidate line.
- 0c0a6df: Reopen the session artifacts panel when a retried turn saves a new artifact, including after the last assistant remounts, without opening it for older history or for the same save remounting after a live run. Sessions detail header and drawer now use Outputs without a count badge, matching the chat panel label.
- a011d4d: Shorten the schedule action label to "Run", keep New Chat unselected while the collapsed Chat History flyout is open, add TanStack column resizing to shared list tables, and use a dark-mode gradient border on selected sidebar items.
- d2c9db9: Tell the agent to create a new artifact from the sandbox save prompt only when the file does not already exist as an artifact.
- 097e6fa: Hide save on already-saved chat artifact previews, show an Artifact badge instead, and shorten the sandbox save prompt.
- 4711fb6: Show sandbox-generated files in an Output section above Saved artifacts in the session panel. Each section sizes to its content up to half the panel height, then scrolls with a down arrow.
- 97762af: Sessions artifacts drawer lists sandbox Outputs like the chat panel, with accordion containers for Outputs and Saved artifacts, and opens output files in the drawer preview.
- 7ed4ca4: Fix the new chat title not appearing in the sidebar when the user opens another chat, opens Settings or Sessions, or starts a new chat while the first turn is still running.
- 26aaa41: Persist TrueFoundry tenant model selection in `model_provider` rows via `/api/v1/settings/model-providers` and expose gateway models via `GET /api/v1/catalogs/model-providers`. With no stored selection, `GET /api/v1/settings/model-providers` returns an empty list while every gateway model stays accessible. Selected models the gateway no longer offers are listed in `unavailable_models` beside `manifest`.
- 26aaa41: In TrueFoundry mode, Settings > Models lets an admin choose which gateway models TrueForge may use. `+ Add Models` opens an account and model picker, and each row has a remove button with a confirmation. Selected models the gateway no longer lists show "Unavailable in TrueFoundry" and can still be removed. Auto is configured on the same provider-grouped rows, with the Use-in-Auto switch and tier columns. When no allow-list is stored, every gateway model stays reachable and Auto can be turned on from that full catalog. Saving an empty picker selection asks before clearing the allow-list. A catalog load failure no longer opens the standalone provider editor, and model-load errors stay visible if Auto settings also fail.
- Updated dependencies [2b30517]
- Updated dependencies [2ea8b7f]
- Updated dependencies [b25f014]
- Updated dependencies [c1c6775]
- Updated dependencies [6e13ef7]
- Updated dependencies
- Updated dependencies [d249012]
- Updated dependencies [7e98477]
- Updated dependencies [d60af65]
- Updated dependencies [26aaa41]
- Updated dependencies [26aaa41]
  - @truefoundry/trueforge-sdk@0.191.0-rc.1
  - @truefoundry/trueforge-assistant-ui-runtime@0.191.0-rc.1

## 0.190.0

### Patch Changes

- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 35958e3: Open the clicked MCP server from agent config chips instead of always selecting the first mounted server.
- d3cb9f3: Let users drag a divider to resize Agent Config beside the chat pane.
- 412ee3d: Keep an existing MCP connector's tool and approval policy when another connector or skill is toggled in the draft composer.
- 7af1f77: Add a refresh button to the Agent Details tab bar that reloads the sessions list on the Sessions tab.
- 2ec802b: Show the wall-clock time of each Agent steps group on the right of its header.
- 8973d91: Replace the maximize icon on chat artifact cards with a save icon that asks the agent to push that sandbox path as a new artifact.
- c49373d: Add an Artifacts switch to agent runtime config and a New Chat Artifacts toggle that remembers when the user turns it off.
- 13bc4e5: Open Artifacts page previews in a large side drawer instead of a resizable split pane, and lay out the artifacts list like Agents and Schedules (full-bleed table on card background).
- 55d0481: Redesign the Auto model routing picker as a centered modal with a provider pane on the left and that provider's models on the right. Each model's tier coverage (Basic, Standard, Advanced, Frontier) now shows as a green check or a muted dash instead of the slider, on both the picker and the saved-models card. The picker's footer shows the selection count alongside what still blocks saving (too few models, an uncovered tier, or a flagged model), and its Save commits the chosen list via the API; closing the modal any other way discards the edits.

  Redesign the Auto model routing settings screen: a header carries the title, the on/off switch, a short explanation, and an "Add Models" button, and the chosen models are listed below in a per-provider accordion where each row shows its tier coverage and a trash button that removes it and saves immediately. Flipping the switch on opens the picker, whose Save turns Auto on together with the chosen list.

  Bring Auto model routing to the standalone Models settings. When the capability is enabled, a header carries the Auto switch, and the configured providers become accordion cards whose model rows gain a "Use in Auto" switch and per-tier coverage. With Auto on, each toggle saves the candidate list right away (reverting with an error if the server refuses), turning on with no saved list builds the first list as a draft that a "Turn on Auto" button commits once valid, and a model can't be removed while Auto still uses it.

- d386d1c: The Auto model routing settings card links to the Auto routing docs with a Learn more link after its description.
- d80865a: Show catalog row descriptions beside the row on hover (clear of trailing controls, flip when needed) and fix row padding.
- 4429070: Ellipsize long chat header titles in the available space instead of overflowing the action row.
- 3653b1a: Animate chat artifact preview maximize and minimize transitions.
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
- 9a8a7eb: Show the Created by username tooltip below the label so it no longer blocks clicks on the agent name in the Agents Registry.
- 38d50e2: Add column sorting to the Artifacts, Environments, Schedules, and Agents list tables through a shared `DataTable` built on TanStack Table. Clicking a sortable header cycles ascending, descending, then unsorted, reordering only the rows already loaded on the current page.
- ed57ff1: Match deny reason input height and radius to the submit button in tool approval.
- d4f704f: Clarify the locked-environment hint once a chat has started.
- 0ca37fc: Drop chat history title hover scroll, and give the session artifacts column a full-height left edge.
- 257315f: Keep composer draft text when switching between Assistant and a saved agent.
- 99b108d: Convert very large pasted text in the composer into a text attachment with a paste icon. Clicking a pasted-text attachment chip opens it in the file preview panel.
- d4eb3c4: Reload MCP connector auth and tools after Connect Now instead of reusing a cached unauthenticated connector.
- 3e208c4: New chats with a sandbox send `config.artifacts.enabled: true` when artifacts are enabled for the tenant.
- c2cd435: Open the cloned agent after a successful Clone.
- e126450: Auto model routing now works in open source mode. Configure a decision model under Settings → Models, then choose the models Auto may pick from.
- b896c81: Tool calls covered by an approval policy now clear from their own user.tool_approval events instead of the client matching the policy against pending calls. A call that already has a result is no longer shown as waiting for approval.
- 0b0a4d3: Keep chat readable beside a file preview by clamping preview width to different floors when the session artifacts list is open or closed.
- f0125fc: Render successful `push_artifact` tool results in chat as a sandbox-like file chip/thumbnail that opens the shared artifact FilePreview, instead of raw tool JSON.
- 00021b5: Pin the draft model Reasoning effort menu to the bottom of the model popover so it stays on screen instead of overflowing past the viewport.
- 3e208c4: Start the 0.190.0 release candidate line.
- cae6c86: Add a Reload button in the session details header so users can refetch events, timeline, and metrics without a full page refresh.
- 5e993f9: Mark timed-out sandbox calls and other tool results with error payloads as failed in the agent step UI.
- fdc4979: Add a full-screen view for the Task field in the New and Edit Schedule drawer so longer task text is easier to read and edit.
- 848fe0b: Keep the session timeline mounted and scroll position intact when reloading a running turn.
- 506e5d0: Add an Artifacts control on the sessions detail header (with icon-only Share) that opens a drawer listing that session's artifacts beside a file preview.
- 8431dd8: Show a draft or saved badge on the session share screen.
- d65a7ec: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.
- 32218a0: Align success and error toast status icons with the title on one centered row.
- 5cb8985: Render unlabeled triple-backtick fences as code blocks (with copy) in agent instructions and chat, instead of treating missing language tags as inline code.
- 343deb4: Let users vertically resize the message edit prompt box so long prompts are easier to review before Save & Rerun.
- 0094f48: Preview sandbox SVG files in a script-free sandboxed iframe (srcdoc) instead of an app-origin image/svg+xml object URL.
- 55e7aa2: Clear saved draft agent preferences on logout so a different account on the same browser does not inherit another user's connector and tool-approval settings.
- 1b6f75d: Ignore oversized `sandbox_artifacts` fences (> 8 KiB) so malformed input cannot trigger quadratic parsing in the browser.
- Updated dependencies [8b11400]
- Updated dependencies [68978fb]
- Updated dependencies [fd02f31]
- Updated dependencies [2ec802b]
- Updated dependencies [5ee1b1d]
- Updated dependencies [563706b]
- Updated dependencies [d5bdd12]
- Updated dependencies [5d5cb73]
- Updated dependencies [c67b6e4]
- Updated dependencies [decb216]
- Updated dependencies [3e208c4]
- Updated dependencies [e126450]
- Updated dependencies [b896c81]
- Updated dependencies [3e208c4]
- Updated dependencies [d3e5d8e]
- Updated dependencies [d65a7ec]
- Updated dependencies [abdb45c]
- Updated dependencies [6cc7e81]
- Updated dependencies [1e4d522]
- Updated dependencies [a0d68aa]
  - @truefoundry/trueforge-sdk@0.190.0
  - @truefoundry/trueforge-assistant-ui-runtime@0.190.0

## 0.190.0-rc.1

### Patch Changes

- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 35958e3: Open the clicked MCP server from agent config chips instead of always selecting the first mounted server.
- d3cb9f3: Let users drag a divider to resize Agent Config beside the chat pane.
- 412ee3d: Keep an existing MCP connector's tool and approval policy when another connector or skill is toggled in the draft composer.
- 7af1f77: Add a refresh button to the Agent Details tab bar that reloads the sessions list on the Sessions tab.
- 2ec802b: Show the wall-clock time of each Agent steps group on the right of its header.
- 8973d91: Replace the maximize icon on chat artifact cards with a save icon that asks the agent to push that sandbox path as a new artifact.
- c49373d: Add an Artifacts switch to agent runtime config and a New Chat Artifacts toggle that remembers when the user turns it off.
- 13bc4e5: Open Artifacts page previews in a large side drawer instead of a resizable split pane, and lay out the artifacts list like Agents and Schedules (full-bleed table on card background).
- 55d0481: Redesign the Auto model routing picker as a centered modal with a provider pane on the left and that provider's models on the right. Each model's tier coverage (Basic, Standard, Advanced, Frontier) now shows as a green check or a muted dash instead of the slider, on both the picker and the saved-models card. The picker's footer shows the selection count alongside what still blocks saving (too few models, an uncovered tier, or a flagged model), and its Save commits the chosen list via the API; closing the modal any other way discards the edits.

  Redesign the Auto model routing settings screen: a header carries the title, the on/off switch, a short explanation, and an "Add Models" button, and the chosen models are listed below in a per-provider accordion where each row shows its tier coverage and a trash button that removes it and saves immediately. Flipping the switch on opens the picker, whose Save turns Auto on together with the chosen list.

  Bring Auto model routing to the standalone Models settings. When the capability is enabled, a header carries the Auto switch, and the configured providers become accordion cards whose model rows gain a "Use in Auto" switch and per-tier coverage. With Auto on, each toggle saves the candidate list right away (reverting with an error if the server refuses), turning on with no saved list builds the first list as a draft that a "Turn on Auto" button commits once valid, and a model can't be removed while Auto still uses it.

- d386d1c: The Auto model routing settings card links to the Auto routing docs with a Learn more link after its description.
- d80865a: Show catalog row descriptions beside the row on hover (clear of trailing controls, flip when needed) and fix row padding.
- 4429070: Ellipsize long chat header titles in the available space instead of overflowing the action row.
- 3653b1a: Animate chat artifact preview maximize and minimize transitions.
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
- 9a8a7eb: Show the Created by username tooltip below the label so it no longer blocks clicks on the agent name in the Agents Registry.
- 38d50e2: Add column sorting to the Artifacts, Environments, Schedules, and Agents list tables through a shared `DataTable` built on TanStack Table. Clicking a sortable header cycles ascending, descending, then unsorted, reordering only the rows already loaded on the current page.
- ed57ff1: Match deny reason input height and radius to the submit button in tool approval.
- d4f704f: Clarify the locked-environment hint once a chat has started.
- 0ca37fc: Drop chat history title hover scroll, and give the session artifacts column a full-height left edge.
- 257315f: Keep composer draft text when switching between Assistant and a saved agent.
- 99b108d: Convert very large pasted text in the composer into a text attachment with a paste icon. Clicking a pasted-text attachment chip opens it in the file preview panel.
- d4eb3c4: Reload MCP connector auth and tools after Connect Now instead of reusing a cached unauthenticated connector.
- 3e208c4: New chats with a sandbox send `config.artifacts.enabled: true` when artifacts are enabled for the tenant.
- c2cd435: Open the cloned agent after a successful Clone.
- e126450: Auto model routing now works in open source mode. Configure a decision model under Settings → Models, then choose the models Auto may pick from.
- b896c81: Tool calls covered by an approval policy now clear from their own user.tool_approval events instead of the client matching the policy against pending calls. A call that already has a result is no longer shown as waiting for approval.
- 0b0a4d3: Keep chat readable beside a file preview by clamping preview width to different floors when the session artifacts list is open or closed.
- f0125fc: Render successful `push_artifact` tool results in chat as a sandbox-like file chip/thumbnail that opens the shared artifact FilePreview, instead of raw tool JSON.
- 00021b5: Pin the draft model Reasoning effort menu to the bottom of the model popover so it stays on screen instead of overflowing past the viewport.
- Start the 0.190.0 release candidate line.
- cae6c86: Add a Reload button in the session details header so users can refetch events, timeline, and metrics without a full page refresh.
- 5e993f9: Mark timed-out sandbox calls and other tool results with error payloads as failed in the agent step UI.
- fdc4979: Add a full-screen view for the Task field in the New and Edit Schedule drawer so longer task text is easier to read and edit.
- 848fe0b: Keep the session timeline mounted and scroll position intact when reloading a running turn.
- 506e5d0: Add an Artifacts control on the sessions detail header (with icon-only Share) that opens a drawer listing that session's artifacts beside a file preview.
- 8431dd8: Show a draft or saved badge on the session share screen.
- d65a7ec: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.
- 32218a0: Align success and error toast status icons with the title on one centered row.
- 5cb8985: Render unlabeled triple-backtick fences as code blocks (with copy) in agent instructions and chat, instead of treating missing language tags as inline code.
- 343deb4: Let users vertically resize the message edit prompt box so long prompts are easier to review before Save & Rerun.
- 0094f48: Preview sandbox SVG files in a script-free sandboxed iframe (srcdoc) instead of an app-origin image/svg+xml object URL.
- 55e7aa2: Clear saved draft agent preferences on logout so a different account on the same browser does not inherit another user's connector and tool-approval settings.
- 1b6f75d: Ignore oversized `sandbox_artifacts` fences (> 8 KiB) so malformed input cannot trigger quadratic parsing in the browser.
- Updated dependencies [8b11400]
- Updated dependencies [68978fb]
- Updated dependencies [fd02f31]
- Updated dependencies [2ec802b]
- Updated dependencies [5ee1b1d]
- Updated dependencies [563706b]
- Updated dependencies [d5bdd12]
- Updated dependencies [5d5cb73]
- Updated dependencies [c67b6e4]
- Updated dependencies [decb216]
- Updated dependencies [3e208c4]
- Updated dependencies [e126450]
- Updated dependencies [b896c81]
- Updated dependencies
- Updated dependencies [d3e5d8e]
- Updated dependencies [d65a7ec]
- Updated dependencies [abdb45c]
- Updated dependencies [6cc7e81]
- Updated dependencies [1e4d522]
- Updated dependencies [a0d68aa]
  - @truefoundry/trueforge-sdk@0.190.0-rc.1
  - @truefoundry/trueforge-assistant-ui-runtime@0.190.0-rc.1

## 0.189.0

### Patch Changes

- 28abc85: Animate the Agent Config pane narrower while the session artifacts column is open.
- 28abc85: Open folder artifacts on their entry file, with the file list beside it, and expand a folder in the session card to preview its entry file. Show an access message when an artifact or its files are refused (403) and a not-found message on 404, instead of a generic failure. Show artifact size in the Artifacts table, drop its Created by column, and show file modified times in the folder tree. Renaming an artifact keeps its cached file listings. `Artifact.filesMetadata.sizeBytes` and `entryPoint` are no longer nullable, `ArtifactFile` gains `lastModified`, and `ArtifactServer` drops the unsupported `deleteArtifact` and `readArtifactFile` `version`.
- 28abc85: `Artifact` carries `filesMetadata` (`isDir`, `sizeBytes`, `entryPoint`) from the get, list and session list responses, replacing `isDir` and `ArtifactDetail`. `ArtifactServer.getArtifact` resolves an `Artifact`, and `ArtifactServer` gains `listArtifactFiles`. The harness adapter wires get, list files and `readArtifactFile` (by path, defaulting to the entry file). A single-file artifact previews its entry file by extension. A folder artifact previews with its file list beside the open file (hidden when maximized), shows folder and file icons, and has no Download action. The session artifacts card shows a loading skeleton and lists a folder's files as an expandable tree; picking a file previews just that file. Folder listings are cached per artifact version.
- 0ac38fc: Expose `artifacts` on get-capabilities with the same `status` field as auto model routing. The `ARTIFACTS` env flag reports `enabled` or `not_configured`; `disabled` is reserved for an explicit configuration switch. The UI shows Artifacts chrome when that status is `enabled`.
- 0ac38fc: Remove the `artifactsEnabled` server option. The Artifacts page now shows from `capabilities.artifacts.status`, like Environments.
- eec623d: Hide Share and Delete from the artifact row menu until the API supports them, and rename artifacts through a React Query mutation. The artifact preview URL now derives from `routes.paths.artifacts`, so the separate `paths.artifact` option is removed.
- eec623d: Add an Artifacts page after Environments. The standalone app shows it when `VITE_ENABLE_ARTIFACTS=true`. The list reads `GET /api/v1/artifacts` with name search, and rename calls the update route. Preview, delete, share, and file read stay unwired until those routes exist.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- 2fe8e55: Tenant admins now see an "Auto is available" prompt when Auto is switched off, with a shortcut to the Models settings where it can be configured.
- 4897a60: Auto model routing can only be turned on with a valid candidate model list. New tenants start with it off, the server refuses to turn it on without a valid list, and the settings switch now reveals the list with a Save button that turns Auto on together with the models.
- c58ea9c: Address Auto routing UI feedback: drop the Auto catalog tooltip and agent-config candidates row, show full model names via native title on truncate, keep plain Auto in agent config, and scroll Models from the settings content pane.
- fc563ab: Fix New Chat staying stuck on "Loading environment…" after switching from a session, so pasted or typed messages can submit again.
- d70b058: Opening a saved chat no longer rewrites its model when that model has left the catalog. Send stays disabled until another model is chosen.
- 6ccb30d: Render closed `mermaid` code blocks in chat markdown as diagrams with light/dark themes, zoom (25%–600%) from the bottom-right corner, source/preview toggle, copy, SVG download, and maximize. While a mermaid block is still streaming it stays as highlighted code. In dark mode, diagrams use a single grey (`#343439`) for every entity across all chart types (flowchart, Gantt, pie, gitGraph, sequence, state, and others), inline `classDef`/`style`/`linkStyle` colours from model output are rewritten to that grey, and diagrams are centred in the markdown preview.
- 1c9023f: Add copy (Markdown, CSV, TSV) and CSV download controls to tables in agent chat output.
- b2ca283: MCP servers still expose a way to turn off tool approvals in the editor when the tool list fails to load.
- 0c6df37: Reload MCP connector auth and tools after Connect Now instead of reusing a cached unauthenticated connector.
- aeec044: Pin onboarding step footers while the body scrolls, keep the card scrollbar on the right edge, and scroll Advanced custom endpoint into view when it opens.
- 75fcf50: Make the MCP tool-approval denial reason optional so Deny can be submitted without entering text, while still allowing an optional reason to steer the agent. Show composer send blocked reasons (for example Preparing sandbox) with the shared Tooltip component instead of the native title tooltip.
- 213e9ae: Replace the composer's attach button and Tools pill with a single plus (+) menu offering Add Files or photos, Connectors (with the built-in TrueForge and Web search toggles), Skills, and Environment, and show selected connectors, skills, and enabled built-in tools as chips beside it. The New Agent composer uses the same plus button. When Add Files is the only action, the build-agent composer shows a paperclip that opens the file picker directly instead of a menu. Compact layouts open the menu as a bottom sheet with drill-down sections. Arrow keys stay inside the nested composer panels, and the environment picker refetches each time it opens.
- 7bd6886: Start the 0.189.0 release candidate line.
- e15b095: Rename the `not_configured` status to `not_supported` for `artifacts` and `auto_model_routing` in the get-capabilities response.
- df9c848: Restore the simplified Auto hover tooltip in the model catalog picker.
- d3aff18: Auto routing clusters cover more models (16 to 47) and place them consistently. Each pair of model and effort is in one category, models of a family are listed alike, premium models only serve the categories their price fits, and Sonnet is no longer offered `frontier`. Opus 4.x, GPT-5.x, `gpt-6-sol` and older Sonnet and Gemini Flash models now route.
  Auto needs at least 3 candidate models instead of 4, for saved agents (`model.candidate_models`) and for the tenant's Auto settings (`auto_model_routing.candidate_models`).
- 636ba80: Keep host query params (for example `theme`) on the new-tab links for schedule run session chips and agent-details schedule names.
- 28abc85: Show a session Artifacts card in the chat with type labels, "Show N more", and expandable folder rows for files that share a directory. `ArtifactServer` gains `listSessionArtifacts`. Add an Artifacts button before Share in the chat header, shown once the session has artifacts, to hide or show the session artifacts card. Use the Lucide `image` icon for image artifacts in the session tree and file preview header.
- d75ebc1: Session lists, details, and history are cached through the server query client and never leak across a server swap. Send stays blocked for an unavailable model while skills and connectors load.
- d75ebc1: The share dialog reads access grants through the server query cache. Invite, remove, and permission changes show immediately and roll back if the server rejects them.
- 636ba80: Allow right-click / open-in-new-tab on sidebar links and table entries via real anchors.
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- d702da5: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.
- ba3fea5: Pin the selected agent at the top of the sidebar history filter after remount, preload the composer Agents list, rename Agent Details Try to Chat, use solid indigo-500 primary buttons in light (gradient only in dark), color Agents Registry sparklines indigo-500, match Agents table row font weight to Schedules, lighten the composer Assistant picker check (indigo-400) with stronger menu elevation, use the chart icon on Agent Details metric cards, set dark sidebar nav active fill to #343439 with zinc-500 border, keep sidebar history unfiltered during Try Agent, and truncate the filtered history heading with a full-name tooltip.
- Updated dependencies [28abc85]
- Updated dependencies [28abc85]
- Updated dependencies [0ac38fc]
- Updated dependencies [eec623d]
- Updated dependencies [65fd8c1]
- Updated dependencies [2fe8e55]
- Updated dependencies [4897a60]
- Updated dependencies [fc563ab]
- Updated dependencies [c2bc46b]
- Updated dependencies [7bd6886]
- Updated dependencies [e15b095]
- Updated dependencies [d3aff18]
- Updated dependencies [28abc85]
- Updated dependencies [d75ebc1]
- Updated dependencies [32eba14]
- Updated dependencies [d702da5]
  - @truefoundry/trueforge-assistant-ui-runtime@0.189.0
  - @truefoundry/trueforge-sdk@0.189.0

## 0.189.0-rc.2

### Patch Changes

- 0c6df37: Reload MCP connector auth and tools after Connect Now instead of reusing a cached unauthenticated connector.
- d702da5: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.
- Updated dependencies [d702da5]
  - @truefoundry/trueforge-assistant-ui-runtime@0.189.0-rc.2

## 0.189.0-rc.1

### Patch Changes

- 28abc85: Animate the Agent Config pane narrower while the session artifacts column is open.
- 28abc85: Open folder artifacts on their entry file, with the file list beside it, and expand a folder in the session card to preview its entry file. Show an access message when an artifact or its files are refused (403) and a not-found message on 404, instead of a generic failure. Show artifact size in the Artifacts table, drop its Created by column, and show file modified times in the folder tree. Renaming an artifact keeps its cached file listings. `Artifact.filesMetadata.sizeBytes` and `entryPoint` are no longer nullable, `ArtifactFile` gains `lastModified`, and `ArtifactServer` drops the unsupported `deleteArtifact` and `readArtifactFile` `version`.
- 28abc85: `Artifact` carries `filesMetadata` (`isDir`, `sizeBytes`, `entryPoint`) from the get, list and session list responses, replacing `isDir` and `ArtifactDetail`. `ArtifactServer.getArtifact` resolves an `Artifact`, and `ArtifactServer` gains `listArtifactFiles`. The harness adapter wires get, list files and `readArtifactFile` (by path, defaulting to the entry file). A single-file artifact previews its entry file by extension. A folder artifact previews with its file list beside the open file (hidden when maximized), shows folder and file icons, and has no Download action. The session artifacts card shows a loading skeleton and lists a folder's files as an expandable tree; picking a file previews just that file. Folder listings are cached per artifact version.
- 0ac38fc: Expose `artifacts` on get-capabilities with the same `status` field as auto model routing. The `ARTIFACTS` env flag reports `enabled` or `not_configured`; `disabled` is reserved for an explicit configuration switch. The UI shows Artifacts chrome when that status is `enabled`.
- 0ac38fc: Remove the `artifactsEnabled` server option. The Artifacts page now shows from `capabilities.artifacts.status`, like Environments.
- eec623d: Hide Share and Delete from the artifact row menu until the API supports them, and rename artifacts through a React Query mutation. The artifact preview URL now derives from `routes.paths.artifacts`, so the separate `paths.artifact` option is removed.
- eec623d: Add an Artifacts page after Environments. The standalone app shows it when `VITE_ENABLE_ARTIFACTS=true`. The list reads `GET /api/v1/artifacts` with name search, and rename calls the update route. Preview, delete, share, and file read stay unwired until those routes exist.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- 2fe8e55: Tenant admins now see an "Auto is available" prompt when Auto is switched off, with a shortcut to the Models settings where it can be configured.
- 4897a60: Auto model routing can only be turned on with a valid candidate model list. New tenants start with it off, the server refuses to turn it on without a valid list, and the settings switch now reveals the list with a Save button that turns Auto on together with the models.
- c58ea9c: Address Auto routing UI feedback: drop the Auto catalog tooltip and agent-config candidates row, show full model names via native title on truncate, keep plain Auto in agent config, and scroll Models from the settings content pane.
- fc563ab: Fix New Chat staying stuck on "Loading environment…" after switching from a session, so pasted or typed messages can submit again.
- d70b058: Opening a saved chat no longer rewrites its model when that model has left the catalog. Send stays disabled until another model is chosen.
- 6ccb30d: Render closed `mermaid` code blocks in chat markdown as diagrams with light/dark themes, zoom (25%–600%) from the bottom-right corner, source/preview toggle, copy, SVG download, and maximize. While a mermaid block is still streaming it stays as highlighted code. In dark mode, diagrams use a single grey (`#343439`) for every entity across all chart types (flowchart, Gantt, pie, gitGraph, sequence, state, and others), inline `classDef`/`style`/`linkStyle` colours from model output are rewritten to that grey, and diagrams are centred in the markdown preview.
- 1c9023f: Add copy (Markdown, CSV, TSV) and CSV download controls to tables in agent chat output.
- b2ca283: MCP servers still expose a way to turn off tool approvals in the editor when the tool list fails to load.
- aeec044: Pin onboarding step footers while the body scrolls, keep the card scrollbar on the right edge, and scroll Advanced custom endpoint into view when it opens.
- 75fcf50: Make the MCP tool-approval denial reason optional so Deny can be submitted without entering text, while still allowing an optional reason to steer the agent. Show composer send blocked reasons (for example Preparing sandbox) with the shared Tooltip component instead of the native title tooltip.
- 213e9ae: Replace the composer's attach button and Tools pill with a single plus (+) menu offering Add Files or photos, Connectors (with the built-in TrueForge and Web search toggles), Skills, and Environment, and show selected connectors, skills, and enabled built-in tools as chips beside it. The New Agent composer uses the same plus button. When Add Files is the only action, the build-agent composer shows a paperclip that opens the file picker directly instead of a menu. Compact layouts open the menu as a bottom sheet with drill-down sections. Arrow keys stay inside the nested composer panels, and the environment picker refetches each time it opens.
- Start the 0.189.0 release candidate line.
- e15b095: Rename the `not_configured` status to `not_supported` for `artifacts` and `auto_model_routing` in the get-capabilities response.
- df9c848: Restore the simplified Auto hover tooltip in the model catalog picker.
- d3aff18: Auto routing clusters cover more models (16 to 47) and place them consistently. Each pair of model and effort is in one category, models of a family are listed alike, premium models only serve the categories their price fits, and Sonnet is no longer offered `frontier`. Opus 4.x, GPT-5.x, `gpt-6-sol` and older Sonnet and Gemini Flash models now route.
  Auto needs at least 3 candidate models instead of 4, for saved agents (`model.candidate_models`) and for the tenant's Auto settings (`auto_model_routing.candidate_models`).
- 636ba80: Keep host query params (for example `theme`) on the new-tab links for schedule run session chips and agent-details schedule names.
- 28abc85: Show a session Artifacts card in the chat with type labels, "Show N more", and expandable folder rows for files that share a directory. `ArtifactServer` gains `listSessionArtifacts`. Add an Artifacts button before Share in the chat header, shown once the session has artifacts, to hide or show the session artifacts card. Use the Lucide `image` icon for image artifacts in the session tree and file preview header.
- d75ebc1: Session lists, details, and history are cached through the server query client and never leak across a server swap. Send stays blocked for an unavailable model while skills and connectors load.
- d75ebc1: The share dialog reads access grants through the server query cache. Invite, remove, and permission changes show immediately and roll back if the server rejects them.
- 636ba80: Allow right-click / open-in-new-tab on sidebar links and table entries via real anchors.
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- ba3fea5: Pin the selected agent at the top of the sidebar history filter after remount, preload the composer Agents list, rename Agent Details Try to Chat, use solid indigo-500 primary buttons in light (gradient only in dark), color Agents Registry sparklines indigo-500, match Agents table row font weight to Schedules, lighten the composer Assistant picker check (indigo-400) with stronger menu elevation, use the chart icon on Agent Details metric cards, set dark sidebar nav active fill to #343439 with zinc-500 border, keep sidebar history unfiltered during Try Agent, and truncate the filtered history heading with a full-name tooltip.
- Updated dependencies [28abc85]
- Updated dependencies [28abc85]
- Updated dependencies [0ac38fc]
- Updated dependencies [eec623d]
- Updated dependencies [65fd8c1]
- Updated dependencies [2fe8e55]
- Updated dependencies [4897a60]
- Updated dependencies [fc563ab]
- Updated dependencies [c2bc46b]
- Updated dependencies
- Updated dependencies [e15b095]
- Updated dependencies [d3aff18]
- Updated dependencies [28abc85]
- Updated dependencies [d75ebc1]
- Updated dependencies [32eba14]
  - @truefoundry/trueforge-assistant-ui-runtime@0.189.0-rc.1
  - @truefoundry/trueforge-sdk@0.189.0-rc.1

## 0.187.0

### Patch Changes

- 0c80700: A turn cut off by a server shutdown now reads "Server stopped the turn before shutting down. Please retry", and the server logs each turn it abandons at shutdown.
- c09039b: The agent config model picker can switch an agent to Auto and choose its candidate models. Auto sits above the provider list, and a warning label on the candidates explains when saved models are no longer in the workspace list, with Review changes and Sync with workspace actions on hover.
  Model picker rows now carry `properties.autoRouting`.
- bf0fa02: The agent spec `model` is now `{ type: "fixed", name, params? }` or `{ type: "auto", candidate_models }` (4 to 10 models).
  A migration rewrites saved agents and inline sessions. Requests without `type` still work.
- 3a10a28: Report agent metrics as a pair: the caller's own figures plus the agent-wide ones, which are null when the caller may not see other users' sessions. The agent library spend column now shows "yours / total", with a dash when the total is withheld.
- 4df13e5: Approve once now approves on click; the chevron beside it opens the menu for other approval options and Deny.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- fd24f4c: The Auto model routing settings card shows which tiers each selected model covers, warns when a tier has no model, and locks models that do not support Auto routing with the reason on hover.
  Model picker rows now carry `properties.autoRouting`.
- 1cd3fdd: Address Auto routing UI feedback: drop the Auto catalog tooltip and agent-config candidates row, show full model names via native title on truncate, keep plain Auto in agent config, and scroll Models from the settings content pane.
- 7f02071: Keep agent-builder sessions in Chat History and reopen them in Agent Builder with their saved config; normal chats keep the existing chat flow.
- 0790a1a: The first time Auto model routing is enabled for a tenant, New Chat switches the draft model preference to Auto once. A stored marker keeps later model choices from being overwritten. The model picker shows a hover tooltip explaining Auto routing. Draft spec updates made back to back before a re-render now build on each other instead of the last one winning.
- 3e8184b: Add a collapsible desktop chat-history panel on the New Chat page.
- 66d61da: Add a Chat History search icon that opens a centered popup to filter loaded sessions by title.
- 761508c: Add an Assistant / Agents picker above the New Chat composer and show an agent icon beside the name in Try Agent headers.
- d5f52dc: Keep Tools, attach, model, and reasoning controls interactive while a chat turn is running so users can change settings mid-chat.
- 4e8ade2: Disable Send on draft composers while models are still loading or the default sandbox environment is being resolved, and show why on the button tooltip.
- d85003f: Share sandbox environment reads across chat pickers, and let the host seed capabilities so the shell does not fetch them again after boot.
- 7f5fdba: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 238315f: Add a copy button on environment build failure tooltips so the error text can be copied without opening the environment form.
- 1fa577e: Auto-dismiss error toasts after 10 seconds so stacked failures like request timeouts clear without a manual close.
- 987a4be: Add a reload control to the sandbox file preview header so users can refresh the open artifact while an agent is still editing it.
- 60a6591: Add a first-run onboarding flow that connects a model (required) and MCP servers (optional) when no model provider exists. It replaces the `initialSettingsOpen` prop with an `onboarding` opt-out on `TrueForgeUI`.
- 3fd696a: Edit sandbox environment build scripts inline or full-screen using the shared shell editor, with bounded scrolling and visible line numbers even for empty scripts. Keep nested editor dismissal from closing the environment form.

  Keep lazy-loaded editor contents and read-only options current across form sessions, and allow Tab navigation from the inline script editor to the other form fields.

  Focus the full-screen script editor once it loads so typing edits the script immediately.

- 0262ac8: Hide create-agent intent keys from session detail metadata tags so harness flags are not shown as caller-facing labels.
- ab652e7: Polish the desktop home shell: circular rail icons with shared primary/rail gradients, composer gradient hairline, Agents Registry labeling, header strip alignment, and Agent Config nested in the shell card.
- 28a6a53: Keep answered user questions visible outside Agent steps, and render those cards in gray. A question still waiting for an answer stays out of that accordion, and a short reply after an answered question streams as the answer. Keep session-list screen-reader labels inside the list scroller so they do not stretch the page.
- 8a08bc3: Keep Copy on finished assistant messages and on user messages while a later turn is running. The streaming assistant reply stays without Copy. Edit and Try again stay hidden until the turn finishes.
- 10df815: Opening a saved chat no longer rewrites its model when that model has left the catalog. Send stays disabled until another model is chosen.
- 7f02071: Widen the desktop sidebar with full brand logo and labeled nav; move Docs and Settings under Schedules; embed chat history + filter below Settings; move Environments into Settings; update selected-rail gradient and slate-50 page/sidebar background; add collapse/expand with logo-hover expand on the icon rail; pair IBM Plex Sans with IBM Plex Mono for code.
- a83cfd8: `GET /api/v1/models` now reports `properties.auto_routing` for each model: whether the model supports Auto routing, then the categories it serves and whether it is in the Auto candidate list, or why it is unsupported. It also always returns `canonical_model`, `null` when unknown. The read shape is the new `ResolvedModelProperties`; `ModelProperties` is unchanged.
- 2edb343: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- 6fb294e: Make Connect the primary action and Continue secondary when MCP auth is required.
- 0c25dd3: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- ea59ad1: Cancelled responses show a muted gray status line with the icon instead of a yellow warning box.
- 60a6591: Keep the onboarding MCP Connect buttons usable after an OAuth popup opens, so an abandoned popup no longer leaves them disabled until the page reloads.
- 374dc07: Polish rail icons, secondary hover, and registry sparklines: Agents Registry rail uses the agent glyph, New Agent uses the message-ai-3-line icon, and the New Chat tooltip uses title case. Secondary button hover fill applies instantly with no animation. Agent library daily sparklines use lightly rounded peaks instead of sharp corners.
- b1aa95c: Cache the agent library, agent details, and draft catalog reads on the server React Query client so repeat opens reuse the last result until a mutation invalidates them.
- 7d84a06: Cache Environments and Schedules page reads on the shared server React Query client, and invalidate those queries after create, update, and delete.
- d775ac3: Cache server reads behind a per-server React Query client, and load capabilities through it so refreshes and server swaps stay correct without a host QueryClientProvider.
- 62aae0c: Start the 0.187.0 release candidate line.
- 41ffa49: Rename the model routing categories `direct`, `fixed_steps` and `adaptive` to `basic`, `standard` and `advanced`. Each category description now stands on its own, without referring to another category. `TRUEFOUNDRY_MODEL_ROUTING` `categories` takes the new keys.
- 25a7dd7: Render `thread.switch_model` in the chat thread as an expandable Agent steps row with the event JSON, mirroring context compaction.
- 1b384c3: Reset agent config now clears custom model parameters. Dedicated `maxTokens` and `reasoningEffort` controls are kept.
- 1cd3fdd: Restore the simplified Auto hover tooltip in the model catalog picker.
- a218542: Show cancelled-turn reason banners in live New Chat and Build chat again.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.
- 8a4dfde: Collapse sandbox tool-call frequency by tool name so intents do not each appear as a separate bar of 1.
- 1b384c3: Show a success toast after an agent is created or updated, and remove the extra bottom padding in the Reset agent config dialog.
- b5da597: Fix the session Context Usage metric, which summed every turn's token spend and so always matched the Tokens tile and could never fall after compaction. Context is now read as a snapshot from the last root model call of each turn.
- f90acdb: Ask before turning off tenant web search or deleting a chat from history. Show last-turn status on session lists (warning/failure dots, running title shimmer and jumping dots, desktop full-title hover tip), and sync Chat History status when the live thread starts or finishes so polling resumes after idle/done rows. The shared text shimmer also updates the assistant "Working..." indicator in light mode.
- 7e6dd43: Hide paused status dots after 48 hours of inactivity, and show failed runs with a circle-xmark icon in the agent session list only (no failure chrome in chat history). Session lists poll running and paused rows every 5 seconds, and a poll that sees a new pause also refreshes the activity time so the dot is not stuck hidden.
- 0b09c03: New Agent chats are stamped `tfg.is_create_agent`, and existing sessions are rewritten so they still reopen as the agent builder and stay out of memory.
- b23826a: Remove the blank tail on the session timeline chart, keep a gap between turn bars after a pause, and widen turn bars for sessions with more than 100 turns.
- bc1b589: Show the chat sidebar title when the first turn is created, before the reply finishes.
- 7aa703c: Add an All sessions / My sessions toggle on the Agent Sessions page so users can list only the sessions they created. The filter stays on the sessions list and is removed from other pages and share links.
- 09ec808: Add Settings → Appearance with a typeface picker; default face is Geist
- eb8fc56: Load Memory and Web search settings through queries and show skeletons while they load.
- 8c73885: Shell UI polish: page fade, denser full-height tables (default 25 rows, sticky header), matched sidebar icons, light slate chrome + indigo selected nav items (history unchanged), Agents/Schedules Chat + tighter vertical ellipsis, try-agent history icon (no row age / agent subtitle).
- a218542: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- f301505: Slow chat-history session polling to 30 seconds and skip a tick while a list request is still in flight. The open chat no longer keeps that poll running, and a chat whose activity time moves forward sorts to the top of the sidebar. Approving a paused turn clears its waiting dot from the live transcript instead of leaving it until the next sessions poll.
- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- 6b6d220: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- 10df815: Pin the selected agent at the top of the sidebar history filter after remount, preload the composer Agents list, rename Agent Details Try to Chat, use solid indigo-500 primary buttons in light (gradient only in dark), color Agents Registry sparklines indigo-500, match Agents table row font weight to Schedules, lighten the composer Assistant picker check (indigo-400) with stronger menu elevation, use the chart icon on Agent Details metric cards, set dark sidebar nav active fill to #343439 with zinc-500 border, keep sidebar history unfiltered during Try Agent, and truncate the filtered history heading with a full-name tooltip.
- 1b384c3: Replace the "Editing" header label with an "Unsaved changes" indicator before Reset. It shows only when editing a saved agent and the live config differs from it.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- Updated dependencies [e4fd3d4]
- Updated dependencies [c09039b]
- Updated dependencies [bf0fa02]
- Updated dependencies [3a10a28]
- Updated dependencies [5fa1a8f]
- Updated dependencies [c7cf075]
- Updated dependencies [ff00eb2]
- Updated dependencies [57779a6]
- Updated dependencies [fd24f4c]
- Updated dependencies [7f02071]
- Updated dependencies [0790a1a]
- Updated dependencies [85eee2c]
- Updated dependencies [1f8966c]
- Updated dependencies [be07a30]
- Updated dependencies [b636956]
- Updated dependencies [e5ae93c]
- Updated dependencies [a83cfd8]
- Updated dependencies [b0742ee]
- Updated dependencies [f301505]
- Updated dependencies [2edb343]
- Updated dependencies [62aae0c]
- Updated dependencies [25a7dd7]
- Updated dependencies [80803da]
- Updated dependencies [9bff4a3]
- Updated dependencies [9421cfb]
- Updated dependencies [f90acdb]
- Updated dependencies [a218542]
- Updated dependencies [1cd3fdd]
- Updated dependencies [8732a95]
- Updated dependencies [bf57ece]
  - @truefoundry/trueforge-sdk@0.187.0
  - @truefoundry/trueforge-assistant-ui-runtime@0.187.0

## 0.187.0-rc.3

### Patch Changes

- 1cd3fdd: Address Auto routing UI feedback: drop the Auto catalog tooltip and agent-config candidates row, show full model names via native title on truncate, keep plain Auto in agent config, and scroll Models from the settings content pane.
- 1cd3fdd: Restore the simplified Auto hover tooltip in the model catalog picker.
- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- Updated dependencies [1cd3fdd]
  - @truefoundry/trueforge-sdk@0.187.0-rc.2
  - @truefoundry/trueforge-assistant-ui-runtime@0.187.0-rc.2

## 0.187.0-rc.2

### Patch Changes

- 10df815: Opening a saved chat no longer rewrites its model when that model has left the catalog. Send stays disabled until another model is chosen.
- 10df815: Pin the selected agent at the top of the sidebar history filter after remount, preload the composer Agents list, rename Agent Details Try to Chat, use solid indigo-500 primary buttons in light (gradient only in dark), color Agents Registry sparklines indigo-500, match Agents table row font weight to Schedules, lighten the composer Assistant picker check (indigo-400) with stronger menu elevation, use the chart icon on Agent Details metric cards, set dark sidebar nav active fill to #343439 with zinc-500 border, keep sidebar history unfiltered during Try Agent, and truncate the filtered history heading with a full-name tooltip.

## 0.187.0-rc.1

### Patch Changes

- 0c80700: A turn cut off by a server shutdown now reads "Server stopped the turn before shutting down. Please retry", and the server logs each turn it abandons at shutdown.
- c09039b: The agent config model picker can switch an agent to Auto and choose its candidate models. Auto sits above the provider list, and a warning label on the candidates explains when saved models are no longer in the workspace list, with Review changes and Sync with workspace actions on hover.
  Model picker rows now carry `properties.autoRouting`.
- bf0fa02: The agent spec `model` is now `{ type: "fixed", name, params? }` or `{ type: "auto", candidate_models }` (4 to 10 models).
  A migration rewrites saved agents and inline sessions. Requests without `type` still work.
- 3a10a28: Report agent metrics as a pair: the caller's own figures plus the agent-wide ones, which are null when the caller may not see other users' sessions. The agent library spend column now shows "yours / total", with a dash when the total is withheld.
- 4df13e5: Approve once now approves on click; the chevron beside it opens the menu for other approval options and Deny.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- fd24f4c: The Auto model routing settings card shows which tiers each selected model covers, warns when a tier has no model, and locks models that do not support Auto routing with the reason on hover.
  Model picker rows now carry `properties.autoRouting`.
- 7f02071: Keep agent-builder sessions in Chat History and reopen them in Agent Builder with their saved config; normal chats keep the existing chat flow.
- 0790a1a: The first time Auto model routing is enabled for a tenant, New Chat switches the draft model preference to Auto once. A stored marker keeps later model choices from being overwritten. The model picker shows a hover tooltip explaining Auto routing. Draft spec updates made back to back before a re-render now build on each other instead of the last one winning.
- 3e8184b: Add a collapsible desktop chat-history panel on the New Chat page.
- 66d61da: Add a Chat History search icon that opens a centered popup to filter loaded sessions by title.
- 761508c: Add an Assistant / Agents picker above the New Chat composer and show an agent icon beside the name in Try Agent headers.
- d5f52dc: Keep Tools, attach, model, and reasoning controls interactive while a chat turn is running so users can change settings mid-chat.
- 4e8ade2: Disable Send on draft composers while models are still loading or the default sandbox environment is being resolved, and show why on the button tooltip.
- d85003f: Share sandbox environment reads across chat pickers, and let the host seed capabilities so the shell does not fetch them again after boot.
- 7f5fdba: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 238315f: Add a copy button on environment build failure tooltips so the error text can be copied without opening the environment form.
- 1fa577e: Auto-dismiss error toasts after 10 seconds so stacked failures like request timeouts clear without a manual close.
- 987a4be: Add a reload control to the sandbox file preview header so users can refresh the open artifact while an agent is still editing it.
- 60a6591: Add a first-run onboarding flow that connects a model (required) and MCP servers (optional) when no model provider exists. It replaces the `initialSettingsOpen` prop with an `onboarding` opt-out on `TrueForgeUI`.
- 3fd696a: Edit sandbox environment build scripts inline or full-screen using the shared shell editor, with bounded scrolling and visible line numbers even for empty scripts. Keep nested editor dismissal from closing the environment form.

  Keep lazy-loaded editor contents and read-only options current across form sessions, and allow Tab navigation from the inline script editor to the other form fields.

  Focus the full-screen script editor once it loads so typing edits the script immediately.

- 0262ac8: Hide create-agent intent keys from session detail metadata tags so harness flags are not shown as caller-facing labels.
- ab652e7: Polish the desktop home shell: circular rail icons with shared primary/rail gradients, composer gradient hairline, Agents Registry labeling, header strip alignment, and Agent Config nested in the shell card.
- 28a6a53: Keep answered user questions visible outside Agent steps, and render those cards in gray. A question still waiting for an answer stays out of that accordion, and a short reply after an answered question streams as the answer. Keep session-list screen-reader labels inside the list scroller so they do not stretch the page.
- 8a08bc3: Keep Copy on finished assistant messages and on user messages while a later turn is running. The streaming assistant reply stays without Copy. Edit and Try again stay hidden until the turn finishes.
- 7f02071: Widen the desktop sidebar with full brand logo and labeled nav; move Docs and Settings under Schedules; embed chat history + filter below Settings; move Environments into Settings; update selected-rail gradient and slate-50 page/sidebar background; add collapse/expand with logo-hover expand on the icon rail; pair IBM Plex Sans with IBM Plex Mono for code.
- a83cfd8: `GET /api/v1/models` now reports `properties.auto_routing` for each model: whether the model supports Auto routing, then the categories it serves and whether it is in the Auto candidate list, or why it is unsupported. It also always returns `canonical_model`, `null` when unknown. The read shape is the new `ResolvedModelProperties`; `ModelProperties` is unchanged.
- 2edb343: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- 6fb294e: Make Connect the primary action and Continue secondary when MCP auth is required.
- 0c25dd3: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- ea59ad1: Cancelled responses show a muted gray status line with the icon instead of a yellow warning box.
- 60a6591: Keep the onboarding MCP Connect buttons usable after an OAuth popup opens, so an abandoned popup no longer leaves them disabled until the page reloads.
- 374dc07: Polish rail icons, secondary hover, and registry sparklines: Agents Registry rail uses the agent glyph, New Agent uses the message-ai-3-line icon, and the New Chat tooltip uses title case. Secondary button hover fill applies instantly with no animation. Agent library daily sparklines use lightly rounded peaks instead of sharp corners.
- b1aa95c: Cache the agent library, agent details, and draft catalog reads on the server React Query client so repeat opens reuse the last result until a mutation invalidates them.
- 7d84a06: Cache Environments and Schedules page reads on the shared server React Query client, and invalidate those queries after create, update, and delete.
- d775ac3: Cache server reads behind a per-server React Query client, and load capabilities through it so refreshes and server swaps stay correct without a host QueryClientProvider.
- Start the 0.187.0 release candidate line.
- 41ffa49: Rename the model routing categories `direct`, `fixed_steps` and `adaptive` to `basic`, `standard` and `advanced`. Each category description now stands on its own, without referring to another category. `TRUEFOUNDRY_MODEL_ROUTING` `categories` takes the new keys.
- 25a7dd7: Render `thread.switch_model` in the chat thread as an expandable Agent steps row with the event JSON, mirroring context compaction.
- 1b384c3: Reset agent config now clears custom model parameters. Dedicated `maxTokens` and `reasoningEffort` controls are kept.
- a218542: Show cancelled-turn reason banners in live New Chat and Build chat again.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.
- 8a4dfde: Collapse sandbox tool-call frequency by tool name so intents do not each appear as a separate bar of 1.
- 1b384c3: Show a success toast after an agent is created or updated, and remove the extra bottom padding in the Reset agent config dialog.
- b5da597: Fix the session Context Usage metric, which summed every turn's token spend and so always matched the Tokens tile and could never fall after compaction. Context is now read as a snapshot from the last root model call of each turn.
- f90acdb: Ask before turning off tenant web search or deleting a chat from history. Show last-turn status on session lists (warning/failure dots, running title shimmer and jumping dots, desktop full-title hover tip), and sync Chat History status when the live thread starts or finishes so polling resumes after idle/done rows. The shared text shimmer also updates the assistant "Working..." indicator in light mode.
- 7e6dd43: Hide paused status dots after 48 hours of inactivity, and show failed runs with a circle-xmark icon in the agent session list only (no failure chrome in chat history). Session lists poll running and paused rows every 5 seconds, and a poll that sees a new pause also refreshes the activity time so the dot is not stuck hidden.
- 0b09c03: New Agent chats are stamped `tfg.is_create_agent`, and existing sessions are rewritten so they still reopen as the agent builder and stay out of memory.
- b23826a: Remove the blank tail on the session timeline chart, keep a gap between turn bars after a pause, and widen turn bars for sessions with more than 100 turns.
- bc1b589: Show the chat sidebar title when the first turn is created, before the reply finishes.
- 7aa703c: Add an All sessions / My sessions toggle on the Agent Sessions page so users can list only the sessions they created. The filter stays on the sessions list and is removed from other pages and share links.
- 09ec808: Add Settings → Appearance with a typeface picker; default face is Geist
- eb8fc56: Load Memory and Web search settings through queries and show skeletons while they load.
- 8c73885: Shell UI polish: page fade, denser full-height tables (default 25 rows, sticky header), matched sidebar icons, light slate chrome + indigo selected nav items (history unchanged), Agents/Schedules Chat + tighter vertical ellipsis, try-agent history icon (no row age / agent subtitle).
- a218542: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- f301505: Slow chat-history session polling to 30 seconds and skip a tick while a list request is still in flight. The open chat no longer keeps that poll running, and a chat whose activity time moves forward sorts to the top of the sidebar. Approving a paused turn clears its waiting dot from the live transcript instead of leaving it until the next sessions poll.
- 6b6d220: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- 1b384c3: Replace the "Editing" header label with an "Unsaved changes" indicator before Reset. It shows only when editing a saved agent and the live config differs from it.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- Updated dependencies [e4fd3d4]
- Updated dependencies [c09039b]
- Updated dependencies [bf0fa02]
- Updated dependencies [3a10a28]
- Updated dependencies [5fa1a8f]
- Updated dependencies [c7cf075]
- Updated dependencies [ff00eb2]
- Updated dependencies [57779a6]
- Updated dependencies [fd24f4c]
- Updated dependencies [7f02071]
- Updated dependencies [0790a1a]
- Updated dependencies [85eee2c]
- Updated dependencies [1f8966c]
- Updated dependencies [be07a30]
- Updated dependencies [b636956]
- Updated dependencies [e5ae93c]
- Updated dependencies [a83cfd8]
- Updated dependencies [b0742ee]
- Updated dependencies [f301505]
- Updated dependencies [2edb343]
- Updated dependencies
- Updated dependencies [25a7dd7]
- Updated dependencies [80803da]
- Updated dependencies [9bff4a3]
- Updated dependencies [9421cfb]
- Updated dependencies [f90acdb]
- Updated dependencies [a218542]
- Updated dependencies [8732a95]
- Updated dependencies [bf57ece]
  - @truefoundry/trueforge-sdk@0.187.0-rc.1
  - @truefoundry/trueforge-assistant-ui-runtime@0.187.0-rc.1

## 0.186.0

### Patch Changes

- 3e8184b: Add a collapsible desktop chat-history panel on the New Chat page.
- 4e8ade2: Disable Send on draft composers while models are still loading or the default sandbox environment is being resolved, and show why on the button tooltip.
- 7f5fdba: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 2edb343: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- 0c25dd3: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- a218542: Show cancelled-turn reason banners in live New Chat and Build chat again.
- f90acdb: Ask before turning off tenant web search or deleting a chat from history. Show last-turn status on session lists (warning/failure dots, running title shimmer and jumping dots, desktop full-title hover tip), and sync Chat History status when the live thread starts or finishes so polling resumes after idle/done rows. The shared text shimmer also updates the assistant "Working..." indicator in light mode.
- 60deef7: Hide paused status dots after 48 hours of inactivity, and show failed runs with a circle-xmark icon in the agent session list only (no failure chrome in chat history). Session lists poll running and paused rows every 5 seconds, and a poll that sees a new pause also refreshes the activity time so the dot is not stuck hidden.
- a8c613b: Show the chat sidebar title when the first turn is created, before the reply finishes.
- a218542: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- 6b6d220: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- Updated dependencies [be07a30]
- Updated dependencies [a80ed4a]
- Updated dependencies [2edb343]
- Updated dependencies [f90acdb]
- Updated dependencies [a218542]
- Updated dependencies [bf57ece]
  - @truefoundry/trueforge-assistant-ui-runtime@0.186.0
  - @truefoundry/trueforge-sdk@0.186.0

## 0.186.0-rc.3

### Patch Changes

- Updated dependencies [a80ed4a]
  - @truefoundry/trueforge-sdk@0.186.0-rc.1

## 0.186.0-rc.2

### Patch Changes

- 60deef7: Hide paused status dots after 48 hours of inactivity, and show failed runs with a circle-xmark icon in the agent session list only (no failure chrome in chat history). Session lists poll running and paused rows every 5 seconds, and a poll that sees a new pause also refreshes the activity time so the dot is not stuck hidden.
- a8c613b: Show the chat sidebar title when the first turn is created, before the reply finishes.

## 0.186.0-rc.1

### Patch Changes

- 3e8184b: Add a collapsible desktop chat-history panel on the New Chat page.
- 4e8ade2: Disable Send on draft composers while models are still loading or the default sandbox environment is being resolved, and show why on the button tooltip.
- 7f5fdba: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 2edb343: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- 0c25dd3: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- a218542: Show cancelled-turn reason banners in live New Chat and Build chat again.
- f90acdb: Ask before turning off tenant web search or deleting a chat from history. Show last-turn status on session lists (warning/failure dots, running title shimmer and jumping dots, desktop full-title hover tip), and sync Chat History status when the live thread starts or finishes so polling resumes after idle/done rows. The shared text shimmer also updates the assistant "Working..." indicator in light mode.
- a218542: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- 6b6d220: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- Updated dependencies [be07a30]
- Updated dependencies [2edb343]
- Updated dependencies [f90acdb]
- Updated dependencies [a218542]
- Updated dependencies [bf57ece]
  - @truefoundry/trueforge-assistant-ui-runtime@0.186.0-rc.1

## 0.185.0

### Patch Changes

- 5714397: Add a Memory toggle to the agent builder, shown once the tenant has a memory provider. In OSS, admins configure Zep in Settings → Memory (`/api/v1/settings/memory-providers`); in TrueFoundry mode it comes from `TRUEFOUNDRY_MEMORY_*` env. A tenant-wide memory switch, off by default, gates memory in chats, ingestion, and agent specs.
- 11c7a95: Fill the first-chat sidebar title from GET /sessions via generateTitle instead of a rename PATCH that Ask TFY rejects.
- 660f649: Remove the deprecated session `shared` field and PATCH sharing flow in favor of access grants, and drop the unused `session.shared` database column. Rename the exported `CreatedBySubject` schema/type to `Subject` without changing creator fields. These API and type removals are breaking changes for consumers.
- 57ef77a: Make the list session events and list turn events page size configurable.

  - `LIST_EVENTS_PAGE_LIMIT_MAX` (default 500) sets the default and max `limit` for `GET /sessions/{session_id}/events` and `GET /sessions/{session_id}/turns/{turn_id}/events`. Larger values return 400.
  - The `listEvents`, `listTurnEvents`, and `listSessionEvents` server ports no longer take `limit`; the server setting controls the page size.

- 43366e0: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- 0a9699f: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 521c7df: Keep real destinations on external markdown links so copying a message pastes original URLs instead of the session page (`#`).
- c5dea02: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- 35882e8: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- cadd0d1: Add the built-in TrueForge MCP server for managing agents and supporting resources from draft sessions.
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

- 9900d65: Enforce the environment-configured sandbox build-script limit in API requests and hide the limit counter in the environment form.
- c5dea02: Show cancelled-turn reason banners in live New Chat and Build chat again.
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
- 80c18f7: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- c5dea02: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- Updated dependencies [5714397]
- Updated dependencies [11c7a95]
- Updated dependencies [660f649]
- Updated dependencies [57ef77a]
- Updated dependencies [0a9699f]
- Updated dependencies [475c0c2]
- Updated dependencies [c5dea02]
- Updated dependencies [236d74b]
- Updated dependencies [1998de5]
- Updated dependencies [5e1e78f]
- Updated dependencies [8ef66cc]
- Updated dependencies [c5dea02]
- Updated dependencies [2343fe7]
- Updated dependencies [c5dea02]
  - @truefoundry/trueforge-assistant-ui-runtime@0.185.0
  - @truefoundry/trueforge-sdk@0.185.0

## 0.185.0-rc.5

### Patch Changes

- 43366e0: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.

## 0.185.0-rc.4

### Patch Changes

- 0a9699f: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- Updated dependencies [0a9699f]
  - @truefoundry/trueforge-assistant-ui-runtime@0.185.0-rc.3

## 0.185.0-rc.3

### Patch Changes

- c5dea02: Prefer tool-approval chrome over MCP auth when both are pending, keep Connect/ask-user/custom prompts usable while siblings run without inventing paused turnState on later content, dismiss Continue without a blank Working gap, and show Cancelling feedback on the composer stop button.
- c5dea02: Show cancelled-turn reason banners in live New Chat and Build chat again.
- c5dea02: Show why a chat turn stopped: readable reasons for stopped, timed-out, and interrupted turns, hidden only when a newer message replaced the turn.
- c5dea02: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- Updated dependencies [c5dea02]
- Updated dependencies [c5dea02]
- Updated dependencies [c5dea02]
  - @truefoundry/trueforge-assistant-ui-runtime@0.185.0-rc.2

## 0.185.0-rc.2

### Patch Changes

- 35882e8: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- 80c18f7: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.

## 0.185.0-rc.1

### Patch Changes

- 5714397: Add a Memory toggle to the agent builder, shown once the tenant has a memory provider. In OSS, admins configure Zep in Settings → Memory (`/api/v1/settings/memory-providers`); in TrueFoundry mode it comes from `TRUEFOUNDRY_MEMORY_*` env. A tenant-wide memory switch, off by default, gates memory in chats, ingestion, and agent specs.
- 11c7a95: Fill the first-chat sidebar title from GET /sessions via generateTitle instead of a rename PATCH that Ask TFY rejects.
- 660f649: Remove the deprecated session `shared` field and PATCH sharing flow in favor of access grants, and drop the unused `session.shared` database column. Rename the exported `CreatedBySubject` schema/type to `Subject` without changing creator fields. These API and type removals are breaking changes for consumers.
- 57ef77a: Make the list session events and list turn events page size configurable.

  - `LIST_EVENTS_PAGE_LIMIT_MAX` (default 100) sets the default and max `limit` for `GET /sessions/{session_id}/events` and `GET /sessions/{session_id}/turns/{turn_id}/events`. Larger values return 400.
  - The `listEvents`, `listTurnEvents`, and `listSessionEvents` server ports no longer take `limit`; the server setting controls the page size.

- 521c7df: Keep real destinations on external markdown links so copying a message pastes original URLs instead of the session page (`#`).
- cadd0d1: Add the built-in TrueForge MCP server for managing agents and supporting resources from draft sessions.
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

- 9900d65: Enforce the environment-configured sandbox build-script limit in API requests and hide the limit counter in the environment form.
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
- Updated dependencies [5714397]
- Updated dependencies [11c7a95]
- Updated dependencies [660f649]
- Updated dependencies [57ef77a]
- Updated dependencies [475c0c2]
- Updated dependencies [236d74b]
- Updated dependencies [1998de5]
- Updated dependencies [5e1e78f]
- Updated dependencies [8ef66cc]
- Updated dependencies [2343fe7]
  - @truefoundry/trueforge-assistant-ui-runtime@0.185.0-rc.1
  - @truefoundry/trueforge-sdk@0.185.0-rc.1

## 0.184.0

### Patch Changes

- e022b61: Show a back control before the agent name after Try so the header can return to the agents page.
- 117b013: Hide cancelled-turn reason banners in live New Chat and Build chat; keep them on the Sessions page session detail.
- f3998c9: Gate Environments chrome and CRUD on provider env support: hide UI and return 422 when the shared sandbox has no snapshot/env concept. Capabilities expose `sandbox.environments.enabled` for that gate.
- b70c7ca: Warn in agent runtime settings when the sandbox is turned off, since TrueForge will not work properly without it.
- 41cfa0e: Sessions token tooltips lead with total tokens, then input and output, using exact counts. The only bar is the input breakdown. Output, cache read, and cache write are separate rows.
- 50ac5e4: Clarify share dialog copy: private access is now "Restricted" and the invite field asks for a name or email. People picked for an invite now show as chips inside the search field (Backspace removes the last one). The session owner is listed first, marked "(you)" when they are the current user, with capitalized access roles and the shared avatar initials.
- 4f135d4: User search matches in the session share dialog open from the multi-select field as an overlay. A search with no matches shows "No matching users". The popup dismisses on Escape or outside click, and loading starts with the query so the empty state does not flash.
- 1b30b71: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.
- Updated dependencies [f3998c9]
- Updated dependencies [1b30b71]
  - @truefoundry/trueforge-assistant-ui-runtime@0.184.0
  - @truefoundry/trueforge-sdk@0.184.0

## 0.184.0-rc.1

### Patch Changes

- e022b61: Show a back control before the agent name after Try so the header can return to the agents page.
- 117b013: Hide cancelled-turn reason banners in live New Chat and Build chat; keep them on the Sessions page session detail.
- f3998c9: Gate Environments chrome and CRUD on provider env support: hide UI and return 422 when the shared sandbox has no snapshot/env concept. Capabilities expose `sandbox.environments.enabled` for that gate.
- b70c7ca: Warn in agent runtime settings when the sandbox is turned off, since TrueForge will not work properly without it.
- 41cfa0e: Sessions token tooltips lead with total tokens, then input and output, using exact counts. The only bar is the input breakdown. Output, cache read, and cache write are separate rows.
- 50ac5e4: Clarify share dialog copy: private access is now "Restricted" and the invite field asks for a name or email. People picked for an invite now show as chips inside the search field (Backspace removes the last one). The session owner is listed first, marked "(you)" when they are the current user, with capitalized access roles and the shared avatar initials.
- 4f135d4: User search matches in the session share dialog open from the multi-select field as an overlay. A search with no matches shows "No matching users". The popup dismisses on Escape or outside click, and loading starts with the query so the empty state does not flash.
- 1b30b71: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.
- Updated dependencies [f3998c9]
- Updated dependencies [1b30b71]
  - @truefoundry/trueforge-assistant-ui-runtime@0.184.0-rc.1
  - @truefoundry/trueforge-sdk@0.184.0-rc.1

## 0.183.0

### Patch Changes

- b51ed35: Show a back control before the agent name after Try so the header can return to the agents page.
- 218c95e: Show a Configure model button that opens Settings when the model catalog is empty, instead of a Select model dropdown with a ? monogram.
- e3fed89: Let users without manage access open an environment in a read-only drawer to view its configuration.
- ecb51f7: Omit tenant session grants from the session access collaborator list; tenant-wide sharing stays on `session.shared`.
- f2ead70: Link the Runtime Config header to the create-agent docs.
- 5d9f7e1: Warn in agent runtime settings when the sandbox is turned off, since TrueForge will not work properly without it.
- ecb51f7: Share sessions with specific users when capabilities report `session_sharing.users`: Harness implements the session access port (invite search, grants, revoke); tenant-wide access still uses the session `shared` flag.
- 5d9f7e1: Clarify share dialog copy: private access is now "Restricted" and the invite field asks for a name or email. People picked for an invite now show as chips inside the search field (Backspace removes the last one). The session owner is listed first, marked "(you)" when they are the current user, with capitalized access roles and the shared avatar initials.
- 0c8bd18: Mark the Skills version dropdown "latest" badge from the highest version returned by listVersions, so a stale catalog snapshot cannot label an older row.
- 61872ac: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.
- Updated dependencies [ecb51f7]
- Updated dependencies [61872ac]
  - @truefoundry/trueforge-assistant-ui-runtime@0.183.0
  - @truefoundry/trueforge-sdk@0.183.0

## 0.183.0-rc.4

### Patch Changes

- 61872ac: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.
- Updated dependencies [61872ac]
  - @truefoundry/trueforge-assistant-ui-runtime@0.183.0-rc.2
  - @truefoundry/trueforge-sdk@0.183.0-rc.1

## 0.183.0-rc.3

### Patch Changes

- b51ed35: Show a back control before the agent name after Try so the header can return to the agents page.

## 0.183.0-rc.2

### Patch Changes

- 5d9f7e1: Warn in agent runtime settings when the sandbox is turned off, since TrueForge will not work properly without it.
- 5d9f7e1: Clarify share dialog copy: private access is now "Restricted" and the invite field asks for a name or email. People picked for an invite now show as chips inside the search field (Backspace removes the last one). The session owner is listed first, marked "(you)" when they are the current user, with capitalized access roles and the shared avatar initials.

## 0.183.0-rc.1

### Patch Changes

- 218c95e: Show a Configure model button that opens Settings when the model catalog is empty, instead of a Select model dropdown with a ? monogram.
- e3fed89: Let users without manage access open an environment in a read-only drawer to view its configuration.
- ecb51f7: Omit tenant session grants from the session access collaborator list; tenant-wide sharing stays on `session.shared`.
- f2ead70: Link the Runtime Config header to the create-agent docs.
- ecb51f7: Share sessions with specific users when capabilities report `session_sharing.users`: Harness implements the session access port (invite search, grants, revoke); tenant-wide access still uses the session `shared` flag.
- 0c8bd18: Mark the Skills version dropdown "latest" badge from the highest version returned by listVersions, so a stale catalog snapshot cannot label an older row.
- Updated dependencies [ecb51f7]
  - @truefoundry/trueforge-assistant-ui-runtime@0.183.0-rc.1

## 0.182.0

### Patch Changes

- 48efe38: Show context compaction in chat agent steps as Summarizing/Summarized context with expandable event JSON, and mark Summary on the session event timeline.
- 00f5d15: Close the environment delete confirm dialog before the request so error toasts stay visible above the modal.
- cc28923: Stamp `tfg.source: ui` metadata on UI-created sessions and filter Chat History on it so scheduled sessions are hidden by default.
- 343d271: Show what the agent or sub-agent is currently doing in the loader instead of a static "Working...", including context summarization, and add "Taking longer than expected" when thinking, the model, a tool call, or summarization runs long. Show step count on sub-agent cards.
- 834d1f6: Show the model catalog warning in the composer and agent-config model pickers when reasoning effort or context length is not configured.
- ae7c705: Omit tenant session grants from the session access collaborator list; tenant-wide sharing stays on `session.shared`.
- c743bff: Remove the Last run column from the agents library page.
- 0c84db0: Link scheduled sessions to their schedule by id from the session list tooltip.
- ae7c705: Share sessions with specific users when capabilities report `session_sharing.users`: Harness implements the session access port (invite search, grants, revoke); tenant-wide access still uses the session `shared` flag.
- ac5c91f: Render in-progress tip turns in session detail from already-loaded events and show that the turn may still be incomplete.
- ef6f332: Show "Taking longer than expected" only after a minute without new stream content, so live tool-argument and reasoning updates keep the working label.
- Updated dependencies [48efe38]
- Updated dependencies [cc28923]
- Updated dependencies [834d1f6]
- Updated dependencies [cf786ee]
- Updated dependencies [ee31bcd]
- Updated dependencies [ae7c705]
- Updated dependencies [ac5c91f]
  - @truefoundry/trueforge-assistant-ui-runtime@0.182.0
  - @truefoundry/trueforge-sdk@0.182.0

## 0.182.0-rc.2

### Patch Changes

- ae7c705: Omit tenant session grants from the session access collaborator list; tenant-wide sharing stays on `session.shared`.
- ae7c705: Share sessions with specific users when capabilities report `session_sharing.users`: Harness implements the session access port (invite search, grants, revoke); tenant-wide access still uses the session `shared` flag.
- Updated dependencies [ae7c705]
  - @truefoundry/trueforge-assistant-ui-runtime@0.182.0-rc.2

## 0.182.0-rc.1

### Patch Changes

- 48efe38: Show context compaction in chat agent steps as Summarizing/Summarized context with expandable event JSON, and mark Summary on the session event timeline.
- 00f5d15: Close the environment delete confirm dialog before the request so error toasts stay visible above the modal.
- cc28923: Stamp `tfg.source: ui` metadata on UI-created sessions and filter Chat History on it so scheduled sessions are hidden by default.
- 343d271: Show what the agent or sub-agent is currently doing in the loader instead of a static "Working...", including context summarization, and add "Taking longer than expected" when thinking, the model, a tool call, or summarization runs long. Show step count on sub-agent cards.
- 834d1f6: Show the model catalog warning in the composer and agent-config model pickers when reasoning effort or context length is not configured.
- c743bff: Remove the Last run column from the agents library page.
- 0c84db0: Link scheduled sessions to their schedule by id from the session list tooltip.
- ac5c91f: Render in-progress tip turns in session detail from already-loaded events and show that the turn may still be incomplete.
- ef6f332: Show "Taking longer than expected" only after a minute without new stream content, so live tool-argument and reasoning updates keep the working label.
- Updated dependencies [48efe38]
- Updated dependencies [cc28923]
- Updated dependencies [834d1f6]
- Updated dependencies [cf786ee]
- Updated dependencies [ee31bcd]
- Updated dependencies [ac5c91f]
  - @truefoundry/trueforge-assistant-ui-runtime@0.182.0-rc.1
  - @truefoundry/trueforge-sdk@0.182.0-rc.1

## 0.181.0

### Patch Changes

- af832dc: Always show max tokens and reasoning effort in Agent Config, with playground fallbacks when the model does not advertise them.
- 47b8bb3: Dense Agents library rows: nest creator under the name, two-line configuration, and per-page sessions/spend/14d sparkline/last-run when metrics are available.
- e02faa5: Render ask-question prompt text as Markdown so bold and lists display correctly.
- 8f1a03c: Fix sandbox artifact download when the path contains parentheses.
- 258f528: Keep the Build Agent config when starting a new chat, confirm before Reset, and honor a stored sandbox environment name.
- 9bed345: Emit `thread.context_compaction_started` / `thread.context_compaction_finished` around context compaction (trigger, usage, duration_ms).
- 28f5105: Allow entering a custom cron expression when creating or editing a schedule.
- 67fc305: Default the reasoning effort to `medium` when the selected model offers it, instead of defaulting to the lowest effort. TrueFoundry model listing now passes `mergeParams` to the provider-integrations API so provider-level parameter defaults are included in each model's advertised parameters.
- c9702cb: Fix model and tools controls reappearing when reopening a new chat created with a saved agent.
- 4dc8aeb: Route shared-session viewers to the read-only session view and hide in-flight turns.
- f6aa5d3: Edit agent instructions in a Monaco markdown editor with line numbers, folding, and a full-screen mode.
- e02faa5: Restore bullet and number markers for Markdown lists.
- 7fbb394: Let context, cost-per-turn, and tool-call metric tooltips scroll when the list or a label is too long to fit.
- e057a23: Keep web search enabled by default in New Chat when the web search capability is available.
- 0c071f6: Default reasoning effort now follows `medium` → `high` → `low` in both the draft (New Chat) composer and the agent builder (Agent Config) when the selected model does not offer `medium`, instead of falling back to the lowest offered effort.
- 90c7b1c: Unify admin checks with `hasAdminRole` (tenant-admin in TrueFoundry) and gate sandbox environment create to admins while allowing the creator or an admin to update or delete. Expose schedule and sandbox environment `MANAGE`/`DELETE` (and tenant `sandbox_environment` `CREATE`) via list-permissions so the UI matches the API; settings access remains disabled in TrueFoundry via `canAccessSettings`.
- 1825269: Show check and triangle-alert icons on sandbox environment Ready and Failed status badges.
- 36f95f5: Open the linked session in the Sessions page when clicking a schedule run on the Schedules page.
- 5da7916: Show a token breakdown donut next to the session Tokens metric.
- 457d16e: Show the model name in each turn header of the session view.
- 3171ad8: Show sub-agent model time between tool-only replies on the session timeline.
- 7fbb394: Let the session timeline chart scroll horizontally when a session has many turns.
- 8f5b347: Show each turn's created and completed time in the session timeline hover.
- Updated dependencies [5bb093e]
- Updated dependencies [9bed345]
- Updated dependencies [2b88c4b]
- Updated dependencies [90c7b1c]
- Updated dependencies [36f95f5]
- Updated dependencies [457d16e]
- Updated dependencies [28f5105]
  - @truefoundry/trueforge-sdk@0.181.0
  - @truefoundry/trueforge-assistant-ui-runtime@0.181.0

## 0.181.0-rc.1

### Patch Changes

- af832dc: Always show max tokens and reasoning effort in Agent Config, with playground fallbacks when the model does not advertise them.
- 47b8bb3: Dense Agents library rows: nest creator under the name, two-line configuration, and per-page sessions/spend/14d sparkline/last-run when metrics are available.
- e02faa5: Render ask-question prompt text as Markdown so bold and lists display correctly.
- 8f1a03c: Fix sandbox artifact download when the path contains parentheses.
- 258f528: Keep the Build Agent config when starting a new chat, confirm before Reset, and honor a stored sandbox environment name.
- 9bed345: Emit `thread.context_compaction_started` / `thread.context_compaction_finished` around context compaction (trigger, usage, duration_ms).
- 28f5105: Allow entering a custom cron expression when creating or editing a schedule.
- 67fc305: Default the reasoning effort to `medium` when the selected model offers it, instead of defaulting to the lowest effort. TrueFoundry model listing now passes `mergeParams` to the provider-integrations API so provider-level parameter defaults are included in each model's advertised parameters.
- c9702cb: Fix model and tools controls reappearing when reopening a new chat created with a saved agent.
- 4dc8aeb: Route shared-session viewers to the read-only session view and hide in-flight turns.
- f6aa5d3: Edit agent instructions in a Monaco markdown editor with line numbers, folding, and a full-screen mode.
- e02faa5: Restore bullet and number markers for Markdown lists.
- 7fbb394: Let context, cost-per-turn, and tool-call metric tooltips scroll when the list or a label is too long to fit.
- e057a23: Keep web search enabled by default in New Chat when the web search capability is available.
- 0c071f6: Default reasoning effort now follows `medium` → `high` → `low` in both the draft (New Chat) composer and the agent builder (Agent Config) when the selected model does not offer `medium`, instead of falling back to the lowest offered effort.
- 90c7b1c: Unify admin checks with `hasAdminRole` (tenant-admin in TrueFoundry) and gate sandbox environment create to admins while allowing the creator or an admin to update or delete. Expose schedule and sandbox environment `MANAGE`/`DELETE` (and tenant `sandbox_environment` `CREATE`) via list-permissions so the UI matches the API; settings access remains disabled in TrueFoundry via `canAccessSettings`.
- 1825269: Show check and triangle-alert icons on sandbox environment Ready and Failed status badges.
- 36f95f5: Open the linked session in the Sessions page when clicking a schedule run on the Schedules page.
- 5da7916: Show a token breakdown donut next to the session Tokens metric.
- 457d16e: Show the model name in each turn header of the session view.
- 3171ad8: Show sub-agent model time between tool-only replies on the session timeline.
- 7fbb394: Let the session timeline chart scroll horizontally when a session has many turns.
- 8f5b347: Show each turn's created and completed time in the session timeline hover.
- Updated dependencies [5bb093e]
- Updated dependencies [9bed345]
- Updated dependencies [2b88c4b]
- Updated dependencies [90c7b1c]
- Updated dependencies [36f95f5]
- Updated dependencies [457d16e]
- Updated dependencies [28f5105]
  - @truefoundry/trueforge-sdk@0.181.0-rc.1
  - @truefoundry/trueforge-assistant-ui-runtime@0.181.0-rc.1

## 0.180.0

### Patch Changes

- ca29d8f: Render lightbulb icon on Skills section header in Agent Config panel.
- 58d7159: Dense Agents library rows: nest creator under the name, two-line configuration, and per-page sessions/spend/14d sparkline/last-run when metrics are available.
- 7f2be59: Prefix public `AnalyticsEvents` names with `trueforge.` so host sinks (e.g. PostHog) can namespace product events.
- 58d7159: Keep the Build Agent config when starting a new chat, confirm before Reset, and honor a stored sandbox environment name.
- 0a1606d: Default the reasoning effort to `medium` when the selected model offers it, instead of defaulting to the lowest effort. TrueFoundry model listing now passes `mergeParams` to the provider-integrations API so provider-level parameter defaults are included in each model's advertised parameters.
- 2bbdf4e: Show the full model name in a tooltip when the new-chat model selector label is truncated.
- 6bf93de: Keep Build Agent skills selected after a turn by matching session FQN mounts against catalog attach keys and display names during draft preference reconcile.
- 99c39ee: Hide the session share URL when access is Only you.
- 58d7159: Route shared-session viewers to the read-only session view and hide in-flight turns.
- 942a0e5: Show the full MCP tool and skill description in a tooltip when the truncated label is hovered in the picker modals.
- f10e3b8: Default reasoning effort now follows `medium` → `high` → `low` in both the draft (New Chat) composer and the agent builder (Agent Config) when the selected model does not offer `medium`, instead of falling back to the lowest offered effort.
- aa58442: Reject folder drops in chat attachments so they cannot block message send.
- aea048e: Clear instructions/MCP/skills when revisiting Build Agent after save, and add a Reset control on the chat header.
- c6ef7d1: Adopt the loaded session agent spec when resuming chat history so New Chat draft edits no longer PATCH over the saved sandbox environment; lock composer environment selection after a session exists; read/write sandbox `environmentName` so resumed chats show the correct environment; and keep showing a deleted environment from the agent spec.
- 58d7159: Show check and triangle-alert icons on sandbox environment Ready and Failed status badges.
- 531350e: Emit `trueforge.sdk.http_timeout` with the request endpoint for every SDK HTTP timeout, and show a clear "Request timed out" toast instead of "Something went wrong" with a bare "timeout" detail.
- 5c22006: Show the session creator avatar in the sessions list meta row, with the subject name on hover.
- e4caefb: Surface cancelled turn reasons and failed sub-agents on the Agent Sessions timeline and metrics; project unfinished nested sub-agents as cancelled when the parent turn is already terminal, remap abort-shaped child thread.done errors (e.g. LLM stream aborted) to cancelled on cancelled turns, and close unfinished sub-agent chart bars at turn.done when thread.done is missing.
- 9208cc8: Allow tenant members to use sandbox environments created by other members while keeping update and delete actions restricted to the creator.
- 5da156a: Add a host-overridable Register Skills action next to the Skills modal title. The default slot waits for capabilities, routes to Settings → Skills or a platform URL, and hides when neither applies.
- 8d4cc1c: Show a full-pane "Unable to load session" for inaccessible session deep links and sessions-browser details instead of toasting and redirecting away.
- Updated dependencies [5d9b938]
- Updated dependencies [aa58442]
- Updated dependencies [c6ef7d1]
- Updated dependencies [5c22006]
- Updated dependencies [e4caefb]
  - @truefoundry/trueforge-assistant-ui-runtime@0.180.0
  - @truefoundry/trueforge-sdk@0.180.0

## 0.180.0-rc.5

### Patch Changes

- f10e3b8: Default reasoning effort now follows `medium` → `high` → `low` in both the draft (New Chat) composer and the agent builder (Agent Config) when the selected model does not offer `medium`, instead of falling back to the lowest offered effort.

## 0.180.0-rc.4

### Patch Changes

- 0a1606d: Default the reasoning effort to `medium` when the selected model offers it (falling back to the lowest real effort otherwise), instead of defaulting to the lowest effort. TrueFoundry model listing now passes `mergeParams` to the provider-integrations API so provider-level parameter defaults are included in each model's advertised parameters.

## 0.180.0-rc.3

### Patch Changes

- 58d7159: Dense Agents library rows: nest creator under the name, two-line configuration, and per-page sessions/spend/14d sparkline/last-run when metrics are available.
- 58d7159: Keep the Build Agent config when starting a new chat, confirm before Reset, and honor a stored sandbox environment name.
- 58d7159: Route shared-session viewers to the read-only session view and hide in-flight turns.
- 58d7159: Show check and triangle-alert icons on sandbox environment Ready and Failed status badges.

## 0.180.0-rc.2

### Patch Changes

- Updated dependencies [5d9b938]
  - @truefoundry/trueforge-assistant-ui-runtime@0.180.0-rc.2

## 0.180.0-rc.1

### Patch Changes

- ca29d8f: Render lightbulb icon on Skills section header in Agent Config panel.
- 7f2be59: Prefix public `AnalyticsEvents` names with `trueforge.` so host sinks (e.g. PostHog) can namespace product events.
- 2bbdf4e: Show the full model name in a tooltip when the new-chat model selector label is truncated.
- 6bf93de: Keep Build Agent skills selected after a turn by matching session FQN mounts against catalog attach keys and display names during draft preference reconcile.
- 99c39ee: Hide the session share URL when access is Only you.
- 942a0e5: Show the full MCP tool and skill description in a tooltip when the truncated label is hovered in the picker modals.
- aa58442: Reject folder drops in chat attachments so they cannot block message send.
- aea048e: Clear instructions/MCP/skills when revisiting Build Agent after save, and add a Reset control on the chat header.
- c6ef7d1: Adopt the loaded session agent spec when resuming chat history so New Chat draft edits no longer PATCH over the saved sandbox environment; lock composer environment selection after a session exists; read/write sandbox `environmentName` so resumed chats show the correct environment; and keep showing a deleted environment from the agent spec.
- 531350e: Emit `trueforge.sdk.http_timeout` with the request endpoint for every SDK HTTP timeout, and show a clear "Request timed out" toast instead of "Something went wrong" with a bare "timeout" detail.
- 5c22006: Show the session creator avatar in the sessions list meta row, with the subject name on hover.
- e4caefb: Surface cancelled turn reasons and failed sub-agents on the Agent Sessions timeline and metrics; project unfinished nested sub-agents as cancelled when the parent turn is already terminal, remap abort-shaped child thread.done errors (e.g. LLM stream aborted) to cancelled on cancelled turns, and close unfinished sub-agent chart bars at turn.done when thread.done is missing.
- 9208cc8: Allow tenant members to use sandbox environments created by other members while keeping update and delete actions restricted to the creator.
- 5da156a: Add a host-overridable Register Skills action next to the Skills modal title. The default slot waits for capabilities, routes to Settings → Skills or a platform URL, and hides when neither applies.
- 8d4cc1c: Show a full-pane "Unable to load session" for inaccessible session deep links and sessions-browser details instead of toasting and redirecting away.
- Updated dependencies [aa58442]
- Updated dependencies [c6ef7d1]
- Updated dependencies [5c22006]
- Updated dependencies [e4caefb]
  - @truefoundry/trueforge-assistant-ui-runtime@0.180.0-rc.1

## 0.179.0

### Patch Changes

- 1513e91: Show cancelled turn reasons in chat and session detail via an orange cancelled banner, projecting the wire reason on message metadata from turn.done (including live commits).
- bf619ad: Show Web search as a Built-in connector toggle in New Chat, persist an explicit chat draft choice across New Chat / reload, and restore capability-forced off only when the user never chose off.
- 18d4051: Keep draft spec sync on its existing debounce by flushing the agent config drawer only when it unmounts.
- 95f5c5c: Remove the sandbox-environments frontend feature flag and always enable environments UI.
- 6c07afa: Toast API errors when creating or updating a sandbox environment so failures are visible outside the drawer form.
- 84f71bf: Confirm before opening external markdown links or loading external markdown images, with per-host "Don't ask again" in localStorage.
- f5672f1: Show MCP auth resume turn boundaries and unanswered ask_user prompts in Sessions view.
- 1674b71: Allow opening model settings dropdown by clicking the model parameters summary in Agent Config.
- f0aa52d: Adopt the loaded session agent spec when resuming chat history so New Chat draft edits no longer PATCH over the saved sandbox environment; lock composer environment selection after a session exists; read/write sandbox `environmentName` so resumed chats show the correct environment; and keep showing a deleted environment from the agent spec.
- 694a572: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- e25945d: Add configurable sandbox resource caps and limit environment variable and secret names in the UI.
- 6b42368: Point the Environments secrets "Learn more" link at the Sandbox docs section on how environment changes reach a running session.
- 09f07f0: Show the sandbox disabled-with-skills tooltip only on the switch, not the whole row.
- 7a81826: Explain higher session-level turn counts when the tip lineage is shorter than session total
- bbe23c8: Surface cancelled turn reasons and failed sub-agents on the Agent Sessions timeline and metrics; project unfinished nested sub-agents as cancelled when the parent turn is already terminal, remap abort-shaped child thread.done errors (e.g. LLM stream aborted) to cancelled on cancelled turns, and close unfinished sub-agent chart bars at turn.done when thread.done is missing.
- a2f2877: Allow tenant members to use sandbox environments created by other members while keeping update and delete actions restricted to the creator.
- Updated dependencies [1513e91]
- Updated dependencies [f5672f1]
- Updated dependencies [f0aa52d]
- Updated dependencies [694a572]
- Updated dependencies [bbe23c8]
  - @truefoundry/trueforge-assistant-ui-runtime@0.179.0
  - @truefoundry/trueforge-sdk@0.179.0

## 0.179.0-rc.3

### Patch Changes

- a2f2877: Allow tenant members to use sandbox environments created by other members while keeping update and delete actions restricted to the creator.

## 0.179.0-rc.2

### Patch Changes

- f0aa52d: Adopt the loaded session agent spec when resuming chat history so New Chat draft edits no longer PATCH over the saved sandbox environment; lock composer environment selection after a session exists; read/write sandbox `environmentName` so resumed chats show the correct environment; and keep showing a deleted environment from the agent spec.
- bbe23c8: Surface cancelled turn reasons and failed sub-agents on the Agent Sessions timeline and metrics; project unfinished nested sub-agents as cancelled when the parent turn is already terminal, remap abort-shaped child thread.done errors (e.g. LLM stream aborted) to cancelled on cancelled turns, and close unfinished sub-agent chart bars at turn.done when thread.done is missing.
- Updated dependencies [f0aa52d]
- Updated dependencies [bbe23c8]
  - @truefoundry/trueforge-assistant-ui-runtime@0.179.0-rc.2

## 0.179.0-rc.1

### Patch Changes

- 1513e91: Show cancelled turn reasons in chat and session detail via an orange cancelled banner, projecting the wire reason on message metadata from turn.done (including live commits).
- bf619ad: Show Web search as a Built-in connector toggle in New Chat, persist an explicit chat draft choice across New Chat / reload, and restore capability-forced off only when the user never chose off.
- 18d4051: Keep draft spec sync on its existing debounce by flushing the agent config drawer only when it unmounts.
- 95f5c5c: Remove the sandbox-environments frontend feature flag and always enable environments UI.
- 6c07afa: Toast API errors when creating or updating a sandbox environment so failures are visible outside the drawer form.
- 84f71bf: Confirm before opening external markdown links or loading external markdown images, with per-host "Don't ask again" in localStorage.
- f5672f1: Show MCP auth resume turn boundaries and unanswered ask_user prompts in Sessions view.
- 1674b71: Allow opening model settings dropdown by clicking the model parameters summary in Agent Config.
- 694a572: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- e25945d: Add configurable sandbox resource caps and limit environment variable and secret names in the UI.
- 6b42368: Point the Environments secrets "Learn more" link at the Sandbox docs section on how environment changes reach a running session.
- 09f07f0: Show the sandbox disabled-with-skills tooltip only on the switch, not the whole row.
- 7a81826: Explain higher session-level turn counts when the tip lineage is shorter than session total
- Updated dependencies [1513e91]
- Updated dependencies [f5672f1]
- Updated dependencies [694a572]
  - @truefoundry/trueforge-assistant-ui-runtime@0.179.0-rc.1
  - @truefoundry/trueforge-sdk@0.179.0-rc.1

## 0.178.0

### Patch Changes

- 8578796: Remove the sandbox-environments frontend feature flag and always enable environments UI.
- 53de2fb: Encode sandbox artifact paths when building file-download links, so names containing spaces, `#`, `?`, `&`, `%` or non-ASCII characters resolve to the intended file instead of a truncated or misparsed URL.
- f55571c: Toast API errors when creating or updating a sandbox environment so failures are visible outside the drawer form.
- ef9b204: Polish Environments UI: hyphen for default Updated, Building status label, form-only create drawer, secrets docs link and allowed-hosts copy, hide Manage Environments when sandbox is off.
- 5300f50: Add a frontend feature flag for sandbox-environment management.
- 8c24138: Raise the default agent `config.iteration_limit` from 100 to 512.
- e452b06: Preserve token and cost metrics on failed and cancelled turns in the UI adapter and types so turn headers and session totals include billable usage from non-done terminal turns.
- d40c380: Remove YAML create/edit from the environment form drawer so environments are configured only through the UI form.
- 9bb142d: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- a82cd2b: Clarify the agent runtime Environment field description.
- 8578796: Add configurable sandbox resource caps and limit environment variable and secret names in the UI.
- 8578796: Point the Environments secrets "Learn more" link at the Sandbox docs section on how environment changes reach a running session.
- c2ccca5: Show clearer empty-state errors when schedules, agents, or environments fail to load, and map browser network noise to the fallback in getErrorMessage.
- 6d91541: Display session metadata at the top of the session detail header
- 8d39138: Add a host-pluggable analytics contract (`analytics.track` / `AnalyticsProvider`) with a shared event catalog and first-wave click instrumentation. Hosts own the vendor sink; the SDK never ships PostHog.
- fa99771: Show file-type icons, filenames, and sizes for composer and sent message attachments.
- Updated dependencies [8c24138]
- Updated dependencies [e452b06]
- Updated dependencies [68ea7ae]
- Updated dependencies [9bb142d]
- Updated dependencies [6d91541]
- Updated dependencies [d01ddc0]
  - @truefoundry/trueforge-sdk@0.178.0
  - @truefoundry/trueforge-assistant-ui-runtime@0.178.0

## 0.178.0-rc.3

### Patch Changes

- f55571c: Toast API errors when creating or updating a sandbox environment so failures are visible outside the drawer form.
- 9bb142d: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- Updated dependencies [9bb142d]
  - @truefoundry/trueforge-assistant-ui-runtime@0.178.0-rc.2
  - @truefoundry/trueforge-sdk@0.178.0-rc.2

## 0.178.0-rc.2

### Patch Changes

- 8578796: Remove the sandbox-environments frontend feature flag and always enable environments UI.
- 8578796: Add configurable sandbox resource caps and limit environment variable and secret names in the UI.
- 8578796: Point the Environments secrets "Learn more" link at the Sandbox docs section on how environment changes reach a running session.

## 0.178.0-rc.1

### Patch Changes

- 53de2fb: Encode sandbox artifact paths when building file-download links, so names containing spaces, `#`, `?`, `&`, `%` or non-ASCII characters resolve to the intended file instead of a truncated or misparsed URL.
- ef9b204: Polish Environments UI: hyphen for default Updated, Building status label, form-only create drawer, secrets docs link and allowed-hosts copy, hide Manage Environments when sandbox is off.
- 5300f50: Add a frontend feature flag for sandbox-environment management.
- 8c24138: Raise the default agent `config.iteration_limit` from 100 to 512.
- e452b06: Preserve token and cost metrics on failed and cancelled turns in the UI adapter and types so turn headers and session totals include billable usage from non-done terminal turns.
- d40c380: Remove YAML create/edit from the environment form drawer so environments are configured only through the UI form.
- a82cd2b: Clarify the agent runtime Environment field description.
- c2ccca5: Show clearer empty-state errors when schedules, agents, or environments fail to load, and map browser network noise to the fallback in getErrorMessage.
- 6d91541: Display session metadata at the top of the session detail header
- 8d39138: Add a host-pluggable analytics contract (`analytics.track` / `AnalyticsProvider`) with a shared event catalog and first-wave click instrumentation. Hosts own the vendor sink; the SDK never ships PostHog.
- fa99771: Show file-type icons, filenames, and sizes for composer and sent message attachments.
- Updated dependencies [8c24138]
- Updated dependencies [e452b06]
- Updated dependencies [68ea7ae]
- Updated dependencies [6d91541]
- Updated dependencies [d01ddc0]
  - @truefoundry/trueforge-sdk@0.178.0-rc.1
  - @truefoundry/trueforge-assistant-ui-runtime@0.178.0-rc.1

## 0.177.0

### Patch Changes

- 3f55e56: Count all event turn.created rows (including MCP-auth resume turns) for the agent session detail strip Turns, Tokens, and Tool calls; keep transcript sections on renderable turns only. Stop overriding strip turn count from getSession metrics. Count pending human-wait tool calls (tool.response_required, e.g. ask-user) in strip Tool calls so they match Agent steps. Strip Tool calls counts only the main agent thread (sub-agent tool calls stay on the Sub-agents tile). Timeline/transcript turn bands fold non-renderable resume turns into the prior user turn (no phantom T2 / user markers). Compress idle between event-turns before folding display bands; aggregate cost/context/tooltip metrics per display band so MCP-auth resumes do not duplicate T1 chart keys or undercount tokens.
- d4bf49c: Polish MCP auth and Ask User pause chrome: lettered A/B/C options with Continue, outlined Connect, and screenshot-matching stack above the composer.
- 5b7abb6: Bump `monaco-editor` to `^0.57.0` to address known vulnerabilities, and point the frontend Monaco worker plugin at the 0.56+ export paths so production builds resolve workers correctly.
- 29e7aab: Add `DELETE` for settings catalog entries (model providers, MCP servers, skills), rejected with 409 naming the agents that still reference the entry; a model-provider update that drops a model in use is rejected the same way. Deleting an MCP server also clears its stored OAuth grants. Settings now confirms removals (including connectors) and keeps a refused removal's reason in the dialog; removing a provider's last model removes the provider. The connector list offers Connect on added-but-unauthenticated OAuth servers.
- 5b7abb6: Preview sandbox files the assistant generates in the chat, in a side panel, and full page, instead of requiring a download to see them.
- d4bf49c: Keep the composer interactive during running and paused turns: Cancel only when empty, Send supersedes the prior client stream without cancelSession (preserving superseded in-flight turns in the transcript), and stacked pause chrome is abandoned after a later user message. Hosts that override ComposerSendButton and still branch only on isRunning should update to use hasContent.
- 01b27f0: Show cost-per-turn breakdown rows in the session metrics strip tooltip, and make tooltips interactive by default so rich popups stay open while hovering their content. Keep the timeline chart tooltip non-interactive so cursor-anchored hover is not stolen from the canvas.
- 5b7abb6: Avoid redundant list-permissions API calls by sharing tenant permission state through CanCreateAgentProvider.
- 029b6a9: Stop gating the Environments page on `listSandboxProviders` so create/update works when the sandbox provider is supplied externally or that catalog API returns 403.
- 2b76ce3: Add Environments page for sandbox environment CRUD (`/environments`), with UI Form and YAML editors, sidebar Envs nav, and a SandboxEnvironmentServer port.
- 968b883: Add a frontend feature flag for sandbox-environment management.
- 7cc39c2: Support deep-linking the agents library with `?agent_name=` to seed and sync the search box.
- 7555c40: Make the sidebar layout mobile-friendly with a Claude-style nav drawer, show a desktop-only notice for Build Agent, Sessions, Schedules, and Environments on small screens, keep user message actions visible on touch (hover-only from `md` up), and show the Agents listing as cards on small screens.
- b9429a0: Preserve token and cost metrics on failed and cancelled turns in the UI adapter and types so turn headers and session totals include billable usage from non-done terminal turns.
- 2b76ce3: Refresh agent environment pickers after Manage Environments create/activate/delete so the ready list does not stay stale while the draft UI stays mounted.
- 5b7abb6: Use session detail API metrics for the agent session strip Turns/Duration/Cost instead of list-row hints or turn-by-turn aggregation. Include optional totalCostInUsd on TurnDoneMetrics so turn.done cost matches the wire contract.
- 5b7abb6: Add a reload button before the agent filter on the Sessions page to fetch latest data without requiring a browser refresh.
- 2b76ce3: Update SandboxEnvironmentStatus from 'active' to 'ready' to align with backend environment version readiness, remove static default environment injection from draft selectors, fix sandbox provider readiness check latching false on EnvironmentsPage, and drain all sandbox environment pages with limit up to 1000 in agent draft pickers.
- Updated dependencies [5b7abb6]
- Updated dependencies [d4bf49c]
- Updated dependencies [d4bf49c]
- Updated dependencies [2b76ce3]
- Updated dependencies [5b7abb6]
- Updated dependencies [b9429a0]
- Updated dependencies [5b7abb6]
- Updated dependencies [fc99f4e]
- Updated dependencies [6813758]
- Updated dependencies [5b7abb6]
- Updated dependencies [5b7abb6]
- Updated dependencies [8057109]
- Updated dependencies [2b76ce3]
  - @truefoundry/trueforge-sdk@0.177.0
  - @truefoundry/trueforge-assistant-ui-runtime@0.177.0

## 0.177.0-rc.5

### Patch Changes

- Updated dependencies [8057109]
  - @truefoundry/trueforge-assistant-ui-runtime@0.177.0-rc.4

## 0.177.0-rc.4

### Patch Changes

- Updated dependencies [fc99f4e]
  - @truefoundry/trueforge-assistant-ui-runtime@0.177.0-rc.3

## 0.177.0-rc.3

### Patch Changes

- b9429a0: Preserve token and cost metrics on failed and cancelled turns in the UI adapter and types so turn headers and session totals include billable usage from non-done terminal turns.
- Updated dependencies [b9429a0]
  - @truefoundry/trueforge-assistant-ui-runtime@0.177.0-rc.2

## 0.177.0-rc.2

### Patch Changes

- 968b883: Add a frontend feature flag for sandbox-environment management.

## 0.177.0-rc.1

### Patch Changes

- 3f55e56: Count all event turn.created rows (including MCP-auth resume turns) for the agent session detail strip Turns, Tokens, and Tool calls; keep transcript sections on renderable turns only. Stop overriding strip turn count from getSession metrics. Count pending human-wait tool calls (tool.response_required, e.g. ask-user) in strip Tool calls so they match Agent steps. Strip Tool calls counts only the main agent thread (sub-agent tool calls stay on the Sub-agents tile). Timeline/transcript turn bands fold non-renderable resume turns into the prior user turn (no phantom T2 / user markers). Compress idle between event-turns before folding display bands; aggregate cost/context/tooltip metrics per display band so MCP-auth resumes do not duplicate T1 chart keys or undercount tokens.
- d4bf49c: Polish MCP auth and Ask User pause chrome: lettered A/B/C options with Continue, outlined Connect, and screenshot-matching stack above the composer.
- 5b7abb6: Bump `monaco-editor` to `^0.57.0` to address known vulnerabilities, and point the frontend Monaco worker plugin at the 0.56+ export paths so production builds resolve workers correctly.
- 29e7aab: Add `DELETE` for settings catalog entries (model providers, MCP servers, skills), rejected with 409 naming the agents that still reference the entry; a model-provider update that drops a model in use is rejected the same way. Deleting an MCP server also clears its stored OAuth grants. Settings now confirms removals (including connectors) and keeps a refused removal's reason in the dialog; removing a provider's last model removes the provider. The connector list offers Connect on added-but-unauthenticated OAuth servers.
- 5b7abb6: Preview sandbox files the assistant generates in the chat, in a side panel, and full page, instead of requiring a download to see them.
- d4bf49c: Keep the composer interactive during running and paused turns: Cancel only when empty, Send supersedes the prior client stream without cancelSession (preserving superseded in-flight turns in the transcript), and stacked pause chrome is abandoned after a later user message. Hosts that override ComposerSendButton and still branch only on isRunning should update to use hasContent.
- 01b27f0: Show cost-per-turn breakdown rows in the session metrics strip tooltip, and make tooltips interactive by default so rich popups stay open while hovering their content. Keep the timeline chart tooltip non-interactive so cursor-anchored hover is not stolen from the canvas.
- 5b7abb6: Avoid redundant list-permissions API calls by sharing tenant permission state through CanCreateAgentProvider.
- 029b6a9: Stop gating the Environments page on `listSandboxProviders` so create/update works when the sandbox provider is supplied externally or that catalog API returns 403.
- 2b76ce3: Add Environments page for sandbox environment CRUD (`/environments`), with UI Form and YAML editors, sidebar Envs nav, and a SandboxEnvironmentServer port.
- 7cc39c2: Support deep-linking the agents library with `?agent_name=` to seed and sync the search box.
- 7555c40: Make the sidebar layout mobile-friendly with a Claude-style nav drawer, show a desktop-only notice for Build Agent, Sessions, Schedules, and Environments on small screens, keep user message actions visible on touch (hover-only from `md` up), and show the Agents listing as cards on small screens.
- 2b76ce3: Refresh agent environment pickers after Manage Environments create/activate/delete so the ready list does not stay stale while the draft UI stays mounted.
- 5b7abb6: Use session detail API metrics for the agent session strip Turns/Duration/Cost instead of list-row hints or turn-by-turn aggregation. Include optional totalCostInUsd on TurnDoneMetrics so turn.done cost matches the wire contract.
- 5b7abb6: Add a reload button before the agent filter on the Sessions page to fetch latest data without requiring a browser refresh.
- 2b76ce3: Update SandboxEnvironmentStatus from 'active' to 'ready' to align with backend environment version readiness, remove static default environment injection from draft selectors, fix sandbox provider readiness check latching false on EnvironmentsPage, and drain all sandbox environment pages with limit up to 1000 in agent draft pickers.
- Updated dependencies [5b7abb6]
- Updated dependencies [d4bf49c]
- Updated dependencies [d4bf49c]
- Updated dependencies [2b76ce3]
- Updated dependencies [5b7abb6]
- Updated dependencies [5b7abb6]
- Updated dependencies [6813758]
- Updated dependencies [5b7abb6]
- Updated dependencies [5b7abb6]
- Updated dependencies [2b76ce3]
  - @truefoundry/trueforge-sdk@0.177.0-rc.1
  - @truefoundry/trueforge-assistant-ui-runtime@0.177.0-rc.1

## 0.4.0

### Minor Changes

- c6b78d9: Make sandbox provider port types identity-only; move Daytona lifecycle fields (`execTimeoutMs`, auto-stop/archive/delete intervals) onto host `DaytonaSandboxConfig`.
- f4ee3dc: Share sessions with tenant members (popover, `shared` PATCH, share routes), toast and redirect on forbidden/missing deep links, and stop the New Chat → named-history max-update-depth loop.
- a855122: Rename the published runtime package to `@truefoundry/trueforge-assistant-ui-runtime`, move it into the TrueForge workspace, rename its public runtime APIs to TrueForge, and remove the legacy TrueFoundry server adapter and server configuration.
- 829ac6e: Add OSS web-search provider settings and catalog (Parallel): singleton settings/catalog APIs, optional API key, and UI adapter without mode config so built-in web search works outside TrueFoundry mode.
- 829ac6e: Add web-search provider settings catalog port and Settings UI so admins can configure Parallel web search (API key + mode) in standalone/OIDC deployments.

### Patch Changes

- c783700: Show schedule tasks, agent context, and failed run reasons in the schedules table.
- dd421b7: Add an action to restore the recent 30-day session list from a timestamp-pinned session.
- 73e146e: Make the compaction threshold an Auto/Custom selector: Auto omits `trigger` (runtime derives ~80% of the model context window); Custom reveals a number input defaulting to 50000.
- 33cbe52: Default MCP tool approval to `@write` and `@destructive` again. Unlabeled tools still run without a pause unless named or covered by `@all`.
- ff0cee5: Improve session timeline tooltips with sandbox tool details and grouped sub-agent tool calls.
- 72a1168: Use the shared searchable agent picker in the sessions filter.
- ad66480: Hide tool approval Allow/Deny actions and the "Awaiting Response" spinner for paused approvals on session detail (read-only replay).
- fdd8520: Drive Agents and Schedules table pagination from API next/previous page tokens instead of row-count heuristics.
- 20f4179: Refresh trueforge light theme tokens toward indigo-tinted surfaces and cooler gray text.
- 0da3794: Stop the MCP OAuth opener from closing the popup as soon as the callback broadcasts, so the success/failure screen can show before the popup closes itself.
- Updated dependencies [829ac6e]
- Updated dependencies [829ac6e]
- Updated dependencies [829ac6e]
- Updated dependencies [c783700]
- Updated dependencies [c6b78d9]
- Updated dependencies [33cbe52]
- Updated dependencies [f4ee3dc]
- Updated dependencies [fdd8520]
- Updated dependencies [829ac6e]
- Updated dependencies [a855122]
- Updated dependencies [829ac6e]
- Updated dependencies [829ac6e]
  - @truefoundry/trueforge-sdk@0.2.1
  - @truefoundry/trueforge-assistant-ui-runtime@0.2.0

## 0.4.0-rc.0

### Minor Changes

- a855122: Rename the published runtime package to `@truefoundry/trueforge-assistant-ui-runtime`, move it into the TrueForge workspace, rename its public runtime APIs to TrueForge, and remove the legacy TrueFoundry server adapter and server configuration.
- 829ac6e: Add OSS web-search provider settings and catalog (Parallel): singleton settings/catalog APIs, optional API key, and UI adapter without mode config so built-in web search works outside TrueFoundry mode.
- 829ac6e: Add web-search provider settings catalog port and Settings UI so admins can configure Parallel web search (API key + mode) in standalone/OIDC deployments.

### Patch Changes

- 0da3794: Stop the MCP OAuth opener from closing the popup as soon as the callback broadcasts, so the success/failure screen can show before the popup closes itself.
- Updated dependencies [829ac6e]
- Updated dependencies [a855122]
- Updated dependencies [829ac6e]
- Updated dependencies [829ac6e]
  - @truefoundry/trueforge-sdk@0.2.1-rc.0
  - @truefoundry/trueforge-assistant-ui-runtime@0.2.0-rc.0

## 0.3.1

### Patch Changes

- 56b3a59: Keep newly saved builders editable until the user leaves the build-agent page, then start fresh when they return.
- a122ba1: Show successful MCP authentication in chat, automatically continue after every required server connects, and indicate while the turn is starting. Confirm OAuth against the chat MCP connector read (`getMcpConnector`) so non-admins are not blocked by settings-only catalog GETs, and ignore authorize callbacks after the prompt unmounts.
- acad1a1: Add chat-history rename for servers that implement `renameSession`, including TrueForge harness title updates.
- a08c75a: Show absolute session activity timestamps on hover, label deferred MCP tools in the session timeline, and fix Safari collapsing contentSized modal bodies (flex-auto).

## 0.3.0

### Minor Changes

- 51127c4: Gate `config.webSearch` on host capabilities: New Chat auto-enables with no toggle; New Agent / edit show a Runtime Config switch (default on when absent).
- d269b01: Add a live advanced agent configuration drawer with shared model, runtime, MCP tool, skill, and Save Agent editors.
- e74e953: Keep agent configuration visible on the left in full-width builder layouts, add a responsive instructions and initial-messages drawer with explicit save, make mobile config overlays closable, save the current instruction draft, align builder chrome, and preserve open widgets across chat runtime changes.
- a189482: Add routed agent detail pages with lazy Overview, Sessions, and Use In Code tabs backed by the optional AgentSessionsServer port and built-in TrueForge adapter.
- 8491843: Add a slot-driven agent Metrics tab with aggregate cards, time-range filtering, and Harness-backed line charts.
- e3973a5: Open agent model settings inline and support typed custom model parameters.
- a189482: Add the agent library Sessions tab and an all-user Sessions sidebar page (including drafts) with agent and time filters, shareable query params, and the same two-pane timeline. Library agent details keep the active tab in `?tab=` so opening an agent lands on Overview.
- 555bef0: Add a composer approval-nav banner (overridable `ApprovalNavBanner` slot) that counts pending tool approvals, pauses the composer, and jumps/expands/flashes the focused approval — including nested subagent tools.
- 3539da2: Add `brand.mode` (`icon-title` | `icon-only` | `logo`) so hosts pick chrome look first; `name` always labels the mark, and `resolveBrandChrome` maps mode to layout chrome.
- 16feb29: Add `customActionRenderers` so hosts can pause the composer on client-side tools with their own UI and resume via `onSubmit(content)`.
- 74eae6c: Remove pagination from list MCP servers across the API, SDK, and UI; return and search the complete configured MCP catalog client-side.
- bc11131: MCP selectors (composer + agent config) infinite-scroll through `listMcp` pages via DraftCatalogProvider.
- 0297727: Add context-management compaction triggers with model-aware defaults and migrate persisted legacy token thresholds.
- 860e322: Split New Chat vs New Agent: simple chat keeps the Connectors/Skills picker; New Agent keeps Agent Config + Save Agent. Session metadata `is_create_agent` drives resume from the sessions browser.
- 12b02ff: Open Runtime Config in a right-side drawer and label scheduled sessions consistently.
- 0cc59f8: Wire schedule test runs and show last five run status chips on the schedules table. Bump `@truefoundry/assistant-ui-runtime` to `0.1.25`.
- 0cc59f8: Add global Schedules page at `/schedules` with listing, popover-based filters, and create/edit drawer wired to the schedule API. New schedules save as paused, open a Test Schedule review with MCP connect status, and support Activate Anyway. List schedules uses server token pagination and multi-agent filters. Agents shows a Schedules count column (warning when any are paused) loaded via a batched list for on-screen agents. Add Table primitives with client-side and token pagination plus portal DropdownMenu so row actions are not clipped by overflow. Export a reusable popover select with single- and multi-select modes.
- 788636d: Sidebar layout is a permanent icon+label nav rail (no expand/collapse). Recent chats are hidden from the sidebar and mobile drawer; the drawer shows nav actions only.
- 04d2ee6: Add a `sidebarText` semantic token for sidebar nav labels, refresh trueforge sidebar colors, set trueforge base `radius` to `0.375rem` (6px), and set sidebar / thread-list control corners to `0.75rem` (12px).

  Expose design-system `Button` (`Button.Primary` / `.Secondary` / `.Ghost` / `.Destructive`). `ButtonVariant` is now `primary | secondary | ghost | destructive` (`default` renamed to `primary`; `outline` removed — use `secondary`). Button sizes are `large` (default) and `small` (`icon` for icon-only).

- 7e25f68: Open Save Agent in a right-side drawer with only the agent name while preserving configuration from Agent Config.
- 8f1a2dc: [truefoundry] Add a TrueFoundry-managed model registry. When `TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL` is set, models are listed from the TrueFoundry ServiceFoundry server and turns are routed through the tenant's default AI Gateway with the caller's token. Mutually exclusive with OIDC. Supports internal mutual TLS to the ServiceFoundry server via `TRUEFOUNDRY_MTLS_ENABLED`/`TRUEFOUNDRY_MTLS_CERTS_DIR`.
- f8b5eeb: Add optional resource permissions and gate agent, schedule, and session mutations.

### Patch Changes

- 51127c4: Open Save Agent drawer on Clone with `{name}-clone` prefilled; stay on Agents list after save.
- d29717b: Clarify MCP API key entry: Bearer placeholders, auto-prefix Authorization values, and a header-name hint on the form.
- a273ed8: Preload Monaco when the UI shell mounts so tool request/response editors open faster.
- 347a7e7: Refresh composer and composer-trigger styling: 0.75rem composer corners with a light-theme primary-token gradient hairline (faded top → solid bottom) and a neutral hairline in dark, an icon-only tools trigger in place of the "Tools" caption and count badge, the shared `agent-2` glyph on the agents-library trigger, and squared-off chrome-action geometry on the save-agent trigger. Also fixes `agent-2.svg` to use `currentColor` so it is legible in dark mode.
- 2a0ae4c: Show connector catalog logos in the composer Tools picker, matching the Connectors settings page.
- 2a0ae4c: Align AttachmentCard with assistant-ui's default square thumbnail, filename tooltip, and overlay remove control.
- 762ecc0: [truefoundry] TrueFoundry skills catalog: proxy GET /skills and /skills/versions from ServiceFoundry; settings skill writes return 424. SkillManifest is a type-discriminated oneOf of GitSkill | TrueFoundryRegistrySkill (`type: truefoundry`; name is FQN, display_name is short). AvailableSkill exposes optional metadata (display_name, repository_name, version). AgentSpec skill refs allow opaque FQN names, optional preload (registry), and max 50. UI draft skill mounts map catalog `id` to AgentSpec `name`.
- a189482: Load agent Use In Code snippets through `client.internal.agents.getCodeSnippets` instead of a raw `client.fetch`.
- 26a9b80: Add an agent-scoped Schedules tab and route library schedule actions into it.
- 1b8a3f7: Add documentation links to the code snippets view and shell actions.
- 584e815: Gate Save Agent (create) on tenant CREATE from list-permissions, keep Update Agent on agent MANAGE, unwrap `{ type, permissions }`, and bump `@truefoundry/assistant-ui-runtime` to `0.1.39`.
- d2fdfc9: Add agent-filtered chat history labels, preserve Try Agent and explicit history-filter intent in URL query state while resolving backend IDs, reset active chats when users change filters, keep Try Agent highlighted as chat, and route fresh agent builders at `/build-agent` before their session URL is assigned.
- 8296c52: Make Runtime Config, MCP Servers, and Skills blocks clickable with a hover action icon, explain disabled sandbox and large-tool-response toggles in tooltips, and replace boxed capability cards with divider-separated columns.
- 8c31eae: Round-trip agent description through save/load and show it in the library and agent details.
- 0e01eba: Polish metric charts with sharp dot-free lines, distinct series colors, and a quieter Metrics tab background.
- c4ee138: Agent list and details overflow menu: Edit, Clone (`{name}-copy` via saveAgent), Manage Schedules, and Delete (wired through harness `deleteAgent`).
- 629b6e9: Paginate the Agent Sessions list on scroll instead of a "Load more" button, showing a skeleton row while the next page loads.
- c4ee138: AgentSessions list pane uses a quieter surface, and the resize grip stays gray until hover, press, or focus.
- 629b6e9: Fix Agents library table scrolling when rows exceed the viewport
- 26a9b80: Allow sending user messages that contain attachments without text.
- d7136a1: Avatar fallbacks use a light primary-button gradient in light mode, a solid primary gradient in dark mode, and show a single initial character.
- 4e72afc: Announce boot loading with a light-themed orb for contrast outside ThemeProvider.
- 26a9b80: Add an empty state and Build Agent action to the schedule agent picker.
- 4c522e2: Bump `@truefoundry/assistant-ui-runtime` to `0.1.30`.
- 4c522e2: Bump `@truefoundry/assistant-ui-runtime` to `0.1.31`.
- fd1bf7f: Bump `@truefoundry/assistant-ui-runtime` to `0.1.38` for assistant completion timestamps and keep-alive turn streams on session switch.
- 4be60e7: Bump `@truefoundry/assistant-ui-runtime` to `0.1.41` for turn-scoped sandbox artifact downloads and to stop stale session history from merging after a session switch.
- d719155: Keep composer catalogs cached when starting a new chat.
- b11cfc3: Wire remote chat session deletion and improve the history delete action styling.
- fe6a14b: Improve session timelines with sub-agent wait states, grouped point-event markers, clean linear ticks, and readable summary durations.
- c4ee138: Agent Code (`SyntaxHighlighter` / `AgentCodeBlock`) copy control uses the bordered secondary button, and a trailing source newline no longer paints an empty last line while Copy still keeps the exact source.
- c0359ca: Strip a trailing slash from the `base_url` passed to agent code-snippets.
- 57f1fc2: Improve compact agent building with model configuration bottom sheets, provider-first model selection, and a contextual composer actions menu.
- e3973a5: Show the selected connector and skill count beside the composer tools icon.
- 26a9b80: Hide model selection in the Build Agent composer and correct concurrent sub-agent timeline bars.
- 629b6e9: Show Created by (avatar + name) on Agents and Schedules tables when creator info is present.
- 26a9b80: Require direct switch clicks in the Runtime Config sidebar.
- 531f0ce: Keep close-on-click dropdown menus and bottom sheets open when a click or drag lands on their own scrollbar, so scrolling a long menu no longer dismisses it before a choice is made.
- 1ec19f0: Replace API key replacement with connector configuration editing from the connector list and details view.
- c4ee138: Agents, Sessions, and Schedules empty states use a shared centered empty-box screen with title and supporting copy.
- b482cdd: Show the four primary agent metrics in a compact summary-card layout.
- b32d2be: Filter chat history to sessions created by the current user, and bump `@truefoundry/assistant-ui-runtime` to `0.1.34`.
- a9430bd: Accept optional `base_url` on agent code-snippets (FE public host); fall back to request origin + `PUBLIC_BASE_URL` path.
- 3ca4e2e: fixed the button component icon and padding, delete conflicting local prettier.json in trueforge-ui package
- a655537: Update published dependency ranges (AI SDK, Hono, MCP SDK, Redis, assistant-ui, and related packages).
- 54e4ec4: Keep Settings hidden until the server explicitly enables it.
- 0cc59f8: Use Google Sans as the default `trueforge` theme font and load it from Google Fonts when styles are injected.
- 64ca089: Hide Clear chat while the thread is fresh (New Chat, New Agent, and Try Agent) since there is nothing to clear.
- 4c522e2: Hide session cost metrics when cost data is unavailable.
- 4e7b67a: Check live per-user MCP authentication before loading tools in the agent builder.
- aa4be44: Open markdown links in assistant messages in a new tab
- 551b6a8: Default MCP tool approval to `@destructive` only. Selecting Other/read-only tools clears approval; selecting destructive tools keeps it on. Migrate mounts still carrying the old `@write`+`@destructive` default.
- 64ca089: Add a book-icon preload toggle and dashed add button to Agent Config MCP server pills.
- d269b01: Improve MCP and skill selectors with consistent search sizing, explicit MCP selection controls, grouped tool summaries, and removable MCP chips.
- 64ca089: Revamp the MCP tools selector modal with focus rows, connect empty state, and grouped selected-tools summary.
- 551b6a8: Let Build Agent pick which MCP tools require human approval, saved as `require_approval_for_tools` on the agent spec, and make unchecked tool checkboxes legible in both tool selectors. The agent Overview tab now expands each attached MCP server into its tools, with read/write/destructive labels and approval state.
- d2fdfc9: Section MCP tools in the Build Agent selector by read-only, others, and destructive annotations, with a read-only enable-all toggle.
- d7136a1: Assistant message loading indicator uses ThinkingOrb with left-to-right shimmering Working... text.
- ea86853: Move the agent metrics time range filter into the active Metrics tab row.
- bc11131: New Chat enables sandbox on the live draft agent config when capabilities report sandbox as available.
- d5b479d: Clamp optional sessions/schedules chrome and unregister `/sessions`, `/schedules`, and `/library/:agentId` when those server ports are omitted, matching the Settings Lego gate.
- b316430: Slide SideDrawer/BottomSheet and add a light fade+scale enter on dropdowns and popup cards.
- dc2151f: Paginate `GET /api/v1/agents` with `limit` / `page_token` and a `pagination` envelope; optional `agent_name` filters by case-insensitive substring. Agents library uses rows-per-page and prev/next against the token-paginated API. Schedule create and the schedules listing agent filter use a searchable agent combobox backed by the same filtered list API.
- 26a9b80: Show agent names without an icon in the Agents table.
- d7015fd: show mcp server tool name on tool approval
- d7136a1: Flip PopoverSelect menus when the preferred side lacks viewport room (e.g. table rows-per-page).
- 629b6e9: Portal PopoverSelect menus so table page-size and other selects are not clipped by overflow parents.
- 98ab384: Preserve the active agent draft when returning to Build Agent from another page.
- 04460fb: Prevent the schedule search field from shrinking and clipping its placeholder.
- ef278dd: Stop highlighting New Chat while trying a named agent, and clear the Try Agent URL and history filter when starting a new chat.
- 079f832: Show an optional tooltip when sandbox artifact downloads are read-only.
- 4cea38c: Show draft and named sessions in the history panel, exclude agent-builder sessions, cache session pages, and switch history sessions in place without remounting the chat runtime.
- fa0730b: Reduce the agent code snippet font size to match its surrounding controls.
- 2284d3b: Polish the MCP tool selector controls, loading state, and API error messages.
- c4ee138: Resume Chat / Resume Agent building opens in a new tab when routed (`/sessions/:id` + square-arrow-out-up-right); without a router it keeps the in-shell resume fallback.
- 788636d: Open the create schedule drawer when Agents "+ Schedule" navigates with `isNew=true`, then clear the flag from the URL.
- e3973a5: Group schedule recurrence controls and display the cadence in an attached summary footer.
- d7136a1: Stop draining the full agents catalog on Schedules mount; load agents only when the filter opens (infinite scroll).
- f2ca338: Show active/paused schedule counts in the Agents library, pin selected MCPs when reopening the tools modal, and align paused schedule badge colors.
- ffbb239: Add a hover ellipsis delete menu with confirmation dialog on Sessions list rows.
- 333230d: Improve Agent Sessions with a resizable divider, accurate turn grouping, optional cost display, and reliable timeline tooltips with sub-agent details. Simplify schedule recurrence and default new schedules to the local timezone.
- d7136a1: Settings sidebar uses a subtle primary tint for the selected section instead of a solid fill.
- c4ee138: Unregister the `/settings` route when Settings chrome is unavailable (no catalog or `capabilities.settings.enabled` is false), matching the sidebar Settings button gate.
- ceeb56f: Show turn and duration statistics alongside the featured agent metric cards.
- 531f0ce: Cap the skill version menu height and scroll it, so skills with many versions no longer run off screen. While it is open, scrolling is confined to the menu.
- 77c5c33: [truefoundry] Show TrueFoundry skill repositories and versions in skill pickers, load version choices lazily, preserve the chosen version FQN when attaching skills, keep picker ordering stable while open, and add registry-only preload controls to selected skill pills.
- c4ee138: Split New Chat and New Agent draft preference stores. New Chat remembers only model (+ reasoning), skills, and MCP; New Agent keeps the full seed including runtime config.
- 4c1260e: [truefoundry] Wire TrueFoundry MCP authorize, status, and delete through ServiceFoundry; stub list auth_status; gate oauth2 invoke mid-turn with authRequired; paginate MCP server lists. UI treats SFY consent `code`/`error` on the FE landing like local DCR success/failure.
- 4e72afc: Use an animated thinking orb for application boot and server initialization.
- c4ee138: Per-turn Tokens in Agent Sessions shows a keyboard-accessible Input / Output / Cached tooltip (Input is uncached).
- a655537: Add a `turn.update` event schema with paused/running status and `action_required_on_events`.
- bc11131: Share a single `PageHeader` across chat and list chrome so title size/height stay consistent, and drop decorative title icons.
- 1b5b674: Add a host-overridable user avatar slot with initials and display-name chrome across every built-in layout, wired to the current authenticated frontend user.
- 26a9b80: Show weekly schedule days before the time controls.
- 1b8a3f7: Match the Build Agent configuration panel width to the agent playground and identify sessions created by schedule runs.
- adaf532: Widen the sidebar rail and its nav buttons so labels like "Build Agent" have more breathing room.
- 5d72138: Keep `npx @truefoundry/trueforge` working on native Windows: import Kysely migrations with `pathToFileURL`, and keep sandbox guest paths POSIX. Source development stays Unix/WSL; CI also runs unit and SQLite store tests on Windows.
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [2dcb3a0]
- Updated dependencies [a000b47]
- Updated dependencies [74eae6c]
- Updated dependencies [9501536]
- Updated dependencies [0ec8dc6]
- Updated dependencies [dc2151f]
- Updated dependencies [134dcb9]
- Updated dependencies [52987a7]
- Updated dependencies [38ce068]
- Updated dependencies [b654052]
- Updated dependencies [11865b4]
- Updated dependencies [4c1260e]
- Updated dependencies [44f9cbe]
- Updated dependencies [f175245]
  - @truefoundry/trueforge-sdk@0.2.0

## 0.3.0-rc.11

### Patch Changes

- 4be60e7: Bump `@truefoundry/assistant-ui-runtime` to `0.1.41` for turn-scoped sandbox artifact downloads and to stop stale session history from merging after a session switch.
- 551b6a8: Default MCP tool approval to `@destructive` only. Selecting Other/read-only tools clears approval; selecting destructive tools keeps it on. Migrate mounts still carrying the old `@write`+`@destructive` default.
- 551b6a8: Let Build Agent pick which MCP tools require human approval, saved as `require_approval_for_tools` on the agent spec, and make unchecked tool checkboxes legible in both tool selectors. The agent Overview tab now expands each attached MCP server into its tools, with read/write/destructive labels and approval state.
- ffbb239: Add a hover ellipsis delete menu with confirmation dialog on Sessions list rows.
- a655537: Add a `turn.update` event schema with paused/running status and `action_required_on_events`.
- Updated dependencies [648273b]
- Updated dependencies [648273b]
  - @truefoundry/trueforge-sdk@0.2.0-rc.9

## 0.3.0-rc.10

### Patch Changes

- 584e815: Gate Save Agent (create) on tenant CREATE from list-permissions, keep Update Agent on agent MANAGE, unwrap `{ type, permissions }`, and bump `@truefoundry/assistant-ui-runtime` to `0.1.39`.

## 0.3.0-rc.9

### Patch Changes

- fd1bf7f: Bump `@truefoundry/assistant-ui-runtime` to `0.1.38` for assistant completion timestamps and keep-alive turn streams on session switch.
- 079f832: Show an optional tooltip when sandbox artifact downloads are read-only.
- Updated dependencies [648273b]
- Updated dependencies [134dcb9]
  - @truefoundry/trueforge-sdk@0.2.0-rc.8

## 0.3.0-rc.8

### Patch Changes

- Updated dependencies [648273b]
  - @truefoundry/trueforge-sdk@0.2.0-rc.7

## 0.3.0-rc.7

### Patch Changes

- 531f0ce: Keep close-on-click dropdown menus and bottom sheets open when a click or drag lands on their own scrollbar, so scrolling a long menu no longer dismisses it before a choice is made.
- 531f0ce: Cap the skill version menu height and scroll it, so skills with many versions no longer run off screen. While it is open, scrolling is confined to the menu.
- Updated dependencies [648273b]
  - @truefoundry/trueforge-sdk@0.2.0-rc.6

## 0.3.0-rc.6

### Patch Changes

- 8c31eae: Round-trip agent description through save/load and show it in the library and agent details.
- d7136a1: Avatar fallbacks use a light primary-button gradient in light mode, a solid primary gradient in dark mode, and show a single initial character.
- d7136a1: Assistant message loading indicator uses ThinkingOrb with left-to-right shimmering Working... text.
- b316430: Slide SideDrawer/BottomSheet and add a light fade+scale enter on dropdowns and popup cards.
- dc2151f: Paginate `GET /api/v1/agents` with `limit` / `page_token` and a `pagination` envelope; optional `agent_name` filters by case-insensitive substring. Agents library uses rows-per-page and prev/next against the token-paginated API. Schedule create and the schedules listing agent filter use a searchable agent combobox backed by the same filtered list API.
- d7136a1: Flip PopoverSelect menus when the preferred side lacks viewport room (e.g. table rows-per-page).
- 04460fb: Prevent the schedule search field from shrinking and clipping its placeholder.
- fa0730b: Reduce the agent code snippet font size to match its surrounding controls.
- d7136a1: Stop draining the full agents catalog on Schedules mount; load agents only when the filter opens (infinite scroll).
- d7136a1: Settings sidebar uses a subtle primary tint for the selected section instead of a solid fill.
- Updated dependencies [648273b]
- Updated dependencies [9501536]
- Updated dependencies [dc2151f]
  - @truefoundry/trueforge-sdk@0.2.0-rc.5

## 0.3.0-rc.5

### Patch Changes

- 4e72afc: Announce boot loading with a light-themed orb for contrast outside ThemeProvider.
- ea86853: Move the agent metrics time range filter into the active Metrics tab row.
- 98ab384: Preserve the active agent draft when returning to Build Agent from another page.
- 4e72afc: Use an animated thinking orb for application boot and server initialization.

## 0.3.0-rc.4

### Patch Changes

- 629b6e9: Paginate the Agent Sessions list on scroll instead of a "Load more" button, showing a skeleton row while the next page loads.
- 629b6e9: Fix Agents library table scrolling when rows exceed the viewport
- 629b6e9: Show Created by (avatar + name) on Agents and Schedules tables when creator info is present.
- 629b6e9: Portal PopoverSelect menus so table page-size and other selects are not clipped by overflow parents.
- ef278dd: Stop highlighting New Chat while trying a named agent, and clear the Try Agent URL and history filter when starting a new chat.
- ceeb56f: Show turn and duration statistics alongside the featured agent metric cards.
- Updated dependencies [648273b]
  - @truefoundry/trueforge-sdk@0.2.0-rc.4

## 0.3.0-rc.3

### Minor Changes

- 1d31116: Open agent model settings inline and support typed custom model parameters.
- 74eae6c: Remove pagination from list MCP servers across the API, SDK, and UI; return and search the complete configured MCP catalog client-side.
- 12b02ff: Open Runtime Config in a right-side drawer and label scheduled sessions consistently.
- 7e25f68: Open Save Agent in a right-side drawer with only the agent name while preserving configuration from Agent Config.
- f8b5eeb: Add optional resource permissions and gate agent, schedule, and session mutations.

### Patch Changes

- 762ecc0: [truefoundry] TrueFoundry skills catalog: proxy GET /skills and /skills/versions from ServiceFoundry; settings skill writes return 424. SkillManifest is a type-discriminated oneOf of GitSkill | TrueFoundryRegistrySkill (`type: truefoundry`; name is FQN, display_name is short). AvailableSkill exposes optional metadata (display_name, repository_name, version). AgentSpec skill refs allow opaque FQN names, optional preload (registry), and max 50. UI draft skill mounts map catalog `id` to AgentSpec `name`.
- 26a9b80: Add an agent-scoped Schedules tab and route library schedule actions into it.
- 1b8a3f7: Add documentation links to the code snippets view and shell actions.
- d2fdfc9: Add agent-filtered chat history labels, preserve Try Agent and explicit history-filter intent in URL query state while resolving backend IDs, reset active chats when users change filters, keep Try Agent highlighted as chat, and route fresh agent builders at `/build-agent` before their session URL is assigned.
- 26a9b80: Allow sending user messages that contain attachments without text.
- 26a9b80: Add an empty state and Build Agent action to the schedule agent picker.
- 4c522e2: Bump `@truefoundry/assistant-ui-runtime` to `0.1.30`.
- 4c522e2: Bump `@truefoundry/assistant-ui-runtime` to `0.1.31`.
- d719155: Keep composer catalogs cached when starting a new chat.
- c0359ca: Strip a trailing slash from the `base_url` passed to agent code-snippets.
- 57f1fc2: Improve compact agent building with model configuration bottom sheets, provider-first model selection, and a contextual composer actions menu.
- e3973a5: Show the selected connector and skill count beside the composer tools icon.
- 26a9b80: Hide model selection in the Build Agent composer and correct concurrent sub-agent timeline bars.
- 26a9b80: Require direct switch clicks in the Runtime Config sidebar.
- 1ec19f0: Replace API key replacement with connector configuration editing from the connector list and details view.
- b482cdd: Show the four primary agent metrics in a compact summary-card layout.
- b32d2be: Filter chat history to sessions created by the current user, and bump `@truefoundry/assistant-ui-runtime` to `0.1.34`.
- a9430bd: Accept optional `base_url` on agent code-snippets (FE public host); fall back to request origin + `PUBLIC_BASE_URL` path.
- 54e4ec4: Keep Settings hidden until the server explicitly enables it.
- 4c522e2: Hide session cost metrics when cost data is unavailable.
- 4e7b67a: Check live per-user MCP authentication before loading tools in the agent builder.
- d2fdfc9: Section MCP tools in the Build Agent selector by read-only, others, and destructive annotations, with a read-only enable-all toggle.
- 26a9b80: Show agent names without an icon in the Agents table.
- 4cea38c: Show draft and named sessions in the history panel, exclude agent-builder sessions, cache session pages, and switch history sessions in place without remounting the chat runtime.
- 2284d3b: Polish the MCP tool selector controls, loading state, and API error messages.
- e3973a5: Group schedule recurrence controls and display the cadence in an attached summary footer.
- f2ca338: Show active/paused schedule counts in the Agents library, pin selected MCPs when reopening the tools modal, and align paused schedule badge colors.
- 77c5c33: [truefoundry] Show TrueFoundry skill repositories and versions in skill pickers, load version choices lazily, preserve the chosen version FQN when attaching skills, keep picker ordering stable while open, and add registry-only preload controls to selected skill pills.
- 26a9b80: Show weekly schedule days before the time controls.
- 1b8a3f7: Match the Build Agent configuration panel width to the agent playground and identify sessions created by schedule runs.
- adaf532: Widen the sidebar rail and its nav buttons so labels like "Build Agent" have more breathing room.
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [74eae6c]
- Updated dependencies [44f9cbe]
  - @truefoundry/trueforge-sdk@0.2.0-rc.3

## 0.3.0-rc.2

### Minor Changes

- 04d2ee6: Add a `sidebarText` semantic token for sidebar nav labels, refresh trueforge sidebar colors, set trueforge base `radius` to `0.375rem` (6px), and set sidebar / thread-list control corners to `0.75rem` (12px).

  Expose design-system `Button` (`Button.Primary` / `.Secondary` / `.Ghost` / `.Destructive`). `ButtonVariant` is now `primary | secondary | ghost | destructive` (`default` renamed to `primary`; `outline` removed — use `secondary`). Button sizes are `large` (default) and `small` (`icon` for icon-only).

### Patch Changes

- 2a0ae4c: Show connector catalog logos in the composer Tools picker, matching the Connectors settings page.
- 2a0ae4c: Align AttachmentCard with assistant-ui's default square thumbnail, filename tooltip, and overlay remove control.
- fe6a14b: Improve session timelines with sub-agent wait states, grouped point-event markers, clean linear ticks, and readable summary durations.
- d5b479d: Clamp optional sessions/schedules chrome and unregister `/sessions`, `/schedules`, and `/library/:agentId` when those server ports are omitted, matching the Settings Lego gate.
- 5d72138: Keep `npx @truefoundry/trueforge` working on native Windows: import Kysely migrations with `pathToFileURL`, and keep sandbox guest paths POSIX. Source development stays Unix/WSL; CI also runs unit and SQLite store tests on Windows.
- Updated dependencies [a000b47]
- Updated dependencies [0ec8dc6]
- Updated dependencies [11865b4]
  - @truefoundry/trueforge-sdk@0.1.4-rc.2

## 0.3.0-rc.1

### Minor Changes

- d269b01: Add a live advanced agent configuration drawer with shared model, runtime, MCP tool, skill, and Save Agent editors.
- e74e953: Keep agent configuration visible on the left in full-width builder layouts, add a responsive instructions and initial-messages drawer with explicit save, make mobile config overlays closable, save the current instruction draft, align builder chrome, and preserve open widgets across chat runtime changes.
- a189482: Add routed agent detail pages with lazy Overview, Sessions, and Use In Code tabs backed by the optional AgentSessionsServer port and built-in TrueForge adapter.
- 8491843: Add a slot-driven agent Metrics tab with aggregate cards, time-range filtering, and Harness-backed line charts.
- a189482: Add the agent library Sessions tab and an all-user Sessions sidebar page (including drafts) with agent and time filters, shareable query params, and the same two-pane timeline. Library agent details keep the active tab in `?tab=` so opening an agent lands on Overview.
- bc11131: MCP selectors (composer + agent config) infinite-scroll through `listMcp` pages via DraftCatalogProvider.
- 860e322: Split New Chat vs New Agent: simple chat keeps the Connectors/Skills picker; New Agent keeps Agent Config + Save Agent. Session metadata `is_create_agent` drives resume from the sessions browser.
- 0cc59f8: Wire schedule test runs and show last five run status chips on the schedules table. Bump `@truefoundry/assistant-ui-runtime` to `0.1.25`.
- 0cc59f8: Add global Schedules page at `/schedules` with listing, popover-based filters, and create/edit drawer wired to the schedule API. New schedules save as paused, open a Test Schedule review with MCP connect status, and support Activate Anyway. List schedules uses server token pagination and multi-agent filters. Agents shows a Schedules count column (warning when any are paused) loaded via a batched list for on-screen agents. Add Table primitives with client-side and token pagination plus portal DropdownMenu so row actions are not clipped by overflow. Export a reusable popover select with single- and multi-select modes.
- 788636d: Sidebar layout is a permanent icon+label nav rail (no expand/collapse). Recent chats are hidden from the sidebar and mobile drawer; the drawer shows nav actions only.
- 8f1a2dc: [truefoundry] Add a TrueFoundry-managed model registry. When `TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL` is set, models are listed from the TrueFoundry ServiceFoundry server and turns are routed through the tenant's default AI Gateway with the caller's token. Mutually exclusive with OIDC. Supports internal mutual TLS to the ServiceFoundry server via `TRUEFOUNDRY_MTLS_ENABLED`/`TRUEFOUNDRY_MTLS_CERTS_DIR`.

### Patch Changes

- 347a7e7: Refresh composer and composer-trigger styling: 0.75rem composer corners with a light-theme primary-token gradient hairline (faded top → solid bottom) and a neutral hairline in dark, an icon-only tools trigger in place of the "Tools" caption and count badge, the shared `agent-2` glyph on the agents-library trigger, and squared-off chrome-action geometry on the save-agent trigger. Also fixes `agent-2.svg` to use `currentColor` so it is legible in dark mode.
- a189482: Load agent Use In Code snippets through `client.internal.agents.getCodeSnippets` instead of a raw `client.fetch`.
- c4ee138: Agent list and details overflow menu: Edit, Clone (`{name}-copy` via saveAgent), Manage Schedules, and Delete (wired through harness `deleteAgent`).
- c4ee138: AgentSessions list pane uses a quieter surface, and the resize grip stays gray until hover, press, or focus.
- c4ee138: Agent Code (`SyntaxHighlighter` / `AgentCodeBlock`) copy control uses the bordered secondary button, and a trailing source newline no longer paints an empty last line while Copy still keeps the exact source.
- c4ee138: Agents, Sessions, and Schedules empty states use a shared centered empty-box screen with title and supporting copy.
- 0cc59f8: Use Google Sans as the default `trueforge` theme font and load it from Google Fonts when styles are injected.
- 64ca089: Hide Clear chat while the thread is fresh (New Chat, New Agent, and Try Agent) since there is nothing to clear.
- 64ca089: Add a book-icon preload toggle and dashed add button to Agent Config MCP server pills.
- d269b01: Improve MCP and skill selectors with consistent search sizing, explicit MCP selection controls, grouped tool summaries, and removable MCP chips.
- 64ca089: Revamp the MCP tools selector modal with focus rows, connect empty state, and grouped selected-tools summary.
- bc11131: New Chat enables sandbox on the live draft agent config when capabilities report sandbox as available.
- c4ee138: Resume Chat / Resume Agent building opens in a new tab when routed (`/sessions/:id` + square-arrow-out-up-right); without a router it keeps the in-shell resume fallback.
- 788636d: Open the create schedule drawer when Agents "+ Schedule" navigates with `isNew=true`, then clear the flag from the URL.
- 333230d: Improve Agent Sessions with a resizable divider, accurate turn grouping, optional cost display, and reliable timeline tooltips with sub-agent details. Simplify schedule recurrence and default new schedules to the local timezone.
- c4ee138: Unregister the `/settings` route when Settings chrome is unavailable (no catalog or `capabilities.settings.enabled` is false), matching the sidebar Settings button gate.
- c4ee138: Split New Chat and New Agent draft preference stores. New Chat remembers only model (+ reasoning), skills, and MCP; New Agent keeps the full seed including runtime config.
- 4c1260e: [truefoundry] Wire TrueFoundry MCP authorize, status, and delete through ServiceFoundry; stub list auth_status; gate oauth2 invoke mid-turn with authRequired; paginate MCP server lists. UI treats SFY consent `code`/`error` on the FE landing like local DCR success/failure.
- c4ee138: Per-turn Tokens in Agent Sessions shows a keyboard-accessible Input / Output / Cached tooltip (Input is uncached).
- bc11131: Share a single `PageHeader` across chat and list chrome so title size/height stay consistent, and drop decorative title icons.
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [2dcb3a0]
- Updated dependencies [52987a7]
- Updated dependencies [38ce068]
- Updated dependencies [b654052]
- Updated dependencies [4c1260e]
- Updated dependencies [f175245]
  - @truefoundry/trueforge-sdk@0.1.4-rc.1

## 0.3.0-rc.0

### Minor Changes

- 3539da2: Add `brand.mode` (`icon-title` | `icon-only` | `logo`) so hosts pick chrome look first; `name` always labels the mark, and `resolveBrandChrome` maps mode to layout chrome.
- 16feb29: Add `customActionRenderers` so hosts can pause the composer on client-side tools with their own UI and resume via `onSubmit(content)`.
- 0297727: Add context-management compaction triggers with model-aware defaults and migrate persisted legacy token thresholds.

### Patch Changes

- b11cfc3: Wire remote chat session deletion and improve the history delete action styling.
- 3ca4e2e: fixed the button component icon and padding, delete conflicting local prettier.json in trueforge-ui package
- a655537: Update published dependency ranges (AI SDK, Hono, MCP SDK, Redis, assistant-ui, and related packages).
- aa4be44: Open markdown links in assistant messages in a new tab
- d7015fd: show mcp server tool name on tool approval
- Updated dependencies [648273b]
  - @truefoundry/trueforge-sdk@0.1.4-rc.0

## Unreleased

### Minor Changes

- **`brand.mode`** — explicit chrome look. Set `mode`, then pass the fields it requires.
  `name` always labels the mark (`alt` / `aria-label`):
  - **`'icon-title'`** — `name` + optional `icon` (title shown in expanded chrome)
  - **`'icon-only'`** — `name` + `icon` (alt kept, no title text)
  - **`'logo'`** — `name` + `icon` + `logo` (wordmark in expanded chrome; `name` is alt only)
  - **Default** — omit `brand` for the TrueForge wordmark / square mark
- **`resolveBrandChrome()`** — maps `brand.mode` to
  `{ expandedVariant, collapsedVariant, showTitle }`. `SidebarLayout` uses it; custom
  layouts should too.

### Changed

- **`BrandConfig`** — discriminated on `mode` (`BrandMode`). Removed `showTitle` from
  config; visible title follows the mode.

## 0.2.4

### Patch Changes

- f1c5c6b: Fall back to the pending MCP authorization URL when the UI server does not expose a catalog.

## 0.2.3

### Patch Changes

- abd9e38: Agents Library rows: show connectors before skills, use the composer's lightbulb icon for skills, and reveal the connector/skill names in a tooltip on hover.
- cc49d4a: Rename catalog, sandbox-file download, and MCP tools paths; Fern upsert becomes create_or_update. Sessions and turns default and max 25; session and turn event lists default and max 100.
- d7a640f: Align OpenAPI type names across AgentSpec, settings, catalogs, and chat pickers: Catalog/Configured/Available resource views, AgentSpec nested Model/Skill/InitialUserMessage, Put*Request → Update*Request, MCP acronym casing, GetMeResponse, and explicit names for nested AgentSpec/capabilities schemas.
- 7e2e02c: Refresh composer catalogs whenever settings close, including navigating to a chat or named agent.
- Updated dependencies [cc49d4a]
  - @truefoundry/trueforge-sdk@0.1.3

## 0.2.3-rc.0

### Patch Changes

- abd9e38: Agents Library rows: show connectors before skills, use the composer's lightbulb icon for skills, and reveal the connector/skill names in a tooltip on hover.
- cc49d4a: Rename catalog, sandbox-file download, and MCP tools paths; Fern upsert becomes create_or_update. Sessions and turns default and max 25; session and turn event lists default and max 100.
- d7a640f: Align OpenAPI type names across AgentSpec, settings, catalogs, and chat pickers: Catalog/Configured/Available resource views, AgentSpec nested Model/Skill/InitialUserMessage, Put*Request → Update*Request, MCP acronym casing, GetMeResponse, and explicit names for nested AgentSpec/capabilities schemas.
- 7e2e02c: Refresh composer catalogs whenever settings close, including navigating to a chat or named agent.
- Updated dependencies [cc49d4a]
  - @truefoundry/trueforge-sdk@0.1.3-rc.0

## 0.2.2

### Patch Changes

- 3113aa4: Rename the MCP servers SDK method from `deleteAuthorize` to `deleteAuthorization`.
- 45dc6cd: Replace MCP authorize `redirect_url` with a same-origin `return_to` path to prevent open redirects after OAuth.
- Updated dependencies [3113aa4]
- Updated dependencies [45dc6cd]
  - @truefoundry/trueforge-sdk@0.1.2

## 0.2.1

### Patch Changes

- c5223ad: Ship `react-dom` and `react-router-dom` as package dependencies instead of peers so consumers no longer need to install them separately.
- 92ee970: Decode common escape sequences (`\n`, `\t`, `\r`, `\uXXXX`, …) in user-facing API error messages and render them with `whitespace-pre-wrap` so multi-line Zod validation output displays correctly.
- 53104b1: Keep active and remembered draft sandbox settings synchronized with server capabilities.

## 0.2.0

### Minor Changes

- 9a4d1a7: Add opt-in `withRouter` URL sync for shell places (`/`, `/agents/:agentName`, `/sessions/:sessionId`, `/settings`), with path customization via `routes` and `react-router-dom` as an optional peer. Serve the app shell for client-side deep links from the TrueForge server.

### Patch Changes

- Updated dependencies [5100c59]
  - @truefoundry/trueforge-sdk@0.1.1

## 0.1.0

### Minor Changes

- 2f08a99: Remember plain-draft composer choices (model, skills, MCP connectors, config) across New Chat and reloads via localStorage. Edit-flow and immutable library agents are unchanged. `TrueForgeUI` `layout` is optional and defaults to `"sidebar"`.
- b56c003: Initial 0.1.0-rc.1 prerelease of all public packages.

### Patch Changes

- e9bf976: Wrap settings MCP, skills, model-provider, and sandbox create/put bodies as `{ manifest }`. List/get items nest the stored document (`name` plus `manifest`, plus derived fields). Create returns 201. Chat lists and catalogs stay flat. Adapter catalogs follow the new SDK shapes.
- a9e8187: Improve nested tool approval handling and bump `@truefoundry/assistant-ui-runtime`.
- 0730213: Save Agent dialog: add a per-connector **preload** toggle (writes `mcp_servers[].preload`), render the capabilities as side-by-side cards, and declutter the modal — inline model/connector/skill chips (model shows its provider logo), the "Connectors" label, no subtitle, content-sized height, and tighter spacing. Tooltips now portal into the nearest `<dialog>` so they render above modal content.
- Updated dependencies [e9bf976]
- Updated dependencies [b56c003]
  - @truefoundry/trueforge-sdk@0.1.0

## 0.1.0-rc.2

### Minor Changes

- 2f08a99: Remember plain-draft composer choices (model, skills, MCP connectors, config) across New Chat and reloads via localStorage. Edit-flow and immutable library agents are unchanged. `TrueForgeUI` `layout` is optional and defaults to `"sidebar"`.

### Patch Changes

- a9e8187: Improve nested tool approval handling and bump `@truefoundry/assistant-ui-runtime`.
- 0730213: Save Agent dialog: add a per-connector **preload** toggle (writes `mcp_servers[].preload`), render the capabilities as side-by-side cards, and declutter the modal — inline model/connector/skill chips (model shows its provider logo), the "Connectors" label, no subtitle, content-sized height, and tighter spacing. Tooltips now portal into the nearest `<dialog>` so they render above modal content.

## 0.1.0-rc.1

### Patch Changes

- e9bf976: Wrap settings MCP, skills, model-provider, and sandbox create/put bodies as `{ manifest }`. List/get items nest the stored document (`name` plus `manifest`, plus derived fields). Create returns 201. Chat lists and catalogs stay flat. Adapter catalogs follow the new SDK shapes.
- Updated dependencies [e9bf976]
  - @truefoundry/trueforge-sdk@0.1.0-rc.1

## 0.1.0-rc.0

### Minor Changes

- b56c003: Initial 0.1.0-rc.1 prerelease of all public packages.

### Patch Changes

- Updated dependencies [b56c003]
  - @truefoundry/trueforge-sdk@0.1.0-rc.0

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **`@truefoundry/assistant-ui-runtime` ≥ 0.1.18** — depends on the consolidated
  runtime release that includes:
  - `getModels` → `properties.reasoningEfforts` for thinking-capable models
  - extras ancestor walk so nested/readonly AUI clients resolve
    `useTrueFoundryRespondToToolApproval` (sub-agent Allow/Deny)
  - parallel enabled-models + provider-metadata CP fetches
  - `ModelSelectorEntry.name` / `id` = `model_fqn` (`account/model-id`)
  - gateway mount sanitization (`normalizeMcpMount` / `normalizeSkillMount`,
    registry `enableTools` default `["@all"]`)

### Fixed

- **Sub-agent Allow/Deny** — nested tool approvals inside `create_sub_agent` now
  call `useTrueFoundryRespondToToolApproval` with the _nested_ tool's approval
  id. The old bridge keyed off the outer sub-agent part (usually with no
  approval), so clicks silently no-op'd. Requires `@truefoundry/assistant-ui-runtime`
  ≥ 0.1.19 so extras resolve through the readonly nested AUI client.
- **Sandbox provider contract** — drop `snapshotName` from `SandboxProviderConfig`
  and wrap `listSandboxProviders` as `{ data, snapshotSyncStatus }` (Harness
  `status` / `status_reason`). Re-exports `SandboxProviderListEntry` /
  `SandboxSnapshotSyncStatus`.

### Added

- **Draft composer preferences** — plain-draft model, skills, MCP connectors, and
  config choices are remembered (in-memory + `localStorage`) and seed the next
  New Chat after reload. Stale catalog entries are pruned once catalogs load.
  Edit-flow (`agentId` set) and immutable library agents are unchanged.
- **Optional `layout`** — `<TrueForgeUI />` `layout` prop defaults to `"sidebar"`.
- **`type: "trueforge"` built-in server** — `<TrueForgeUI server={{ type: 'trueforge', baseUrl?, token?, fetch? }} />`
  resolves a full Harness `AgentUIServer` via
  `@truefoundry/trueforge-ui/plugins/trueforge-agent-server-adapter`
  (`createTrueForgeAgentUIServer`), including chat, builder, and default settings
  catalogs. Depends on `@truefoundry/trueforge-sdk` (workspace:* in-monorepo; external in the bundle).
- **Light/dark brand logo** — `theme.brand.logo` accepts a `BrandLogoConfig`
  (`{ src?, light?, dark?, href? }`). The source is picked from the resolved theme
  mode, falling back to the other mode and then `src`, so a single configured mode
  covers both and `{ light }` alone never renders a missing image. `href` wraps the
  logo in a same-tab link. A bare string (`logo: '/logo.svg'`) is shorthand for a
  mode-agnostic source. A config with no usable source falls back to the default
  mark rather than an empty `<img>`.
- **`BrandLogo` slot** — now in the slot table and resolved through `useSlot` by
  every layout, so `overrides={{ BrandLogo: MyMark }}` reaches the sidebar header,
  widget FAB, and welcome screen.
- **`useBrandName()`** — the configured brand name or the default, so layouts no
  longer inline the fallback string.

### Changed

- **Theme preset rename** — default preset id `truefoundry` → `trueforge`
  (`ThemePreset`, `PRESETS`, `data-preset`, docs).
- **Styles auto-inject** — `ThemeProvider` injects the SDK stylesheet at runtime.
  Hosts no longer need `@import '@truefoundry/trueforge-ui/styles.css'` (export
  kept for SSR). Semantic tokens and dark mode are scoped to `.aui-theme-root`
  (no `html.dark` / `:root` retheme of the host page).
- **Dependency** — `@truefoundry/assistant-ui-runtime` pinned to `0.1.13`.
  `ModelSelectorEntry` now requires `id`, nested `provider: ProviderEntry`, and
  `properties: ModelProperties` (replacing flat `provider` / `providerLogo` /
  `reasoningEfforts`). Re-exports `ProviderEntry` and `ModelProperties`.

### Fixed

- **History row mutability** — prefer `custom.isMutable` from the session (runtime
  stamp) over inferring from `agentName`. Orphaned named refs (deleted agent, no
  `agentName`) open as immutable. `openHistorySession` allows `isMutable: false`
  without an agent name.
- **Edit-bound draft history switch** — do not reuse the mutable shell via
  `switchToThread` when the shell still carries an Edit `agentName`/`agentId`
  and the row is a different session. Remount through `openHistorySession` so
  Update Agent chrome cannot overwrite the wrong library agent.

### Breaking

- **Server-port types owned by `@truefoundry/assistant-ui-runtime`** — this package no
  longer defines `AgentChatServer` / `AgentBuilderServer` / catalog DTOs locally.
  Host-facing types are re-exported from `@truefoundry/assistant-ui-runtime/server`
  via `src/server/types.ts`. Prefer importing types from `@truefoundry/trueforge-ui`
  (hosts should not need the runtime package for types). Requires runtime `0.1.13`.
- **Removed public pagination helpers** — `PageResult`, `TokenPagination`,
  `ListSessionsResponse`, `ListTurnsResponse`, `ListSessionEventsResponse`, and
  opaque `SessionEvent` are gone from this package. Chat list APIs use runtime
  `ListResult<T>` (`{ data, nextPageToken? }`).
- **`AgentUIServer` / mounts follow the runtime contract** — composed port matches
  runtime `AgentUIServerPort`; `SkillMount` / `McpServerMount` stay opaque `object`
  (hosts widen via generics). Implement `getCapabilities()` on every builder host.
- **One brand component** — removed the `BrandIcon` export; `BrandLogo` is the only
  product mark and renders the mark alone. Callers that also want the name as text
  pair it with `useBrandName()` (as the sidebar header does), rather than relying on
  a second component that hard-codes one arrangement. Replace `<BrandIcon />` with
  `<BrandLogo />`, and `overrides={{ BrandIcon }}` with `overrides={{ BrandLogo }}`.
- **`brand.name` is required** — `theme.brand` stays optional, but setting it now
  requires `name`, since it labels the logo and a logo with no name has no accessible
  name. `logo` remains optional, so `brand: { name: 'Acme' }` still pairs host text
  with the default mark. `useBrand()` returns `Partial<BrandConfig>`, since `brand`
  may be absent entirely.
- **`theme.brand` is images-only** — removed `brand.icon`; there is one logo source.
  Removed the `ReactNode` and render-function variants of the logo value (and with
  them the `BrandImage` type export), so `brand.logo` is now
  `string | BrandLogoConfig`. Component-valued marks move to the slot table:
  `overrides={{ BrandLogo: MyMark }}`, which is how every other atom is replaced.
  Also removed `alt` — the logo is labelled with `brand.name`, so there is one place
  to set the accessible name.
- **Default brand name is `"TrueForge"`** (was `"TrueFoundry"`), used by
  `BrandLogo`, the sidebar header, and `useBrandName()`.
- **`ShellMode` shape** — replaced `type: 'idle' | 'named' | 'draft'` with
  `status: 'idle' | 'active'` plus `isMutable` on active bindings. Composer /
  Save Agent / welcome chrome key off `isMutable`, not draft|named.
  Hosts that inspected `mode.type` must switch to `mode.status` /
  `mode.isMutable` (see `shellIsMutable`).
- **Renamed `TrueFoundryAssistantUI` → `TrueForgeUI`** (props type
  `TrueFoundryAssistantUIProps` → `TrueForgeUIProps`). Update imports and JSX.
- **`TrueForgeUI` agent props** — replaced top-level `agentName` and
  `defaultAgentSpec` with a single discriminated `agentConfig`. There is no
  compat shim; hosts must update call sites.
- **Icons use Lucide** (`lucide-react`) instead of Font Awesome. Default
  registry keys are unchanged (`paperclip`, `xmark`, …); `theme.icons` values
  are Lucide components, React nodes, render fns, or SVGR SVGs — not
  `IconDefinition`. Drop `@fortawesome/*` if you only used them for this SDK.
- **Removed `tfy-web-components`** dependency and peer. Primitives, icons,
  theme, Markdown, and agent-chat molecules are owned by this SDK.
- `theme` prop is now `ThemeConfig` (object), not `"light" | "dark"`. Mode
  lives at `theme.mode`. Example: `theme={{ mode: "dark", preset: "claude" }}`.
- `AtomSlots` and `SlotOverrides` are derived from `defaultSlots`; consumer
  module augmentation of `AtomSlots` no longer adds override keys.
- `theme.classNames.openui` accepts only `root` and `scope`; arbitrary extra
  keys are no longer supported.
- Complete `SemanticTokens` objects must include `success`,
  `successForeground`, `warning`, and `warningForeground`.
- `Button`, `IconButton`, dialogs, sheets, avatars, and other low-level
  primitives are customized through tokens/CSS rather than slots. Compound
  APIs (`Button.Primary`, `icon=` string props) are gone.
- Import styles with only `@import "@truefoundry/trueforge-ui/styles.css"`
  (no `tfy-web-components/theme.css`).
- `layout` accepts a built-in string **or** a host `React.ComponentType`.
- **`server` prop no longer accepts `{ type: "custom", server }`.** Pass a ready
  `AgentUIServer` directly (`server={agentServer}`). Built-in configs
  (`truefoundry` / `trueforge`) are unchanged and now accept an optional
  `catalog`.

### Added

- **Named agent header title** — when an immutable (named) agent chat is open,
  the thread header shows the agent name on the left (sidebar / drawer / dock /
  widget layouts). Hidden for idle and draft/mutable chats.
- **`AgentLibraryEntry.agentId?` / `agentSpec?`** — optional listing fields.
  Hosts that only return `{ name }` keep working; `agentSpec` enables Edit.
- **Agents Library Edit** — when `isComposerEnabled` and the row has
  `agentSpec`, Edit binds a mutable session seeded from that spec
  (`isMutable: true`). Try Agent remains immutable (`isMutable: false`).
- **`selectLibraryAgent` / `shellIsMutable` / `libraryAgentId`** on shell
  context. `selectAgent` / `openDraft` remain as thin wrappers.
- **Reasoning-effort selector** beside the model picker in the draft composer.
  Shown only when the selected `ModelSelection` declares `reasoningEfforts`;
  the effort is coerced into the spec on model change or explicit pick.
- **Skills catalog** — `getSkillCatalog` with an Available/Selected split;
  registry skills (`catalogId`) return to Available on remove, GitHub imports
  are deleted for good. New types: `RegistrySkill`, `GithubSkill`,
  `DefinedSkill`, `SkillConfigBase`, `SkillCatalogEntry`,
  `CreateSkillRequestBase`, `SelectRegistrySkillRequest`,
  `ImportGithubSkillRequest`, `SkillCatalogServer.getSkillCatalog`.
- **Sandbox catalog** — list/create/update/delete of connected sandboxes from a
  catalog. New types: `SandboxConfig`, `SandboxCatalogEntry`, `SandboxBase`,
  `CreateSandboxRequest`, `UpdateSandboxRequest`, `SandboxCatalogServer`.
  `apiKey` is never stored in the catalog and is optional on update (blank keeps
  the existing key).
- `TrueForgeBuiltInServerConfig` exported for hosts that build the built-in
  config separately.

- **`agentConfig` shell modes** on `TrueForgeUI` /
  `ShellModeProvider`:
  - `SingleAgent` — locked named agent (`name` required)
  - `AgentLibrary` — Agents Library only; idle empty state until pick; no New Chat
  - `AgentComposer` — draft composer only (no library)
  - `AgentLibraryWithComposer` — library + draft (default when omitted)
- **Clear Chat** control in thread headers (sidebar / drawer / dock / widget).
  Resets the current named thread or opens a fresh draft.
- `ClearChatButton`, `SelectAgentEmptyState`, `AgentConfig`,
  `DEFAULT_AGENT_CONFIG` exported from the main barrel.
- Owned `ThemeProvider` with light / dark / system, CSS token injection,
  `theme.brand`, `theme.icons`, `theme.classNames`, `theme.className`.
- Semantic success/warning and assistant-bubble tokens, plus complete Markdown,
  syntax-highlighter, OpenUI, and Monaco class-name hooks.
- Presets: `truefoundry`, `claude`, `chatgpt`, `gemini`.
- `BrandLogo` / `BrandIcon` / `useBrand`; `Icon` / `IconRegistry`.
- Registry-backed robot brand fallback and overridable welcome/OAuth state
  icons. The standalone OAuth callback now inherits the shell theme and slots.
- In-repo Markdown (OpenUI fences + syntax-highlighter), `MonacoEditorCore`,
  `CodeEditor`.
- Public slots for agent-library/save/select controls, draft composer
  selectors, code/content renderers, and file-download UI; nested SDK
  composition now honors those overrides.
- Example app: preset switcher + custom layout demo; `VITE_TFY_AGENT_MODE` to
  try shell modes.

### Migration

#### Component rename

```tsx
// Before
import { TrueFoundryAssistantUI } from '@truefoundry/trueforge-ui';
<TrueFoundryAssistantUI server={server} layout="sidebar" />;

// After
import { TrueForgeUI } from '@truefoundry/trueforge-ui';
<TrueForgeUI server={server} layout="sidebar" />;
```

#### `agentConfig` (host must update)

| Before                                           | After                                                                                         |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `agentName="support-agent"`                      | `agentConfig={{ mode: "SingleAgent", name: "support-agent" }}`                                |
| omit `agentName` (+ optional `defaultAgentSpec`) | omit `agentConfig`, or `agentConfig={{ mode: "AgentLibraryWithComposer", defaultAgentSpec }}` |
| —                                                | `agentConfig={{ mode: "AgentLibrary" }}` — library only, pick agent to start                  |
| —                                                | `agentConfig={{ mode: "AgentComposer", defaultAgentSpec }}` — draft only                      |

```tsx
// Before
<TrueFoundryAssistantUI server={server} layout="sidebar" agentName="support-agent" />
<TrueFoundryAssistantUI
  server={server}
  layout="sidebar"
  defaultAgentSpec={{ model: { name: "openai-main/gpt-4.1" } }}
/>

// After
<TrueForgeUI
  server={server}
  layout="sidebar"
  agentConfig={{ mode: "SingleAgent", name: "support-agent" }}
/>
<TrueForgeUI
  server={server}
  layout="sidebar"
  agentConfig={{
    mode: "AgentLibraryWithComposer",
    defaultAgentSpec: { model: { name: "openai-main/gpt-4.1" } },
  }}
/>
```

`ShellModeProvider` likewise takes `agentConfig` instead of `agentName` /
`defaultAgentSpec`.

#### Other Unreleased migrations

1. Drop `@import "tfy-web-components/theme.css"` and the `tfy-web-components`
   package.
2. Replace `theme="dark"` with `theme={{ mode: "dark" }}`.
3. Update Button/IconButton overrides to the new prop surface.
4. Replace product marks via `theme.brand`; action icons via `theme.icons`
   (Lucide / SVG — not Font Awesome `IconDefinition`).
5. Optionally set `layout={MyLayout}` and style content via
   `theme.classNames` or `.aui-markdown` / `.aui-syntax-highlighter` /
   `.aui-openui` / `.aui-monaco`.
6. Remove consumer `AtomSlots` module augmentations and use the documented
   `SlotOverrides` keys.
7. Replace custom `theme.classNames.openui` keys with `root`, `scope`, or host
   CSS targeting `.aui-openui`.
8. Add success/warning pairs to any complete custom `SemanticTokens` maps.

## [0.1.0]

### Breaking

- Main entry no longer re-exports tfy design-system **values** (`Button`,
  `IconButton`, `IconProvider`, `Modal`, `Dialog`, `Accordion*`, `Skeleton`,
  `LightTooltip`, `registerIcons`, …). Import those from `tfy-web-components`.
  Override **types** `ButtonProps` / `ButtonSize` / `IconButtonProps` remain
  on `@truefoundry/trueforge-ui`.
- Peer dependency ranges aligned with supported versions (`@truefoundry/assistant-ui-runtime` `^0.1.4`, `truefoundry-gateway-sdk` `^0.4.0-rc.1`, `tfy-web-components` `^0.0.31`).
- tfy/MUI peer stack (`@mui/material`, `@emotion/*`, Font Awesome, `@openuidev/*`) moved from `dependencies` to `peerDependencies`; hosts must install them.
- `MessageTimestamp` is presentational and requires `createdAt`.
- `UserMessageActionBar` is presentational (copy/edit/retry props); runtime wiring lives in containers.
- `MessageActionBar` accepts optional `createdAt` and passes it to `MessageTimestamp`.
- Default stylesheet no longer loads Google Fonts from the CDN; override `--font-agent-ui` in host CSS if needed.
- `prepare` script replaced with `prepublishOnly` (install no longer builds automatically).

### Added

- `TrueForgeUI` quick-start component with `layout`: `sidebar` | `drawer` |
  `dock` | `widget` (slots outside the chat provider so toast overrides apply).
- Curated re-exports: `useAui`, `useAuiState`, `AssistantState` from the main
  barrel and `@truefoundry/trueforge-ui/assistant-ui`; `useTheme` from the main
  barrel.
- Optional `onThreadOpen` on `ThreadListContainer` for stack/drawer chrome.
- npm package metadata: `repository`, `homepage`, `bugs`, `keywords`.
- Drawer / widget Escape-to-close; drawer backdrop dismiss; widget `aria-modal`.
- Drawer / widget focus management (`inert` on background, focus dialog, restore).
- `docs/api.md` curated public API reference.
- CI coverage floor + example app build.
- Apache-2.0 `LICENSE`, `NOTICE`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`.
- GitHub issue/PR templates and CI workflow.
- `docs/` (architecture, customization, compatibility).
- ESLint + Prettier.
- Unit tests for tool-call parsing helpers and `computeAgentStepsSplit`.

### Changed

- Required peers are only `react` / `react-dom`. `@assistant-ui/core`
  (`^0.2.22`), `@assistant-ui/react` (`^0.14.24`), and
  `tfy-web-components@^0.0.32` moved to `dependencies` (still listed as optional
  peers for hosts that install them directly for customization). Happy path:
  `yarn add @truefoundry/trueforge-ui`. Yarn `resolutions` pin a single
  `@assistant-ui/core` / `store` / `tap` copy to avoid duplicate AuiProvider.
- `tfy-web-components` resolves from npm (`^0.0.32`) instead of a local
  `file:` tarball.
- MUI / Emotion / OpenUI / Monaco / extra Font Awesome packages come from
  `tfy-web-components` (not peers of this SDK).
- Font Awesome packages this SDK imports (`fontawesome-svg-core`,
  `free-solid-svg-icons`) moved to `dependencies`.
- `SlotOverrides` is `Partial<AtomSlots>` only (no `Record<string, unknown>`).
- `TrueForgeUI` lazy-layout `Suspense` fallback is a pulse skeleton
  instead of blank.
- README reordered: quick start (prefer `client`) before advanced sections.

### Removed

- Unused `TokensProvider` / `useTokens` / `defaultTokens` public API (and
  related token types). Theme via CSS variables from `styles.css` instead.
- `examples/vite-chat` sample app.
- Unused `classnames` dependency (provided by `tfy-web-components@^0.0.32`).
- Direct design-system `devDependencies` duplicated from web-components
  (`@mui/material`, `@emotion/*`, `@openuidev/*`, `monaco-editor`,
  `@fortawesome/free-regular-svg-icons`, `@fortawesome/react-fontawesome`).
- Standalone `@truefoundry/trueforge-ui/openui.css` export — OpenUI styles ship
  inside `styles.css`.
- Unused packages: `lodash-es`, `react-markdown`, `remark-gfm`, `class-variance-authority`.
- Broken `pack:dev` script.

### Fixed

- Error toasts stack (up to 5), use compact theme sizing, and include a copy action.
- Atom/container architecture: atoms no longer import `@assistant-ui/*`.
- Error toasts truncate large gateway response bodies.

### Note

- `github-markdown-css` remains a **devDependency** required to compile
  `dist/styles.css` (pulled in via tfy Markdown CSS).

## [0.0.8] - 2026-07-24

### Changed

- Package and dependency updates prior to the 0.1.0 open-source readiness pass.
