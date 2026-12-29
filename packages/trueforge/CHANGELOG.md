# @truefoundry/trueforge

## 0.191.1

### Patch Changes

- 2033fa4: Set `memory.enabled: true` on New Chat drafts when tenant memory is available so session specs reflect active memory.
- 30b3d6b: Security: refresh the lockfile so `axios` resolves to 1.23.0 (GHSA-6746-99mh-37fc) and every `zod` 4.x copy resolves to 4.6.7 (GHSA-mrhx-c7xc-m3w5). No manifest changes.
- Updated dependencies [30b3d6b]
  - @truefoundry/trueforge-core@0.191.1

## 0.191.0

### Patch Changes

- 2b30517: Add `DELETE /api/v1/artifacts/{artifact_id}` to delete an artifact with its versions, stored files and access grants. Only the artifact's creator or a manager may delete it. `IObjectStore` gains `deleteObjects`.
- 3694e62: `push_artifact` tells the Agent that a new artifact is private until the user shares it. The artifacts instruction and all artifact tool descriptions are shorter and drop their examples.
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
- cd06730: Upgrade the Daytona sandbox SDK (`@daytona/sdk`) to 0.240.0 and align its OpenTelemetry and AWS S3 dependencies with it. Daytona now shares the server's OpenTelemetry API instance, so its traces and metrics use the same meter and tracer, and the S3 client satisfies the peer range of `@aws-sdk/lib-storage`.
- 00b2228: Failed artifact uploads and downloads in the sandbox are now logged, and every object store failure is logged with `Object store error`.
- 968bcec: Hide the artifact Download control without read access, fetch artifact permissions for a whole list in one request, and drop the static "Created by me" heading from the attach-artifacts popup.
- 2ea8b7f: Add artifact sharing: an artifact access server port (viewer, editor and manager roles) with a role-assignments adapter, and a share popover with a copyable link and a role menu. Share is available from the artifacts table, the preview header and the session artifacts list, and a dedicated share route opens shared previews maximized.
- 097e6fa: Add a `secondary` Badge variant for soft chips (same look as role Tags).
- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.

  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.

- b25f014: Channels: `status` moves from the Slack manifest to the channel, and the Slack manifest gains `self_subscribe` (default `false`), which subscribes to responses on threads started by the agent.
- 7765979: Expand inline chat preview cards to all sandbox file types and folder artifact entry files, polish save/artifact controls and source thumbnails, and support side preview in session details.
- c1c6775: Show agent icon and name under the chat title in the history hover tip; place Agents, Schedules, schedule task, and agents-registry name tooltips below and text-anchored.
- c3e7ebd: Code Mode approvals are always on: a script that calls an approval-gated tool waits for the user's decision instead of being refused. The `CODE_MODE_APPROVALS_ENABLED` flag is removed, and `Sandbox` no longer takes `codeModeApprovalsEnabled`.
- 1832e77: The attach-artifacts picker shows each artifact's creator from createdBySubject instead of a static "You".
- 6e13ef7: Add Delete to the Artifacts page row menu, shown to artifact managers. It asks for confirmation, then removes the artifact and its files. `ArtifactServer` gains `deleteArtifact`.

  Artifact preview, folder list and deep-link errors now show the API's own message instead of fixed access and not-found copy.

- 2fb301d: Security: refresh engine.io-client to 6.6.9 (via @daytona/sdk), which pulls ws >= 8.23.0 and fixes a High advisory.
- 595b611: Model calls to non-TrueFoundry providers now carry `x-tfg-session-id`, `x-tfg-turn-id`, `x-tfg-thread-id` and, for saved agents, `x-tfg-agent-id`, so a gateway can group a session's calls and tell sub-agent calls apart. The headers are taken from the call's `tfg.*` tags; other tags, including the agent name, are not sent as headers. TrueFoundry calls are unchanged and keep getting the ids in `x-tfy-metadata`.
- 0a034f9: Simplify Agents Library metrics: show Total Spend with details on hover, and a 30d sessions sparkline instead of the cost graph.
- fcd9c55: Refuse to run a resumed MCP tool call when its server or tool now resolves to a different destination than the one it was recorded for.
- 5bab387: Clear stored MCP OAuth tokens and pending authorizations when an MCP server's URL changes or it stops using DCR. When it stops using DCR, its registered OAuth client is removed too. Previously, switching a DCR server to header or no-auth kept users' tokens and client, so a later switch back to DCR at a new URL could send the old token to that URL.
- cd8bfff: Add a separate Postgres statement timeout for migrations (`POSTGRES_MIGRATION_STATEMENT_TIMEOUT_MS`, default 60000) so migration and app pool query timeouts can be configured independently.
- 54855ff: In TrueFoundry mode, the Models settings page shows the saved models without waiting for the full gateway catalog, and listing saved model providers reads only the selected accounts from the gateway. Add Models becomes available once the catalog loads.
- 54855ff: The Models settings page no longer calls `GET /models`, on load or after a save. It reads Auto routing tiers and context limits from the provider list, or from the gateway catalog when no TrueFoundry models are selected. In TrueFoundry mode, saving or removing models no longer lists the providers again, so it doesn't wait for a second gateway read.
- 07a31e3: The CLI's unsupported-Node check works again: `engines.node` is written as a full version (`>=24.0.0`), which the check can read.
- fc3c7da: Exit with a clear message when the Node version is below `engines.node`, instead of crashing (a bare segfault on Node 22.13).
- 2602547: Security: bump `hono` to 4.13.16, `vite` to 6.4.6 and `ws` to 8.23.3 (npm-security dependency group).
- 0908261: Start the 0.191.0 release candidate line.
- cd06730: Require Node.js 24 or newer (`engines.node` is now `>=24`). Container images and CI already run on Node 24.
- 0c0a6df: Reopen the session artifacts panel when a retried turn saves a new artifact, including after the last assistant remounts, without opening it for older history or for the same save remounting after a live run. Sessions detail header and drawer now use Outputs without a count badge, matching the chat panel label.
- d249012: Revert the tenant `models.names` setting added in #1685.
- a011d4d: Shorten the schedule action label to "Run", keep New Chat unselected while the collapsed Chat History flyout is open, add TanStack column resizing to shared list tables, and use a dark-mode gradient border on selected sidebar items.
- 097e6fa: Hide save on already-saved chat artifact previews, show an Artifact badge instead, and shorten the sandbox save prompt.
- 4711fb6: Show sandbox-generated files in an Output section above Saved artifacts in the session panel. Each section sizes to its content up to half the panel height, then scrolls with a down arrow.
- 97762af: Sessions artifacts drawer lists sandbox Outputs like the chat panel, with accordion containers for Outputs and Saved artifacts, and opens output files in the drawer preview.
- 7e98477: Add agent channels: people who can manage an agent can connect a Slack app to it through `/api/v1/channels` (create, list, get, update, delete, with credentials redacted on read). Deleting an agent deletes its channels.
- 20c5b65: Slack channels post: every turn of an agent with a Slack channel gets channel tools, including `list_destinations` and `start_thread` to start a new thread that the session then follows. The Slack app needs the `channels:read` and `groups:read` scopes to list where it can post.
- 8efa1fc: Slack channels reply: a turn started from Slack gets channel tools to reply in, react to and read the Slack threads its session follows.
- e373bb9: Slack channels start agent turns: an @mention or direct message runs the bound agent in a new session subscribed to the Slack thread, and replies in a thread the session is subscribed to continue it. A new message cancels the session's running turn.
- d60af65: Slack channels receive events: `POST /api/v1/webhooks/slack` verifies and classifies @mentions, direct messages and thread replies for the channel's Slack app (no agent turn yet). The Slack manifest gains `team_id`, checked with Slack together with the app and bot token when saved, and `continues_conversation` to keep answering a thread without another mention.
- 7ed4ca4: Fix the new chat title not appearing in the sidebar when the user opens another chat, opens Settings or Sessions, or starts a new chat while the first turn is still running.
- 26aaa41: Persist TrueFoundry tenant model selection in `model_provider` rows via `/api/v1/settings/model-providers` and expose gateway models via `GET /api/v1/catalogs/model-providers`. With no stored selection, `GET /api/v1/settings/model-providers` returns an empty list while every gateway model stays accessible. Selected models the gateway no longer offers are listed in `unavailable_models` beside `manifest`.
- 26aaa41: In TrueFoundry mode, Settings > Models lets an admin choose which gateway models TrueForge may use. `+ Add Models` opens an account and model picker, and each row has a remove button with a confirmation. Selected models the gateway no longer lists show "Unavailable in TrueFoundry" and can still be removed. Auto is configured on the same provider-grouped rows, with the Use-in-Auto switch and tier columns. When no allow-list is stored, every gateway model stays reachable and Auto can be turned on from that full catalog. Saving an empty picker selection asks before clearing the allow-list. A catalog load failure no longer opens the standalone provider editor, and model-load errors stay visible if Auto settings also fail.
- cd06730: Upgrade `@sentry/node` to 11.23.0 so it works with the OpenTelemetry 1.10 API that the server now pins. `@sentry/node` 10.x pulled in OpenTelemetry SDK 2.x packages whose peer range excludes `@opentelemetry/api` 1.10, which could leave Sentry's tracing setup inactive.
- Updated dependencies [2b30517]
- Updated dependencies [7d08b4d]
- Updated dependencies [3694e62]
- Updated dependencies [cd06730]
- Updated dependencies [00b2228]
- Updated dependencies [54855ff]
- Updated dependencies [b25f014]
- Updated dependencies [c3e7ebd]
- Updated dependencies [2fb301d]
- Updated dependencies [595b611]
- Updated dependencies [fcd9c55]
- Updated dependencies [2602547]
- Updated dependencies [0908261]
- Updated dependencies [cd06730]
- Updated dependencies [b7efa62]
- Updated dependencies [d249012]
- Updated dependencies [7e98477]
- Updated dependencies [20c5b65]
- Updated dependencies [8efa1fc]
- Updated dependencies [d60af65]
- Updated dependencies [26aaa41]
  - @truefoundry/trueforge-core@0.191.0
  - @truefoundry/trueforge-sdk@0.191.0

## 0.191.0-rc.4

### Patch Changes

- 54855ff: Fetch the model listing on the Models settings tab only when Auto routing is shown, show saved context limits otherwise, and keep the provider lists visible when a refetch fails.
- 54855ff: **Breaking:** `PUT /api/v1/settings/model-providers` takes `manifest` as the complete list of providers, removes any left out, and returns the saved list. A model the gateway no longer offers now has `unavailable: true`, replacing `unavailable_models` on the provider. TrueFoundry providers no longer have `auth`; it only held a redacted copy of the caller's token. Saving one needs only `type`, `name` and each model's `name`, and other fields are ignored. `GET /models` omits `canonical_model` when it is unknown instead of returning `null`. SDK model-provider types with separate request and response versions now end in `Input` or `Output`: for example, `ConfiguredModel` is now `ConfiguredModelInput` and `ConfiguredModelOutput`. The SDK types `SupportedAutoRouting` and `UnsupportedAutoRouting` are now `AutoRoutingCategories` and `AutoRoutingUnsupportedReason`.

  Settings and catalog models now include `auto_routing`, and settings models include `warning`. New `DELETE /api/v1/settings/model-providers/{name}/models/{model_name}` removes one model. Saving the TrueFoundry Models page now makes one request, and removing a model no longer waits for the gateway.

- 54855ff: In TrueFoundry mode, the Models settings page shows the saved models without waiting for the full gateway catalog, and listing saved model providers reads only the selected accounts from the gateway. Add Models becomes available once the catalog loads.
- 54855ff: The Models settings page no longer calls `GET /models`, on load or after a save. It reads Auto routing tiers and context limits from the provider list, or from the gateway catalog when no TrueFoundry models are selected. In TrueFoundry mode, saving or removing models no longer lists the providers again, so it doesn't wait for a second gateway read.
- Updated dependencies [54855ff]
  - @truefoundry/trueforge-core@0.191.0-rc.3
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

- 00b2228: Failed artifact uploads and downloads in the sandbox are now logged, and every object store failure is logged with `Object store error`.
- Updated dependencies [00b2228]
  - @truefoundry/trueforge-core@0.191.0-rc.2

## 0.191.0-rc.1

### Patch Changes

- 2b30517: Add `DELETE /api/v1/artifacts/{artifact_id}` to delete an artifact with its versions, stored files and access grants. Only the artifact's creator or a manager may delete it. `IObjectStore` gains `deleteObjects`.
- 3694e62: `push_artifact` tells the Agent that a new artifact is private until the user shares it. The artifacts instruction and all artifact tool descriptions are shorter and drop their examples.
- 3e73d20: Prefetch session artifacts when opening session details and show the Artifacts control with a count only when the session has artifacts.
- 411dfbb: Maximize and minimize the file preview instantly, without the clip-path animation that made it jitter.
- 9a831a4: Open the session artifacts panel and refresh its listing when an artifact is saved during a live turn.
- 1fc6d04: The preload tooltip on agent config chips no longer blocks clicks on the preload toggle near the bottom of the window.
- 94ec84b: Right-align and narrow the Artifacts table actions column so row menus sit on the table edge.
- e58ce56: The artifacts listing table shows a Created by column after Updated.
- ff7e879: Agents Registry: merge session count with the 30d sparkline (No data empty state), widen Configuration/Sessions columns, bottom-align tooltips, open Output files in preview like artifacts, and lighten the Artifact badge weight.
- cd06730: Upgrade the Daytona sandbox SDK (`@daytona/sdk`) to 0.240.0 and align its OpenTelemetry and AWS S3 dependencies with it. Daytona now shares the server's OpenTelemetry API instance, so its traces and metrics use the same meter and tracer, and the S3 client satisfies the peer range of `@aws-sdk/lib-storage`.
- 968bcec: Hide the artifact Download control without read access, fetch artifact permissions for a whole list in one request, and drop the static "Created by me" heading from the attach-artifacts popup.
- 2ea8b7f: Add artifact sharing: an artifact access server port (viewer, editor and manager roles) with a role-assignments adapter, and a share popover with a copyable link and a role menu. Share is available from the artifacts table, the preview header and the session artifacts list, and a dedicated share route opens shared previews maximized.
- 097e6fa: Add a `secondary` Badge variant for soft chips (same look as role Tags).
- b25f014: Channels: `status` moves from the Slack manifest to the channel, and the Slack manifest gains `self_subscribe` (default `false`), which subscribes to responses on threads started by the agent.
- 7765979: Expand inline chat preview cards to all sandbox file types and folder artifact entry files, polish save/artifact controls and source thumbnails, and support side preview in session details.
- c1c6775: Show agent icon and name under the chat title in the history hover tip; place Agents, Schedules, schedule task, and agents-registry name tooltips below and text-anchored.
- c3e7ebd: Code Mode approvals are always on: a script that calls an approval-gated tool waits for the user's decision instead of being refused. The `CODE_MODE_APPROVALS_ENABLED` flag is removed, and `Sandbox` no longer takes `codeModeApprovalsEnabled`.
- 1832e77: The attach-artifacts picker shows each artifact's creator from createdBySubject instead of a static "You".
- 6e13ef7: Add Delete to the Artifacts page row menu, shown to artifact managers. It asks for confirmation, then removes the artifact and its files. `ArtifactServer` gains `deleteArtifact`.

  Artifact preview, folder list and deep-link errors now show the API's own message instead of fixed access and not-found copy.

- 2fb301d: Security: refresh engine.io-client to 6.6.9 (via @daytona/sdk), which pulls ws >= 8.23.0 and fixes a High advisory.
- 595b611: Model calls to non-TrueFoundry providers now carry `x-tfg-session-id`, `x-tfg-turn-id`, `x-tfg-thread-id` and, for saved agents, `x-tfg-agent-id`, so a gateway can group a session's calls and tell sub-agent calls apart. The headers are taken from the call's `tfg.*` tags; other tags, including the agent name, are not sent as headers. TrueFoundry calls are unchanged and keep getting the ids in `x-tfy-metadata`.
- 0a034f9: Simplify Agents Library metrics: show Total Spend with details on hover, and a 30d sessions sparkline instead of the cost graph.
- fcd9c55: Refuse to run a resumed MCP tool call when its server or tool now resolves to a different destination than the one it was recorded for.
- 5bab387: Clear stored MCP OAuth tokens and pending authorizations when an MCP server's URL changes or it stops using DCR. When it stops using DCR, its registered OAuth client is removed too. Previously, switching a DCR server to header or no-auth kept users' tokens and client, so a later switch back to DCR at a new URL could send the old token to that URL.
- cd8bfff: Add a separate Postgres statement timeout for migrations (`POSTGRES_MIGRATION_STATEMENT_TIMEOUT_MS`, default 60000) so migration and app pool query timeouts can be configured independently.
- 07a31e3: The CLI's unsupported-Node check works again: `engines.node` is written as a full version (`>=24.0.0`), which the check can read.
- fc3c7da: Exit with a clear message when the Node version is below `engines.node`, instead of crashing (a bare segfault on Node 22.13).
- 2602547: Security: bump `hono` to 4.13.16, `vite` to 6.4.6 and `ws` to 8.23.3 (npm-security dependency group).
- Start the 0.191.0 release candidate line.
- cd06730: Require Node.js 24 or newer (`engines.node` is now `>=24`). Container images and CI already run on Node 24.
- 0c0a6df: Reopen the session artifacts panel when a retried turn saves a new artifact, including after the last assistant remounts, without opening it for older history or for the same save remounting after a live run. Sessions detail header and drawer now use Outputs without a count badge, matching the chat panel label.
- d249012: Revert the tenant `models.names` setting added in #1685.
- a011d4d: Shorten the schedule action label to "Run", keep New Chat unselected while the collapsed Chat History flyout is open, add TanStack column resizing to shared list tables, and use a dark-mode gradient border on selected sidebar items.
- 097e6fa: Hide save on already-saved chat artifact previews, show an Artifact badge instead, and shorten the sandbox save prompt.
- 4711fb6: Show sandbox-generated files in an Output section above Saved artifacts in the session panel. Each section sizes to its content up to half the panel height, then scrolls with a down arrow.
- 97762af: Sessions artifacts drawer lists sandbox Outputs like the chat panel, with accordion containers for Outputs and Saved artifacts, and opens output files in the drawer preview.
- 7e98477: Add agent channels: people who can manage an agent can connect a Slack app to it through `/api/v1/channels` (create, list, get, update, delete, with credentials redacted on read). Deleting an agent deletes its channels.
- 20c5b65: Slack channels post: every turn of an agent with a Slack channel gets channel tools, including `list_destinations` and `start_thread` to start a new thread that the session then follows. The Slack app needs the `channels:read` and `groups:read` scopes to list where it can post.
- 8efa1fc: Slack channels reply: a turn started from Slack gets channel tools to reply in, react to and read the Slack threads its session follows.
- e373bb9: Slack channels start agent turns: an @mention or direct message runs the bound agent in a new session subscribed to the Slack thread, and replies in a thread the session is subscribed to continue it. A new message cancels the session's running turn.
- d60af65: Slack channels receive events: `POST /api/v1/webhooks/slack` verifies and classifies @mentions, direct messages and thread replies for the channel's Slack app (no agent turn yet). The Slack manifest gains `team_id`, checked with Slack together with the app and bot token when saved, and `continues_conversation` to keep answering a thread without another mention.
- 7ed4ca4: Fix the new chat title not appearing in the sidebar when the user opens another chat, opens Settings or Sessions, or starts a new chat while the first turn is still running.
- 26aaa41: Persist TrueFoundry tenant model selection in `model_provider` rows via `/api/v1/settings/model-providers` and expose gateway models via `GET /api/v1/catalogs/model-providers`. With no stored selection, `GET /api/v1/settings/model-providers` returns an empty list while every gateway model stays accessible. Selected models the gateway no longer offers are listed in `unavailable_models` beside `manifest`.
- 26aaa41: In TrueFoundry mode, Settings > Models lets an admin choose which gateway models TrueForge may use. `+ Add Models` opens an account and model picker, and each row has a remove button with a confirmation. Selected models the gateway no longer lists show "Unavailable in TrueFoundry" and can still be removed. Auto is configured on the same provider-grouped rows, with the Use-in-Auto switch and tier columns. When no allow-list is stored, every gateway model stays reachable and Auto can be turned on from that full catalog. Saving an empty picker selection asks before clearing the allow-list. A catalog load failure no longer opens the standalone provider editor, and model-load errors stay visible if Auto settings also fail.
- cd06730: Upgrade `@sentry/node` to 11.23.0 so it works with the OpenTelemetry 1.10 API that the server now pins. `@sentry/node` 10.x pulled in OpenTelemetry SDK 2.x packages whose peer range excludes `@opentelemetry/api` 1.10, which could leave Sentry's tracing setup inactive.
- Updated dependencies [2b30517]
- Updated dependencies [7d08b4d]
- Updated dependencies [3694e62]
- Updated dependencies [cd06730]
- Updated dependencies [b25f014]
- Updated dependencies [c3e7ebd]
- Updated dependencies [2fb301d]
- Updated dependencies [595b611]
- Updated dependencies [fcd9c55]
- Updated dependencies [2602547]
- Updated dependencies
- Updated dependencies [cd06730]
- Updated dependencies [b7efa62]
- Updated dependencies [d249012]
- Updated dependencies [7e98477]
- Updated dependencies [20c5b65]
- Updated dependencies [8efa1fc]
- Updated dependencies [d60af65]
- Updated dependencies [26aaa41]
  - @truefoundry/trueforge-core@0.191.0-rc.1
  - @truefoundry/trueforge-sdk@0.191.0-rc.1

## 0.190.0

### Patch Changes

- 8b11400: Store session shares as resource role grants (`resource_type`, `resource_id`, `role`) in `access_control`; tenant-wide shares are stored as a `user` grant on `*`. Session grants no longer include `granted_by_subject`.
- 68978fb: Breaking: `POST /api/internal/list-permissions` changed its request and response shapes. Requests now send `resources: [{ resource_type, resource_ids }]` instead of a single top-level `resource_type` and `resource_ids`, and responses return `data` as an array with one `{ type, permissions }` entry per requested type instead of a single object, with per-type actions for sessions and artifacts. Direct callers of the internal SDK `listPermissions` method must update their requests and response handling.
- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 7953662: Set `canonical_model` on model-catalog presets that were missing it so Auto routing can resolve provider-neutral ids.
- 35958e3: Open the clicked MCP server from agent config chips instead of always selecting the first mounted server.
- d3cb9f3: Let users drag a divider to resize Agent Config beside the chat pane.
- 62148d9: Enforce the tenant agent create permission on `POST /agents`.
- 412ee3d: Keep an existing MCP connector's tool and approval policy when another connector or skill is toggled in the draft composer.
- 7af1f77: Add a refresh button to the Agent Details tab bar that reloads the sessions list on the Sessions tab.
- 2ec802b: Show the wall-clock time of each Agent steps group on the right of its header.
- 8973d91: Replace the maximize icon on chat artifact cards with a save icon that asks the agent to push that sandbox path as a new artifact.
- c49373d: Add an Artifacts switch to agent runtime config and a New Chat Artifacts toggle that remembers when the user turns it off.
- 13bc4e5: Open Artifacts page previews in a large side drawer instead of a resizable split pane, and lay out the artifacts list like Agents and Schedules (full-bleed table on card background).
- 5ee1b1d: Add `config.artifacts.enabled` to the agent spec (default `false`, requires the sandbox); when on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`. Capabilities report artifacts as `disabled` when the feature flag is on but no sandbox is available.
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
- 2eff0f7: Make incoming HTTP request header size configurable via `MAX_HTTP_HEADER_SIZE_BYTES`, passed to the Node HTTP(S) server `maxHeaderSize` option. When unset, Node's own limit applies (16 KB unless `--max-http-header-size` is set).
- 23caeb8: Stop alerting on control loop failures the server already reports (its 5xx responses and database connection errors); the controller still logs them and alerts on the rest.
- 9a8a7eb: Show the Created by username tooltip below the label so it no longer blocks clicks on the agent name in the Agents Registry.
- 38d50e2: Add column sorting to the Artifacts, Environments, Schedules, and Agents list tables through a shared `DataTable` built on TanStack Table. Clicking a sortable header cycles ascending, descending, then unsorted, reordering only the rows already loaded on the current page.
- c67b6e4: Emit resolved MCP tool info for deferred `call_tool` invocations on their finish stream delta and persist the resolved tool info on the final `model.message` event.
- ed57ff1: Match deny reason input height and radius to the submit button in tool approval.
- d4f704f: Clarify the locked-environment hint once a chat has started.
- 0ca37fc: Drop chat history title hover scroll, and give the session artifacts column a full-height left edge.
- decb216: Accept optional `metadata` on `POST /api/internal/sessions/get-or-create-by-external-id`. It is applied only when the session is created and ignored when the session already exists, so callers no longer need a follow-up `PATCH /api/v1/sessions/{id}`.
- 257315f: Keep composer draft text when switching between Assistant and a saved agent.
- 99b108d: Convert very large pasted text in the composer into a text attachment with a paste icon. Clicking a pasted-text attachment chip opens it in the file preview panel.
- 19149ac: Return users to the page they opened after login.
- d4eb3c4: Reload MCP connector auth and tools after Connect Now instead of reusing a cached unauthenticated connector.
- 3e208c4: New chats with a sandbox send `config.artifacts.enabled: true` when artifacts are enabled for the tenant.
- 53e8b53: Security: refresh body-parser, cross-spawn, follow-redirects, node-forge and tar in the lockfile (pnpm up) and bump the direct ws dependency, fixing Critical/High advisories in the server image.
- f174912: Split the object store from artifacts in server config. `S3_CONFIG` becomes `OBJECT_STORE_SETTINGS`, a JSON object with `type` and `uri` (`s3://<bucket>[/<prefix>]`; the prefix defaults to `trueforge`). `ARTIFACTS` becomes `ARTIFACTS_ENABLED` and `ARTIFACTS_TENANT_ALLOWLIST`; the per-version limits are fixed at 25 files and 25 MB.
- c2cd435: Open the cloned agent after a successful Clone.
- e126450: Auto model routing now works in open source mode. Configure a decision model under Settings → Models, then choose the models Auto may pick from.
- b896c81: Tool calls covered by an approval policy now clear from their own user.tool_approval events instead of the client matching the policy against pending calls. A call that already has a result is no longer shown as waiting for approval.
- 0df0369: Capture PostHog web vitals
- 0b0a4d3: Keep chat readable beside a file preview by clamping preview width to different floors when the session artifacts list is open or closed.
- f0125fc: Render successful `push_artifact` tool results in chat as a sandbox-like file chip/thumbnail that opens the shared artifact FilePreview, instead of raw tool JSON.
- 00021b5: Pin the draft model Reasoning effort menu to the bottom of the model popover so it stays on screen instead of overflowing past the viewport.
- 3e208c4: Start the 0.190.0 release candidate line.
- abdb45c: Built-in tool calls saved before server names were added are left as they are. The server no longer rewrites them when it starts.
- a1788dc: Replace deprecated `prom-client` (and `@hono/prometheus`, which peer-depends on it) with `@prometheus-io/client`.
- d3e5d8e: Show the running loader after a paused turn is resumed.
- cae6c86: Add a Reload button in the session details header so users can refetch events, timeline, and metrics without a full page refresh.
- 5e993f9: Mark timed-out sandbox calls and other tool results with error payloads as failed in the agent step UI.
- fdc4979: Add a full-screen view for the Task field in the New and Edit Schedule drawer so longer task text is easier to read and edit.
- 848fe0b: Keep the session timeline mounted and scroll position intact when reloading a running turn.
- 506e5d0: Add an Artifacts control on the sessions detail header (with icon-only Share) that opens a drawer listing that session's artifacts beside a file preview.
- 8431dd8: Show a draft or saved badge on the session share screen.
- d65a7ec: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.
- abdb45c: `server_name` on built-in tool info is optional, so tool calls saved before it was added still validate. New tool calls always include it.
- 6cc7e81: Built-in tool calls now always include the name of the server that provides them.
- 1e4d522: Add `models.names` to the tenant settings API so admins can save a list of model names. Saving the list does not change model selection for Auto, agents, or chats.
- 32218a0: Align success and error toast status icons with the title on one centered row.
- a0d68aa: Tool info accepts `trueforge-system` as an alias of `truefoundry-system` for built-in tools. The server continues emitting `truefoundry-system`, and the UI runtime treats both as the same type.
- 545aa59: On HTTP 401 the UI now pauses API calls, renews the session once via `POST /api/v1/auth/refresh` (shared across tabs), and retries the failed request; it redirects to login only when renewal fails. In TrueFoundry mode the server renews the session through ServiceFoundry; set `TRUEFOUNDRY_CLIENT_IP_HEADER` to match ServiceFoundry's `CLIENT_IP_HEADER` when it is not `CF-Connecting-IP`.
- 5cb8985: Render unlabeled triple-backtick fences as code blocks (with copy) in agent instructions and chat, instead of treating missing language tags as inline code.
- f368cf0: Add the `update_artifact` tool to rename an artifact, returning it like the update artifact API. `push_artifact` now takes a file or directory `path` (`entry_point` is optional for a single file) and no longer returns a URL. The artifacts instructions tell the Agent to pull earlier work before editing it and to push files only when the user asks to save, keep, share, publish or export them, or to change an artifact, in any words (the user need not say "artifact"); a rename renames both the artifact and the file it names. A push path containing a symlink is rejected.
- 343deb4: Let users vertically resize the message edit prompt box so long prompts are easier to review before Save & Rerun.
- 51819c5: Require the secret again when a model provider or MCP server URL changes, and clear user OAuth tokens on every MCP URL change.
- 812e1dc: Enforce an agent's `sandbox.file_downloads` setting on the sandbox file download endpoint.
- 0094f48: Preview sandbox SVG files in a script-free sandboxed iframe (srcdoc) instead of an app-origin image/svg+xml object URL.
- 36c73f4: Local sandbox commands drop caller-supplied loader and shell startup env vars (LD__, DYLD__, BASH_ENV, ENV, SHELLOPTS, PS4) before the SRT wrapper starts.
- ad15ceb: Sandbox venv creation no longer bootstraps pip on the host; pip is installed inside the sandbox so venv startup code cannot run outside SRT. ensureVenv re-runs ensurepip when `.venv/bin/pip` is missing, and uses `ensurepip --default-pip` so the unversioned `pip` launcher exists for the pydantic install step.
- 55e7aa2: Clear saved draft agent preferences on logout so a different account on the same browser does not inherit another user's connector and tool-approval settings.
- 126ed8e: Close the request-owned MCP connection after `GET /api/v1/mcp-servers/{name}/tools`, so legacy SSE streams no longer outlive the request.
- f4c1494: Reject MCP tool names that start with `@` so they cannot be confused with tool selectors such as `@all`.
- c447448: Keep existing memory opt-outs when the memory configuration migration runs.
- 7cafbb9: Stop a late successful session lookup from opening a shared session after the user starts New Chat.
- 8958228: Reject the shipped placeholder TrueForge API key when STANDALONE=false.
- 1b6f75d: Ignore oversized `sandbox_artifacts` fences (> 8 KiB) so malformed input cannot trigger quadratic parsing in the browser.
- 3655f69: Sanitize PostgreSQL JSON writes containing lone UTF-16 surrogates or NUL characters so turn persistence no longer fails.
- Updated dependencies [8b11400]
- Updated dependencies [68978fb]
- Updated dependencies [fd02f31]
- Updated dependencies [5ee1b1d]
- Updated dependencies [563706b]
- Updated dependencies [048903e]
- Updated dependencies [d5bdd12]
- Updated dependencies [dff0eec]
- Updated dependencies [024d5f4]
- Updated dependencies [c67b6e4]
- Updated dependencies [decb216]
- Updated dependencies [899fc38]
- Updated dependencies [53e8b53]
- Updated dependencies [e126450]
- Updated dependencies [e126450]
- Updated dependencies [3368627]
- Updated dependencies [c6d548d]
- Updated dependencies [3e208c4]
- Updated dependencies [1105244]
- Updated dependencies [abdb45c]
- Updated dependencies [6cc7e81]
- Updated dependencies [1e4d522]
- Updated dependencies [a0d68aa]
- Updated dependencies [f368cf0]
- Updated dependencies [c5ed857]
  - @truefoundry/trueforge-sdk@0.190.0
  - @truefoundry/trueforge-core@0.190.0

## 0.190.0-rc.1

### Patch Changes

- 8b11400: Store session shares as resource role grants (`resource_type`, `resource_id`, `role`) in `access_control`; tenant-wide shares are stored as a `user` grant on `*`. Session grants no longer include `granted_by_subject`.
- 68978fb: Breaking: `POST /api/internal/list-permissions` changed its request and response shapes. Requests now send `resources: [{ resource_type, resource_ids }]` instead of a single top-level `resource_type` and `resource_ids`, and responses return `data` as an array with one `{ type, permissions }` entry per requested type instead of a single object, with per-type actions for sessions and artifacts. Direct callers of the internal SDK `listPermissions` method must update their requests and response handling.
- fd02f31: Add access-control store reads and writes for role grants and `getOwnedIds` on the artifact store. `POST /api/internal/list-permissions` now takes `resources` and returns one `{ type, permissions }` per type, adds `artifact` resources (`READ`, `WRITE`, `MANAGE`), and resolves access shared through role grants, including artifact grants to the caller's teams and virtual account. Sessions report `USE` to their owner and to anyone they are shared with. Add `GET /api/v1/role-assignments` to list who holds a role on an artifact, and `POST /api/v1/role-assignments` to grant and revoke artifact roles; granting a role to the artifact creator is rejected. Artifact get, files, update and listing (API and agent tools) honour granted roles, so editors' agents can push versions to shared artifacts; artifacts the caller cannot read return 404 / "Artifact not found".
- 7953662: Set `canonical_model` on model-catalog presets that were missing it so Auto routing can resolve provider-neutral ids.
- 35958e3: Open the clicked MCP server from agent config chips instead of always selecting the first mounted server.
- d3cb9f3: Let users drag a divider to resize Agent Config beside the chat pane.
- 62148d9: Enforce the tenant agent create permission on `POST /agents`.
- 412ee3d: Keep an existing MCP connector's tool and approval policy when another connector or skill is toggled in the draft composer.
- 7af1f77: Add a refresh button to the Agent Details tab bar that reloads the sessions list on the Sessions tab.
- 2ec802b: Show the wall-clock time of each Agent steps group on the right of its header.
- 8973d91: Replace the maximize icon on chat artifact cards with a save icon that asks the agent to push that sandbox path as a new artifact.
- c49373d: Add an Artifacts switch to agent runtime config and a New Chat Artifacts toggle that remembers when the user turns it off.
- 13bc4e5: Open Artifacts page previews in a large side drawer instead of a resizable split pane, and lay out the artifacts list like Agents and Schedules (full-bleed table on card background).
- 5ee1b1d: Add `config.artifacts.enabled` to the agent spec (default `false`, requires the sandbox); when on, the agent gets `push_artifact`, `pull_artifact` and `list_artifacts`. Capabilities report artifacts as `disabled` when the feature flag is on but no sandbox is available.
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
- 2eff0f7: Make incoming HTTP request header size configurable via `MAX_HTTP_HEADER_SIZE_BYTES`, passed to the Node HTTP(S) server `maxHeaderSize` option. When unset, Node's own limit applies (16 KB unless `--max-http-header-size` is set).
- 23caeb8: Stop alerting on control loop failures the server already reports (its 5xx responses and database connection errors); the controller still logs them and alerts on the rest.
- 9a8a7eb: Show the Created by username tooltip below the label so it no longer blocks clicks on the agent name in the Agents Registry.
- 38d50e2: Add column sorting to the Artifacts, Environments, Schedules, and Agents list tables through a shared `DataTable` built on TanStack Table. Clicking a sortable header cycles ascending, descending, then unsorted, reordering only the rows already loaded on the current page.
- c67b6e4: Emit resolved MCP tool info for deferred `call_tool` invocations on their finish stream delta and persist the resolved tool info on the final `model.message` event.
- ed57ff1: Match deny reason input height and radius to the submit button in tool approval.
- d4f704f: Clarify the locked-environment hint once a chat has started.
- 0ca37fc: Drop chat history title hover scroll, and give the session artifacts column a full-height left edge.
- decb216: Accept optional `metadata` on `POST /api/internal/sessions/get-or-create-by-external-id`. It is applied only when the session is created and ignored when the session already exists, so callers no longer need a follow-up `PATCH /api/v1/sessions/{id}`.
- 257315f: Keep composer draft text when switching between Assistant and a saved agent.
- 99b108d: Convert very large pasted text in the composer into a text attachment with a paste icon. Clicking a pasted-text attachment chip opens it in the file preview panel.
- 19149ac: Return users to the page they opened after login.
- d4eb3c4: Reload MCP connector auth and tools after Connect Now instead of reusing a cached unauthenticated connector.
- 3e208c4: New chats with a sandbox send `config.artifacts.enabled: true` when artifacts are enabled for the tenant.
- 53e8b53: Security: refresh body-parser, cross-spawn, follow-redirects, node-forge and tar in the lockfile (pnpm up) and bump the direct ws dependency, fixing Critical/High advisories in the server image.
- f174912: Split the object store from artifacts in server config. `S3_CONFIG` becomes `OBJECT_STORE_SETTINGS`, a JSON object with `type` and `uri` (`s3://<bucket>[/<prefix>]`; the prefix defaults to `trueforge`). `ARTIFACTS` becomes `ARTIFACTS_ENABLED` and `ARTIFACTS_TENANT_ALLOWLIST`; the per-version limits are fixed at 25 files and 25 MB.
- c2cd435: Open the cloned agent after a successful Clone.
- e126450: Auto model routing now works in open source mode. Configure a decision model under Settings → Models, then choose the models Auto may pick from.
- b896c81: Tool calls covered by an approval policy now clear from their own user.tool_approval events instead of the client matching the policy against pending calls. A call that already has a result is no longer shown as waiting for approval.
- 0df0369: Capture PostHog web vitals
- 0b0a4d3: Keep chat readable beside a file preview by clamping preview width to different floors when the session artifacts list is open or closed.
- f0125fc: Render successful `push_artifact` tool results in chat as a sandbox-like file chip/thumbnail that opens the shared artifact FilePreview, instead of raw tool JSON.
- 00021b5: Pin the draft model Reasoning effort menu to the bottom of the model popover so it stays on screen instead of overflowing past the viewport.
- Start the 0.190.0 release candidate line.
- abdb45c: Built-in tool calls saved before server names were added are left as they are. The server no longer rewrites them when it starts.
- a1788dc: Replace deprecated `prom-client` (and `@hono/prometheus`, which peer-depends on it) with `@prometheus-io/client`.
- d3e5d8e: Show the running loader after a paused turn is resumed.
- cae6c86: Add a Reload button in the session details header so users can refetch events, timeline, and metrics without a full page refresh.
- 5e993f9: Mark timed-out sandbox calls and other tool results with error payloads as failed in the agent step UI.
- fdc4979: Add a full-screen view for the Task field in the New and Edit Schedule drawer so longer task text is easier to read and edit.
- 848fe0b: Keep the session timeline mounted and scroll position intact when reloading a running turn.
- 506e5d0: Add an Artifacts control on the sessions detail header (with icon-only Share) that opens a drawer listing that session's artifacts beside a file preview.
- 8431dd8: Show a draft or saved badge on the session share screen.
- d65a7ec: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.
- abdb45c: `server_name` on built-in tool info is optional, so tool calls saved before it was added still validate. New tool calls always include it.
- 6cc7e81: Built-in tool calls now always include the name of the server that provides them.
- 1e4d522: Add `models.names` to the tenant settings API so admins can save a list of model names. Saving the list does not change model selection for Auto, agents, or chats.
- 32218a0: Align success and error toast status icons with the title on one centered row.
- a0d68aa: Tool info accepts `trueforge-system` as an alias of `truefoundry-system` for built-in tools. The server continues emitting `truefoundry-system`, and the UI runtime treats both as the same type.
- 545aa59: On HTTP 401 the UI now pauses API calls, renews the session once via `POST /api/v1/auth/refresh` (shared across tabs), and retries the failed request; it redirects to login only when renewal fails. In TrueFoundry mode the server renews the session through ServiceFoundry; set `TRUEFOUNDRY_CLIENT_IP_HEADER` to match ServiceFoundry's `CLIENT_IP_HEADER` when it is not `CF-Connecting-IP`.
- 5cb8985: Render unlabeled triple-backtick fences as code blocks (with copy) in agent instructions and chat, instead of treating missing language tags as inline code.
- f368cf0: Add the `update_artifact` tool to rename an artifact, returning it like the update artifact API. `push_artifact` now takes a file or directory `path` (`entry_point` is optional for a single file) and no longer returns a URL. The artifacts instructions tell the Agent to pull earlier work before editing it and to push files only when the user asks to save, keep, share, publish or export them, or to change an artifact, in any words (the user need not say "artifact"); a rename renames both the artifact and the file it names. A push path containing a symlink is rejected.
- 343deb4: Let users vertically resize the message edit prompt box so long prompts are easier to review before Save & Rerun.
- 51819c5: Require the secret again when a model provider or MCP server URL changes, and clear user OAuth tokens on every MCP URL change.
- 812e1dc: Enforce an agent's `sandbox.file_downloads` setting on the sandbox file download endpoint.
- 0094f48: Preview sandbox SVG files in a script-free sandboxed iframe (srcdoc) instead of an app-origin image/svg+xml object URL.
- 36c73f4: Local sandbox commands drop caller-supplied loader and shell startup env vars (LD__, DYLD__, BASH_ENV, ENV, SHELLOPTS, PS4) before the SRT wrapper starts.
- ad15ceb: Sandbox venv creation no longer bootstraps pip on the host; pip is installed inside the sandbox so venv startup code cannot run outside SRT. ensureVenv re-runs ensurepip when `.venv/bin/pip` is missing, and uses `ensurepip --default-pip` so the unversioned `pip` launcher exists for the pydantic install step.
- 55e7aa2: Clear saved draft agent preferences on logout so a different account on the same browser does not inherit another user's connector and tool-approval settings.
- 126ed8e: Close the request-owned MCP connection after `GET /api/v1/mcp-servers/{name}/tools`, so legacy SSE streams no longer outlive the request.
- f4c1494: Reject MCP tool names that start with `@` so they cannot be confused with tool selectors such as `@all`.
- c447448: Keep existing memory opt-outs when the memory configuration migration runs.
- 7cafbb9: Stop a late successful session lookup from opening a shared session after the user starts New Chat.
- 8958228: Reject the shipped placeholder TrueForge API key when STANDALONE=false.
- 1b6f75d: Ignore oversized `sandbox_artifacts` fences (> 8 KiB) so malformed input cannot trigger quadratic parsing in the browser.
- 3655f69: Sanitize PostgreSQL JSON writes containing lone UTF-16 surrogates or NUL characters so turn persistence no longer fails.
- Updated dependencies [8b11400]
- Updated dependencies [68978fb]
- Updated dependencies [fd02f31]
- Updated dependencies [5ee1b1d]
- Updated dependencies [563706b]
- Updated dependencies [048903e]
- Updated dependencies [d5bdd12]
- Updated dependencies [dff0eec]
- Updated dependencies [024d5f4]
- Updated dependencies [c67b6e4]
- Updated dependencies [decb216]
- Updated dependencies [899fc38]
- Updated dependencies [53e8b53]
- Updated dependencies [e126450]
- Updated dependencies [e126450]
- Updated dependencies [3368627]
- Updated dependencies [c6d548d]
- Updated dependencies
- Updated dependencies [1105244]
- Updated dependencies [abdb45c]
- Updated dependencies [6cc7e81]
- Updated dependencies [1e4d522]
- Updated dependencies [a0d68aa]
- Updated dependencies [f368cf0]
- Updated dependencies [c5ed857]
  - @truefoundry/trueforge-sdk@0.190.0-rc.1
  - @truefoundry/trueforge-core@0.190.0-rc.1

## 0.189.0

### Patch Changes

- 28abc85: Animate the Agent Config pane narrower while the session artifacts column is open.
- 28abc85: Open folder artifacts on their entry file, with the file list beside it, and expand a folder in the session card to preview its entry file. Show an access message when an artifact or its files are refused (403) and a not-found message on 404, instead of a generic failure. Show artifact size in the Artifacts table, drop its Created by column, and show file modified times in the folder tree. Renaming an artifact keeps its cached file listings. `Artifact.filesMetadata.sizeBytes` and `entryPoint` are no longer nullable, `ArtifactFile` gains `lastModified`, and `ArtifactServer` drops the unsupported `deleteArtifact` and `readArtifactFile` `version`.
- 28abc85: `Artifact` carries `filesMetadata` (`isDir`, `sizeBytes`, `entryPoint`) from the get, list and session list responses, replacing `isDir` and `ArtifactDetail`. `ArtifactServer.getArtifact` resolves an `Artifact`, and `ArtifactServer` gains `listArtifactFiles`. The harness adapter wires get, list files and `readArtifactFile` (by path, defaulting to the entry file). A single-file artifact previews its entry file by extension. A folder artifact previews with its file list beside the open file (hidden when maximized), shows folder and file icons, and has no Download action. The session artifacts card shows a loading skeleton and lists a folder's files as an expandable tree; picking a file previews just that file. Folder listings are cached per artifact version.
- 2e60e78: `push_artifact` records whether an artifact version is a directory (`is_dir`) in its files metadata.
- 0ac38fc: Expose `artifacts` on get-capabilities with the same `status` field as auto model routing. The `ARTIFACTS` env flag reports `enabled` or `not_configured`; `disabled` is reserved for an explicit configuration switch. The UI shows Artifacts chrome when that status is `enabled`.
- 0ac38fc: Remove the `artifactsEnabled` server option. The Artifacts page now shows from `capabilities.artifacts.status`, like Environments.
- eec623d: Hide Share and Delete from the artifact row menu until the API supports them, and rename artifacts through a React Query mutation. The artifact preview URL now derives from `routes.paths.artifacts`, so the separate `paths.artifact` option is removed.
- eec623d: Add an Artifacts page after Environments. The standalone app shows it when `VITE_ENABLE_ARTIFACTS=true`. The list reads `GET /api/v1/artifacts` with name search, and rename calls the update route. Preview, delete, share, and file read stay unwired until those routes exist.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- 2fe8e55: Tenant admins now see an "Auto is available" prompt when Auto is switched off, with a shortcut to the Models settings where it can be configured.
- 4897a60: Auto model routing can only be turned on with a valid candidate model list. New tenants start with it off, the server refuses to turn it on without a valid list, and the settings switch now reveals the list with a Save button that turns Auto on together with the models.
- c58ea9c: Address Auto routing UI feedback: drop the Auto catalog tooltip and agent-config candidates row, show full model names via native title on truncate, keep plain Auto in agent config, and scroll Models from the settings content pane.
- dde5601: Auto mode moves the root thread to a lower category only when the decision model is confident. Routing prompts are configurable through `TRUEFOUNDRY_MODEL_ROUTING`.
- 9df2f4f: Decision-model calls now carry the server-generated `tfg.session_id`, `tfg.turn_id`, and `tfg.agent_id`. Names and caller request metadata stay off those calls, because the classifier is shared across tenants.
- a881926: `pnpm dev` no longer applies Postgres migrations on startup; run `pnpm migrate` explicitly. Production startup continues to apply Postgres migrations automatically.
- fc563ab: Fix New Chat staying stuck on "Loading environment…" after switching from a session, so pasted or typed messages can submit again.
- c2bc46b: Add `GET /api/v1/artifacts/{artifact_id}`, which returns the artifact, and `GET /api/v1/artifacts/{artifact_id}/files?path=`, which lists one directory of the latest version with `path`, `is_dir`, `s3_url` (short-lived download URL), `size_bytes` and `last_modified` (the last two null for directories). The list, session list, get and update artifact APIs now all return the same `Artifact` with `files_metadata` (`is_dir`, `size_bytes`, `entry_point`) from the latest version; the update API no longer returns `UpdatedArtifact`. Artifacts now store their latest version's files metadata (replacing `latest_entry_point`, backfilled by a migration), and `is_dir` defaults to false when missing. `S3_CONFIG` credentials now also need `s3:GetObject`.
- d70b058: Opening a saved chat no longer rewrites its model when that model has left the catalog. Send stays disabled until another model is chosen.
- 7b47961: Add the `list_artifacts` tool: lists artifacts the Agent can pull, most recently updated first, one page at a time, with their files metadata.
- 6ccb30d: Render closed `mermaid` code blocks in chat markdown as diagrams with light/dark themes, zoom (25%–600%) from the bottom-right corner, source/preview toggle, copy, SVG download, and maximize. While a mermaid block is still streaming it stays as highlighted code. In dark mode, diagrams use a single grey (`#343439`) for every entity across all chart types (flowchart, Gantt, pie, gitGraph, sequence, state, and others), inline `classDef`/`style`/`linkStyle` colours from model output are rewritten to that grey, and diagrams are centred in the markdown preview.
- 1c9023f: Add copy (Markdown, CSV, TSV) and CSV download controls to tables in agent chat output.
- b2ca283: MCP servers still expose a way to turn off tool approvals in the editor when the tool list fails to load.
- 0c6df37: Reload MCP connector auth and tools after Connect Now instead of reusing a cached unauthenticated connector.
- cd82304: Enable model routing for every tenant with `all_tenants: "on"` in `TRUEFOUNDRY_MODEL_ROUTING`. A tenant entry of `enabled: "off"` still excludes that tenant. Omitting `all_tenants` keeps the per-tenant allowlist. Optional `decision_model.base_url` calls that endpoint with `api_key` and does not contact ServiceFoundry.
- aeec044: Pin onboarding step footers while the body scrolls, keep the card scrollbar on the right edge, and scroll Advanced custom endpoint into view when it opens.
- 75fcf50: Make the MCP tool-approval denial reason optional so Deny can be submitted without entering text, while still allowing an optional reason to steer the agent. Show composer send blocked reasons (for example Preparing sandbox) with the shared Tooltip component instead of the native title tooltip.
- 213e9ae: Replace the composer's attach button and Tools pill with a single plus (+) menu offering Add Files or photos, Connectors (with the built-in TrueForge and Web search toggles), Skills, and Environment, and show selected connectors, skills, and enabled built-in tools as chips beside it. The New Agent composer uses the same plus button. When Add Files is the only action, the build-agent composer shows a paperclip that opens the file picker directly instead of a menu. Compact layouts open the menu as a bottom sheet with drill-down sections. Arrow keys stay inside the nested composer panels, and the environment picker refetches each time it opens.
- d73e56e: Add the `pull_artifact` tool: downloads the latest files of an artifact into the sandbox from S3 with presigned URLs passed only through the exec env, into a fresh `artifacts/downloads/{artifact_id}/{pull_id}` directory.
- aa8caec: Add the `push_artifact` tool (per-tenant `ARTIFACTS` setting; needs `S3_CONFIG`, non-standalone only): checks a sandbox directory against the limits, uploads it to S3 from the sandbox with presigned URLs, verifies it and records a new artifact version.
- c8c0e54: Add the `push_artifact` tool (per-tenant `ARTIFACTS` setting; needs `S3_CONFIG`, non-standalone only): checks a sandbox directory against the limits, uploads it to S3 from the sandbox with presigned URLs, verifies it and records a new artifact version.
- 7bd6886: Start the 0.189.0 release candidate line.
- e15b095: Rename the `not_configured` status to `not_supported` for `artifacts` and `auto_model_routing` in the get-capabilities response.
- df9c848: Restore the simplified Auto hover tooltip in the model catalog picker.
- d3aff18: Auto routing clusters cover more models (16 to 47) and place them consistently. Each pair of model and effort is in one category, models of a family are listed alike, premium models only serve the categories their price fits, and Sonnet is no longer offered `frontier`. Opus 4.x, GPT-5.x, `gpt-6-sol` and older Sonnet and Gemini Flash models now route.
  Auto needs at least 3 candidate models instead of 4, for saved agents (`model.candidate_models`) and for the tenant's Auto settings (`auto_model_routing.candidate_models`).
- de6dbd4: Auto routing failures are now reported to Sentry: a root thread where routing picked no model, a failed decision-model call, a sub-agent that falls back to the root's model (as a warning), and a resumed auto thread with no saved model.
- 28abc85: Show a session Artifacts card in the chat with type labels, "Show N more", and expandable folder rows for files that share a directory. `ArtifactServer` gains `listSessionArtifacts`. Add an Artifacts button before Share in the chat header, shown once the session has artifacts, to hide or show the session artifacts card. Use the Lucide `image` icon for image artifacts in the session tree and file preview header.
- d75ebc1: Session lists, details, and history are cached through the server query client and never leak across a server swap. Send stays blocked for an unavailable model while skills and connectors load.
- d75ebc1: The share dialog reads access grants through the server query cache. Invite, remove, and permission changes show immediately and roll back if the server rejects them.
- 636ba80: Allow right-click / open-in-new-tab on sidebar links and table entries via real anchors.
- a4befd5: Close the subscribe SSE stream after 5 minutes instead of 10. The turn keeps running.
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- d702da5: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.
- 9dc078a: Tag gateway model calls with `tfg.model_type` (`auto` or `fixed`), the same values as the agent spec's `model.type`. Routing ownership is `autoRouted`.

  Store request and response bodies for global model calls only when `TRUEFOUNDRY_GLOBAL_MODEL_LOGGING_ENABLED` is true.

- e88faf3: Model call metadata carries `tfg.usage_reason` (`session`, `compaction` or `auto_selection`) alongside `tfg.thread_id`; when `metadata` is set it must include both. Replaces the `tfg.compaction` tag. The auto-routing classifier call now keeps `tfg.model_type`, which the decision-call wrapper used to drop.
- ba3fea5: Pin the selected agent at the top of the sidebar history filter after remount, preload the composer Agents list, rename Agent Details Try to Chat, use solid indigo-500 primary buttons in light (gradient only in dark), color Agents Registry sparklines indigo-500, match Agents table row font weight to Schedules, lighten the composer Assistant picker check (indigo-400) with stronger menu elevation, use the chart icon on Agent Details metric cards, set dark sidebar nav active fill to #343439 with zinc-500 border, keep sidebar history unfiltered during Try Agent, and truncate the filtered history heading with a full-name tooltip.
- ea7c43a: Tag UI Sentry events with `service` and `priority` so UI errors are tracked as P1.
- Updated dependencies [2e60e78]
- Updated dependencies [0ac38fc]
- Updated dependencies [65fd8c1]
- Updated dependencies [4897a60]
- Updated dependencies [dde5601]
- Updated dependencies [c2bc46b]
- Updated dependencies [7b47961]
- Updated dependencies [948405d]
- Updated dependencies [d73e56e]
- Updated dependencies [aa8caec]
- Updated dependencies [c8c0e54]
- Updated dependencies [7bd6886]
- Updated dependencies [e15b095]
- Updated dependencies [d3aff18]
- Updated dependencies [de6dbd4]
- Updated dependencies [32eba14]
- Updated dependencies [9dc078a]
- Updated dependencies [e88faf3]
  - @truefoundry/trueforge-core@0.189.0
  - @truefoundry/trueforge-sdk@0.189.0

## 0.189.0-rc.2

### Patch Changes

- 0c6df37: Reload MCP connector auth and tools after Connect Now instead of reusing a cached unauthenticated connector.
- d702da5: Keep Chat heading and history titles blank until the server-derived first-turn title syncs, instead of filling them with a model-name fallback that blocked the update.

## 0.189.0-rc.1

### Patch Changes

- 28abc85: Animate the Agent Config pane narrower while the session artifacts column is open.
- 28abc85: Open folder artifacts on their entry file, with the file list beside it, and expand a folder in the session card to preview its entry file. Show an access message when an artifact or its files are refused (403) and a not-found message on 404, instead of a generic failure. Show artifact size in the Artifacts table, drop its Created by column, and show file modified times in the folder tree. Renaming an artifact keeps its cached file listings. `Artifact.filesMetadata.sizeBytes` and `entryPoint` are no longer nullable, `ArtifactFile` gains `lastModified`, and `ArtifactServer` drops the unsupported `deleteArtifact` and `readArtifactFile` `version`.
- 28abc85: `Artifact` carries `filesMetadata` (`isDir`, `sizeBytes`, `entryPoint`) from the get, list and session list responses, replacing `isDir` and `ArtifactDetail`. `ArtifactServer.getArtifact` resolves an `Artifact`, and `ArtifactServer` gains `listArtifactFiles`. The harness adapter wires get, list files and `readArtifactFile` (by path, defaulting to the entry file). A single-file artifact previews its entry file by extension. A folder artifact previews with its file list beside the open file (hidden when maximized), shows folder and file icons, and has no Download action. The session artifacts card shows a loading skeleton and lists a folder's files as an expandable tree; picking a file previews just that file. Folder listings are cached per artifact version.
- 2e60e78: `push_artifact` records whether an artifact version is a directory (`is_dir`) in its files metadata.
- 0ac38fc: Expose `artifacts` on get-capabilities with the same `status` field as auto model routing. The `ARTIFACTS` env flag reports `enabled` or `not_configured`; `disabled` is reserved for an explicit configuration switch. The UI shows Artifacts chrome when that status is `enabled`.
- 0ac38fc: Remove the `artifactsEnabled` server option. The Artifacts page now shows from `capabilities.artifacts.status`, like Environments.
- eec623d: Hide Share and Delete from the artifact row menu until the API supports them, and rename artifacts through a React Query mutation. The artifact preview URL now derives from `routes.paths.artifacts`, so the separate `paths.artifact` option is removed.
- eec623d: Add an Artifacts page after Environments. The standalone app shows it when `VITE_ENABLE_ARTIFACTS=true`. The list reads `GET /api/v1/artifacts` with name search, and rename calls the update route. Preview, delete, share, and file read stay unwired until those routes exist.
- 65fd8c1: Attach up to 10 existing artifacts to a turn with an `artifact` content part that carries only `artifact_id`. The server checks access and stores the artifact's name; the agent pulls the files with `pull_artifact`.
- 2fe8e55: Tenant admins now see an "Auto is available" prompt when Auto is switched off, with a shortcut to the Models settings where it can be configured.
- 4897a60: Auto model routing can only be turned on with a valid candidate model list. New tenants start with it off, the server refuses to turn it on without a valid list, and the settings switch now reveals the list with a Save button that turns Auto on together with the models.
- c58ea9c: Address Auto routing UI feedback: drop the Auto catalog tooltip and agent-config candidates row, show full model names via native title on truncate, keep plain Auto in agent config, and scroll Models from the settings content pane.
- dde5601: Auto mode moves the root thread to a lower category only when the decision model is confident. Routing prompts are configurable through `TRUEFOUNDRY_MODEL_ROUTING`.
- 9df2f4f: Decision-model calls now carry the server-generated `tfg.session_id`, `tfg.turn_id`, and `tfg.agent_id`. Names and caller request metadata stay off those calls, because the classifier is shared across tenants.
- a881926: `pnpm dev` no longer applies Postgres migrations on startup; run `pnpm migrate` explicitly. Production startup continues to apply Postgres migrations automatically.
- fc563ab: Fix New Chat staying stuck on "Loading environment…" after switching from a session, so pasted or typed messages can submit again.
- c2bc46b: Add `GET /api/v1/artifacts/{artifact_id}`, which returns the artifact, and `GET /api/v1/artifacts/{artifact_id}/files?path=`, which lists one directory of the latest version with `path`, `is_dir`, `s3_url` (short-lived download URL), `size_bytes` and `last_modified` (the last two null for directories). The list, session list, get and update artifact APIs now all return the same `Artifact` with `files_metadata` (`is_dir`, `size_bytes`, `entry_point`) from the latest version; the update API no longer returns `UpdatedArtifact`. Artifacts now store their latest version's files metadata (replacing `latest_entry_point`, backfilled by a migration), and `is_dir` defaults to false when missing. `S3_CONFIG` credentials now also need `s3:GetObject`.
- d70b058: Opening a saved chat no longer rewrites its model when that model has left the catalog. Send stays disabled until another model is chosen.
- 7b47961: Add the `list_artifacts` tool: lists artifacts the Agent can pull, most recently updated first, one page at a time, with their files metadata.
- 6ccb30d: Render closed `mermaid` code blocks in chat markdown as diagrams with light/dark themes, zoom (25%–600%) from the bottom-right corner, source/preview toggle, copy, SVG download, and maximize. While a mermaid block is still streaming it stays as highlighted code. In dark mode, diagrams use a single grey (`#343439`) for every entity across all chart types (flowchart, Gantt, pie, gitGraph, sequence, state, and others), inline `classDef`/`style`/`linkStyle` colours from model output are rewritten to that grey, and diagrams are centred in the markdown preview.
- 1c9023f: Add copy (Markdown, CSV, TSV) and CSV download controls to tables in agent chat output.
- b2ca283: MCP servers still expose a way to turn off tool approvals in the editor when the tool list fails to load.
- cd82304: Enable model routing for every tenant with `all_tenants: "on"` in `TRUEFOUNDRY_MODEL_ROUTING`. A tenant entry of `enabled: "off"` still excludes that tenant. Omitting `all_tenants` keeps the per-tenant allowlist. Optional `decision_model.base_url` calls that endpoint with `api_key` and does not contact ServiceFoundry.
- aeec044: Pin onboarding step footers while the body scrolls, keep the card scrollbar on the right edge, and scroll Advanced custom endpoint into view when it opens.
- 75fcf50: Make the MCP tool-approval denial reason optional so Deny can be submitted without entering text, while still allowing an optional reason to steer the agent. Show composer send blocked reasons (for example Preparing sandbox) with the shared Tooltip component instead of the native title tooltip.
- 213e9ae: Replace the composer's attach button and Tools pill with a single plus (+) menu offering Add Files or photos, Connectors (with the built-in TrueForge and Web search toggles), Skills, and Environment, and show selected connectors, skills, and enabled built-in tools as chips beside it. The New Agent composer uses the same plus button. When Add Files is the only action, the build-agent composer shows a paperclip that opens the file picker directly instead of a menu. Compact layouts open the menu as a bottom sheet with drill-down sections. Arrow keys stay inside the nested composer panels, and the environment picker refetches each time it opens.
- d73e56e: Add the `pull_artifact` tool: downloads the latest files of an artifact into the sandbox from S3 with presigned URLs passed only through the exec env, into a fresh `artifacts/downloads/{artifact_id}/{pull_id}` directory.
- aa8caec: Add the `push_artifact` tool (per-tenant `ARTIFACTS` setting; needs `S3_CONFIG`, non-standalone only): checks a sandbox directory against the limits, uploads it to S3 from the sandbox with presigned URLs, verifies it and records a new artifact version.
- c8c0e54: Add the `push_artifact` tool (per-tenant `ARTIFACTS` setting; needs `S3_CONFIG`, non-standalone only): checks a sandbox directory against the limits, uploads it to S3 from the sandbox with presigned URLs, verifies it and records a new artifact version.
- Start the 0.189.0 release candidate line.
- e15b095: Rename the `not_configured` status to `not_supported` for `artifacts` and `auto_model_routing` in the get-capabilities response.
- df9c848: Restore the simplified Auto hover tooltip in the model catalog picker.
- d3aff18: Auto routing clusters cover more models (16 to 47) and place them consistently. Each pair of model and effort is in one category, models of a family are listed alike, premium models only serve the categories their price fits, and Sonnet is no longer offered `frontier`. Opus 4.x, GPT-5.x, `gpt-6-sol` and older Sonnet and Gemini Flash models now route.
  Auto needs at least 3 candidate models instead of 4, for saved agents (`model.candidate_models`) and for the tenant's Auto settings (`auto_model_routing.candidate_models`).
- de6dbd4: Auto routing failures are now reported to Sentry: a root thread where routing picked no model, a failed decision-model call, a sub-agent that falls back to the root's model (as a warning), and a resumed auto thread with no saved model.
- 28abc85: Show a session Artifacts card in the chat with type labels, "Show N more", and expandable folder rows for files that share a directory. `ArtifactServer` gains `listSessionArtifacts`. Add an Artifacts button before Share in the chat header, shown once the session has artifacts, to hide or show the session artifacts card. Use the Lucide `image` icon for image artifacts in the session tree and file preview header.
- d75ebc1: Session lists, details, and history are cached through the server query client and never leak across a server swap. Send stays blocked for an unavailable model while skills and connectors load.
- d75ebc1: The share dialog reads access grants through the server query cache. Invite, remove, and permission changes show immediately and roll back if the server rejects them.
- 636ba80: Allow right-click / open-in-new-tab on sidebar links and table entries via real anchors.
- a4befd5: Close the subscribe SSE stream after 5 minutes instead of 10. The turn keeps running.
- 32eba14: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- 9dc078a: Tag gateway model calls with `tfg.model_type` (`auto` or `fixed`), the same values as the agent spec's `model.type`. Routing ownership is `autoRouted`.

  Store request and response bodies for global model calls only when `TRUEFOUNDRY_GLOBAL_MODEL_LOGGING_ENABLED` is true.

- e88faf3: Model call metadata carries `tfg.usage_reason` (`session`, `compaction` or `auto_selection`) alongside `tfg.thread_id`; when `metadata` is set it must include both. Replaces the `tfg.compaction` tag. The auto-routing classifier call now keeps `tfg.model_type`, which the decision-call wrapper used to drop.
- ba3fea5: Pin the selected agent at the top of the sidebar history filter after remount, preload the composer Agents list, rename Agent Details Try to Chat, use solid indigo-500 primary buttons in light (gradient only in dark), color Agents Registry sparklines indigo-500, match Agents table row font weight to Schedules, lighten the composer Assistant picker check (indigo-400) with stronger menu elevation, use the chart icon on Agent Details metric cards, set dark sidebar nav active fill to #343439 with zinc-500 border, keep sidebar history unfiltered during Try Agent, and truncate the filtered history heading with a full-name tooltip.
- ea7c43a: Tag UI Sentry events with `service` and `priority` so UI errors are tracked as P1.
- Updated dependencies [2e60e78]
- Updated dependencies [0ac38fc]
- Updated dependencies [65fd8c1]
- Updated dependencies [4897a60]
- Updated dependencies [dde5601]
- Updated dependencies [c2bc46b]
- Updated dependencies [7b47961]
- Updated dependencies [948405d]
- Updated dependencies [d73e56e]
- Updated dependencies [aa8caec]
- Updated dependencies [c8c0e54]
- Updated dependencies
- Updated dependencies [e15b095]
- Updated dependencies [d3aff18]
- Updated dependencies [de6dbd4]
- Updated dependencies [32eba14]
- Updated dependencies [9dc078a]
- Updated dependencies [e88faf3]
  - @truefoundry/trueforge-core@0.189.0-rc.1
  - @truefoundry/trueforge-sdk@0.189.0-rc.1

## 0.187.0

### Patch Changes

- 0c80700: A turn cut off by a server shutdown now reads "Server stopped the turn before shutting down. Please retry", and the server logs each turn it abandons at shutdown.
- c09039b: The agent config model picker can switch an agent to Auto and choose its candidate models. Auto sits above the provider list, and a warning label on the candidates explains when saved models are no longer in the workspace list, with Review changes and Sync with workspace actions on hover.
  Model picker rows now carry `properties.autoRouting`.
- bf0fa02: The agent spec `model` is now `{ type: "fixed", name, params? }` or `{ type: "auto", candidate_models }` (4 to 10 models).
  A migration rewrites saved agents and inline sessions. Requests without `type` still work.
- 3a10a28: Report agent metrics as a pair: the caller's own figures plus the agent-wide ones, which are null when the caller may not see other users' sessions. The agent library spend column now shows "yours / total", with a dash when the total is withheld.
- eac2ddf: Apply the same capability checks on agent update as on create: updating an agent now returns 422 if web search or memory is enabled while the tenant switch or provider is missing, or if the named sandbox environment is disabled. Sessions still grandfather stored specs so existing chats keep running.
- 36f9326: Add `GET /api/v1/artifacts` to list the caller's artifacts, filterable by session and name substring.
- 17ddf1e: Add `artifact` and `artifact_version` tables with Postgres and SQLite artifact stores.
- 5fa1a8f: Add `POST /api/v1/artifacts/{artifact_id}/update` to rename the caller's artifacts. The SDK gains `artifacts.update`.
- 5193b09: Record the creating subject, session and agent on each artifact version, and store its entry point, size and storage prefix in a `files_metadata` document.
- e41abb3: Service API key may create or list turns on `/api/v1/sessions/{session_id}/turns` with `assume-user: session-creator` (identity is the session creator).
- 8afe8ff: Service-key `assume-user` can list and create turns in TrueFoundry mode without a caller token.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- fd24f4c: The Auto model routing settings card shows which tiers each selected model covers, warns when a tier has no model, and locks models that do not support Auto routing with the reason on hover.
  Model picker rows now carry `properties.autoRouting`.
- 1cd3fdd: Address Auto routing UI feedback: drop the Auto catalog tooltip and agent-config candidates row, show full model names via native title on truncate, keep plain Auto in agent config, and scroll Models from the settings content pane.
- e99c4f6: Add a Bowmark remote MCP server preset (API key header) to the shipped MCP catalog.
- 0790a1a: The first time Auto model routing is enabled for a tenant, New Chat switches the draft model preference to Auto once. A stored marker keeps later model choices from being overwritten. The model picker shows a hover tooltip explaining Auto routing. Draft spec updates made back to back before a re-render now build on each other instead of the last one winning.
- 66d61da: Add a Chat History search icon that opens a centered popup to filter loaded sessions by title.
- 761508c: Add an Assistant / Agents picker above the New Chat composer and show an agent icon beside the name in Try Agent headers.
- 4b8a354: Make the per-turn sub-agent concurrency limit configurable with `MAX_PARALLEL_SUB_AGENTS`, defaulting to 10.
- 604d9d1: Decision-model calls now carry the server-generated `tfg.session_id`, `tfg.turn_id`, and `tfg.agent_id`. Names and caller request metadata stay off those calls, because the classifier is shared across tenants.
- d85003f: Share sandbox environment reads across chat pickers, and let the host seed capabilities so the shell does not fetch them again after boot.
- 7f5fdba: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 60a6591: Add a first-run onboarding flow that connects a model (required) and MCP servers (optional) when no model provider exists. It replaces the `initialSettingsOpen` prop with an `onboarding` opt-out on `TrueForgeUI`.
- 10df815: Opening a saved chat no longer rewrites its model when that model has left the catalog. Send stays disabled until another model is chosen.
- 7f02071: Widen the desktop sidebar with full brand logo and labeled nav; move Docs and Settings under Schedules; embed chat history + filter below Settings; move Environments into Settings; update selected-rail gradient and slate-50 page/sidebar background; add collapse/expand with logo-hover expand on the icon rail; pair IBM Plex Sans with IBM Plex Mono for code.
- e5ae93c: Remove the `created_by_session_id` filter from the list artifacts API, and trim each listed artifact to `id`, `name`, `created_by_subject`, `created_at` and `updated_at`.
- a83cfd8: `GET /api/v1/models` now reports `properties.auto_routing` for each model: whether the model supports Auto routing, then the categories it serves and whether it is in the Auto candidate list, or why it is unsupported. It also always returns `canonical_model`, `null` when unknown. The read shape is the new `ResolvedModelProperties`; `ModelProperties` is unchanged.
- b0742ee: Add `GET /api/v1/sessions/{session_id}/artifacts` to list the artifacts that have a version created in a session.
- 28b3711: The MCP headers resolver's 401 hook is `onUnauthorized` and returns consent. Omitting the hook fails the 401. An `x-tfg-mcp-headers` entry whose `Authorization` is spelled in any casing still skips DCR.
- 0abc518: Memory failures during a chat are now reported to Sentry: setting up memory for a turn, loading the memory summary at the start of a session (timeouts stay warnings), and the memory search and save tools.
- 0c25dd3: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- 6a07b91: Sync model catalog from truefoundry/models: set Together Qwen/Qwen3.8-2.4T-A95B max output tokens to 131072 and zai-org/GLM-5.2-FP8 context length to 1048575.
- 68517b4: Model catalog: add Gemini 4 Hydrogen (`gemini-4-hydrogen`) to the `google-gemini` provider presets and Inkling 2 Small (`thinkingmachines/Inkling-2-Small`) to the `together` provider presets.
- 60a6591: Keep the onboarding MCP Connect buttons usable after an OAuth popup opens, so an abandoned popup no longer leaves them disabled until the page reloads.
- 62aae0c: Start the 0.187.0 release candidate line.
- 41ffa49: Rename the model routing categories `direct`, `fixed_steps` and `adaptive` to `basic`, `standard` and `advanced`. Each category description now stands on its own, without referring to another category. `TRUEFOUNDRY_MODEL_ROUTING` `categories` takes the new keys.
- 25a7dd7: Render `thread.switch_model` in the chat thread as an expandable Agent steps row with the event JSON, mirroring context compaction.
- 1b384c3: Reset agent config now clears custom model parameters. Dedicated `maxTokens` and `reasoningEffort` controls are kept.
- 1cd3fdd: Restore the simplified Auto hover tooltip in the model catalog picker.
- 80803da: Revert the internal `POST /api/internal/sessions/{session_id}/turns` endpoint and the `service` session source arm. Keep `getSessionById` for service-key assume-user turn flows.
- f8ad5f0: Route the root thread when the spec model is `auto`. The spec is accepted only when model routing is on for the tenant, and it cannot carry model params. The root runs on the cheapest model and effort in the chosen cluster. If routing cannot choose one, the turn fails. A rebuilt turn resumes on the saved model and effort.
- 8e000d0: Route an auto root thread to a new `frontier` model cluster. Subagents are never offered it, and `RouteInput` now takes the `categories` the classifier may choose from. GPT-6.1 Sol and Sonnet 5.5 at `max` move from `adaptive` to `frontier`. The `fixed_steps` and `adaptive` descriptions are sharpened. `TRUEFOUNDRY_MODEL_ROUTING.categories` takes an optional `frontier`.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.
- dd553aa: Model routing loads one shared decision model at startup from `decision_model.name` and `decision_model.api_key` in `TRUEFOUNDRY_MODEL_ROUTING`, and every tenant classifies with it.
  `decision_model` is top-level there; turn off gateway logging for its virtual account.
- e4fd3d4: Backfill missing `config.sandbox.environment_name` on saved agents and inline session specs that have sandbox enabled, pinning each to the tenant default environment (or `trueforge-sandbox-env` when no default is set). Docs now require the field when sandbox is enabled instead of documenting omit-as-default.
- 1b384c3: Show a success toast after an agent is created or updated, and remove the extra bottom padding in the Reset agent config dialog.
- 70db66c: Name session API Sentry spans by route template and record page-size query params and response size, so events latency aggregates across sessions.
- e11c7e8: Send a Server-Timing header on every response so DevTools can separate handler time from network delay.
- 5ec1a26: Add a Postgres index on `session_event` by event type (`event->>'type'`), so queries that filter events by type no longer parse every event payload. The migration uses `IF NOT EXISTS`, so large deployments can pre-create the index `CONCURRENTLY` to avoid blocking event inserts during the build.
- 0b09c03: New Agent chats are stamped `tfg.is_create_agent`, and existing sessions are rewritten so they still reopen as the agent builder and stay out of memory.
- d818222: Schedule-run sessions now carry `tfg.source = 'schedule'` metadata, and existing schedule-run sessions are backfilled so source counts include them.
- 09ec808: Add Settings → Appearance with a typeface picker; default face is Geist
- eb8fc56: Load Memory and Web search settings through queries and show skeletons while they load.
- 8c73885: Shell UI polish: page fade, denser full-height tables (default 25 rows, sticky header), matched sidebar icons, light slate chrome + indigo selected nav items (history unchanged), Agents/Schedules Chat + tighter vertical ellipsis, try-agent history icon (no row age / agent subtitle).
- e54e1ea: Named-agent session create validates skills with the service API key when `agent_id` is set; inline sessions and agent save still use the caller token.
- cb4eff6: Add subagent model routing, off by default and enabled per tenant with `TRUEFOUNDRY_MODEL_ROUTING` in TrueFoundry mode. A classifier picks the task's cluster of model and effort pairs, and the subagent runs on the cheapest pair the caller has. Core adds the routing module (`createModelRouter`, which classifies with any `IDecisionModel`), `IDecisionModel` and `OpenAIDecisionModel`.
- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- 4f26e1f: Record a fixed model spec's model on the main thread in the createTurn insert, and emit `thread.switch_model` only when routing picks a different model or effort.
- 6b6d220: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- 8732a95: Persist the model each subagent runs on, including the effort returned with it, so a rebuilt subagent resumes on both. A subagent on a different model from its parent runs on that model's own defaults instead of the parent's params. `AgentDefinition` no longer carries the model; it's a separate `AgentModel`.
- 5f25401: Built-in TrueForge MCP write and destructive tools require approval again, and "approve for this session" and timed approvals now work for them and carry over to later turns. `IToolSet` gains a required `supportsApprovals` flag, and approval policies apply to any tool set (system or user) where it is true. `AgentThread.getUserToolSets()` is replaced by `getToolSets()`.

  - The built-in TrueForge MCP now tells the agent it can attach configured MCP servers and skills to the current chat. After attaching one, the agent asks the user to send another message, because the new tools are available from the next message.
  - TrueForge MCP internal API tool calls use the process mTLS fetch and the caller's credential directly, instead of the Fern SDK passthrough client.

- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- 10df815: Pin the selected agent at the top of the sidebar history filter after remount, preload the composer Agents list, rename Agent Details Try to Chat, use solid indigo-500 primary buttons in light (gradient only in dark), color Agents Registry sparklines indigo-500, match Agents table row font weight to Schedules, lighten the composer Assistant picker check (indigo-400) with stronger menu elevation, use the chart icon on Agent Details metric cards, set dark sidebar nav active fill to #343439 with zinc-500 border, keep sidebar history unfiltered during Try Agent, and truncate the filtered history heading with a full-name tooltip.
- 1b384c3: Replace the "Editing" header label with an "Unsaved changes" indicator before Reset. It shows only when editing a saved agent and the live config differs from it.
- e5350c2: An inline chat can replace its own agent spec through the TrueForge MCP tool `update_current_session`, for example to attach MCP servers or turn capabilities on or off. Send the full spec back; omitted fields are removed. Named sessions reject the update.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- 3050b24: `x-tfg-mcp-headers` passes per-MCP-server headers. Open-source mode merges a server's entry over its registered headers, and an entry `Authorization` skips DCR. TrueFoundry mode sends the entry (flat, or a nested virtual MCP map) as `x-tfy-mcp-headers` and no longer calls authorize before connecting. On a 401: open-source fails when the entry carried `Authorization`, otherwise a DCR server restarts consent; TrueFoundry fails whenever the server had an entry, otherwise asks authorize for a consent URL and fails with 422 when authorize returns none or reports no consent is needed.
- Updated dependencies [e4fd3d4]
- Updated dependencies [bf0fa02]
- Updated dependencies [5fa1a8f]
- Updated dependencies [c7cf075]
- Updated dependencies [ff00eb2]
- Updated dependencies [57779a6]
- Updated dependencies [8d93e1c]
- Updated dependencies [8487786]
- Updated dependencies [4b8a354]
- Updated dependencies [485a1de]
- Updated dependencies [18b5718]
- Updated dependencies [b636956]
- Updated dependencies [0a7ae41]
- Updated dependencies [fe41f24]
- Updated dependencies [e5ae93c]
- Updated dependencies [a83cfd8]
- Updated dependencies [b0742ee]
- Updated dependencies [28b3711]
- Updated dependencies [fe199af]
- Updated dependencies [62aae0c]
- Updated dependencies [41ffa49]
- Updated dependencies [80803da]
- Updated dependencies [f8ad5f0]
- Updated dependencies [8e000d0]
- Updated dependencies [50ae5e0]
- Updated dependencies [9421cfb]
- Updated dependencies [e4fd3d4]
- Updated dependencies [cb4eff6]
- Updated dependencies [1cd3fdd]
- Updated dependencies [4f26e1f]
- Updated dependencies [c12c126]
- Updated dependencies [8732a95]
- Updated dependencies [5f25401]
- Updated dependencies [bf57ece]
- Updated dependencies [5e8183a]
- Updated dependencies [b0ce6ec]
- Updated dependencies [3050b24]
  - @truefoundry/trueforge-sdk@0.187.0
  - @truefoundry/trueforge-core@0.187.0

## 0.187.0-rc.3

### Patch Changes

- 1cd3fdd: Address Auto routing UI feedback: drop the Auto catalog tooltip and agent-config candidates row, show full model names via native title on truncate, keep plain Auto in agent config, and scroll Models from the settings content pane.
- 604d9d1: Decision-model calls now carry the server-generated `tfg.session_id`, `tfg.turn_id`, and `tfg.agent_id`. Names and caller request metadata stay off those calls, because the classifier is shared across tenants.
- 1cd3fdd: Restore the simplified Auto hover tooltip in the model catalog picker.
- 1cd3fdd: Record the decision model's chosen tier, confidence, and tier probabilities on `thread.switch_model` when routing chooses a model, so a switch can be debugged from the event itself. The New Chat Auto control's hover hint now shows only the last-used model name.
- Updated dependencies [1cd3fdd]
  - @truefoundry/trueforge-core@0.187.0-rc.2
  - @truefoundry/trueforge-sdk@0.187.0-rc.2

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
- eac2ddf: Apply the same capability checks on agent update as on create: updating an agent now returns 422 if web search or memory is enabled while the tenant switch or provider is missing, or if the named sandbox environment is disabled. Sessions still grandfather stored specs so existing chats keep running.
- 36f9326: Add `GET /api/v1/artifacts` to list the caller's artifacts, filterable by session and name substring.
- 17ddf1e: Add `artifact` and `artifact_version` tables with Postgres and SQLite artifact stores.
- 5fa1a8f: Add `POST /api/v1/artifacts/{artifact_id}/update` to rename the caller's artifacts. The SDK gains `artifacts.update`.
- 5193b09: Record the creating subject, session and agent on each artifact version, and store its entry point, size and storage prefix in a `files_metadata` document.
- e41abb3: Service API key may create or list turns on `/api/v1/sessions/{session_id}/turns` with `assume-user: session-creator` (identity is the session creator).
- 8afe8ff: Service-key `assume-user` can list and create turns in TrueFoundry mode without a caller token.
- c7cf075: Admins can choose which models Auto may route to (`auto_model_routing.candidate_models`: 4 to 10 `account/model` names; empty until chosen, which leaves Auto unavailable, and can't be cleared once set).
- ff00eb2: Add a tenant switch for auto model routing, on by default, on the Models settings page. Turning it off turns off model routing for the tenant: `auto` specs are rejected and subagents run on their parent's model. `GET /api/v1/capabilities` now returns `auto: { status, reason? }` where `status` is `not_configured`, `disabled`, or `enabled`, replacing `auto.enabled`. The configuration manifest adds `auto_model_routing: { enabled }`.
- 57779a6: `GET /api/v1/capabilities` reports `auto.enabled`: model routing is on for the tenant and the user has a model in every routing cluster. The new-chat model picker offers Auto, which is only selectable when that capability is enabled. Core adds `canRouteEveryCategory`.
- fd24f4c: The Auto model routing settings card shows which tiers each selected model covers, warns when a tier has no model, and locks models that do not support Auto routing with the reason on hover.
  Model picker rows now carry `properties.autoRouting`.
- e99c4f6: Add a Bowmark remote MCP server preset (API key header) to the shipped MCP catalog.
- 0790a1a: The first time Auto model routing is enabled for a tenant, New Chat switches the draft model preference to Auto once. A stored marker keeps later model choices from being overwritten. The model picker shows a hover tooltip explaining Auto routing. Draft spec updates made back to back before a re-render now build on each other instead of the last one winning.
- 66d61da: Add a Chat History search icon that opens a centered popup to filter loaded sessions by title.
- 761508c: Add an Assistant / Agents picker above the New Chat composer and show an agent icon beside the name in Try Agent headers.
- 4b8a354: Make the per-turn sub-agent concurrency limit configurable with `MAX_PARALLEL_SUB_AGENTS`, defaulting to 10.
- d85003f: Share sandbox environment reads across chat pickers, and let the host seed capabilities so the shell does not fetch them again after boot.
- 7f5fdba: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 60a6591: Add a first-run onboarding flow that connects a model (required) and MCP servers (optional) when no model provider exists. It replaces the `initialSettingsOpen` prop with an `onboarding` opt-out on `TrueForgeUI`.
- 7f02071: Widen the desktop sidebar with full brand logo and labeled nav; move Docs and Settings under Schedules; embed chat history + filter below Settings; move Environments into Settings; update selected-rail gradient and slate-50 page/sidebar background; add collapse/expand with logo-hover expand on the icon rail; pair IBM Plex Sans with IBM Plex Mono for code.
- e5ae93c: Remove the `created_by_session_id` filter from the list artifacts API, and trim each listed artifact to `id`, `name`, `created_by_subject`, `created_at` and `updated_at`.
- a83cfd8: `GET /api/v1/models` now reports `properties.auto_routing` for each model: whether the model supports Auto routing, then the categories it serves and whether it is in the Auto candidate list, or why it is unsupported. It also always returns `canonical_model`, `null` when unknown. The read shape is the new `ResolvedModelProperties`; `ModelProperties` is unchanged.
- b0742ee: Add `GET /api/v1/sessions/{session_id}/artifacts` to list the artifacts that have a version created in a session.
- 28b3711: The MCP headers resolver's 401 hook is `onUnauthorized` and returns consent. Omitting the hook fails the 401. An `x-tfg-mcp-headers` entry whose `Authorization` is spelled in any casing still skips DCR.
- 0abc518: Memory failures during a chat are now reported to Sentry: setting up memory for a turn, loading the memory summary at the start of a session (timeouts stay warnings), and the memory search and save tools.
- 0c25dd3: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- 6a07b91: Sync model catalog from truefoundry/models: set Together Qwen/Qwen3.8-2.4T-A95B max output tokens to 131072 and zai-org/GLM-5.2-FP8 context length to 1048575.
- 68517b4: Model catalog: add Gemini 4 Hydrogen (`gemini-4-hydrogen`) to the `google-gemini` provider presets and Inkling 2 Small (`thinkingmachines/Inkling-2-Small`) to the `together` provider presets.
- 60a6591: Keep the onboarding MCP Connect buttons usable after an OAuth popup opens, so an abandoned popup no longer leaves them disabled until the page reloads.
- Start the 0.187.0 release candidate line.
- 41ffa49: Rename the model routing categories `direct`, `fixed_steps` and `adaptive` to `basic`, `standard` and `advanced`. Each category description now stands on its own, without referring to another category. `TRUEFOUNDRY_MODEL_ROUTING` `categories` takes the new keys.
- 25a7dd7: Render `thread.switch_model` in the chat thread as an expandable Agent steps row with the event JSON, mirroring context compaction.
- 1b384c3: Reset agent config now clears custom model parameters. Dedicated `maxTokens` and `reasoningEffort` controls are kept.
- 80803da: Revert the internal `POST /api/internal/sessions/{session_id}/turns` endpoint and the `service` session source arm. Keep `getSessionById` for service-key assume-user turn flows.
- f8ad5f0: Route the root thread when the spec model is `auto`. The spec is accepted only when model routing is on for the tenant, and it cannot carry model params. The root runs on the cheapest model and effort in the chosen cluster. If routing cannot choose one, the turn fails. A rebuilt turn resumes on the saved model and effort.
- 8e000d0: Route an auto root thread to a new `frontier` model cluster. Subagents are never offered it, and `RouteInput` now takes the `categories` the classifier may choose from. GPT-6.1 Sol and Sonnet 5.5 at `max` move from `adaptive` to `frontier`. The `fixed_steps` and `adaptive` descriptions are sharpened. `TRUEFOUNDRY_MODEL_ROUTING.categories` takes an optional `frontier`.
- 9421cfb: Select each thread's model in the orchestrator, before the thread's first model call, instead of when the thread is built: a new turn's main thread is routed on the conversation and each new subagent on its delegated task. When model routing chooses a model, a new `thread.switch_model` event records it with `model.name` and `model.params.reasoning_effort`, and the model is saved with the thread. Any other model is neither recorded nor saved: a thread resumes on its saved routed model, or else on the model its spec or subagent request names, and rebuilds never route an existing thread. `thread.created` no longer carries a model. An unknown model or a failed Auto routing now ends the turn with an error instead of returning 422. `AgentThreadOrchestrator` takes a required `resolveModel` input; `ITurnResourceResolver.resolveModel` routes subagents, falls back to an Auto root's model and reports how the model was chosen, and `routeModel` is replaced by `autoModelRouterAvailable`. `ISessionStore.createTurn` no longer takes `main_thread_model`, and the new `patchThreadModel` saves a thread's model once chosen.
- dd553aa: Model routing loads one shared decision model at startup from `decision_model.name` and `decision_model.api_key` in `TRUEFOUNDRY_MODEL_ROUTING`, and every tenant classifies with it.
  `decision_model` is top-level there; turn off gateway logging for its virtual account.
- e4fd3d4: Backfill missing `config.sandbox.environment_name` on saved agents and inline session specs that have sandbox enabled, pinning each to the tenant default environment (or `trueforge-sandbox-env` when no default is set). Docs now require the field when sandbox is enabled instead of documenting omit-as-default.
- 1b384c3: Show a success toast after an agent is created or updated, and remove the extra bottom padding in the Reset agent config dialog.
- 70db66c: Name session API Sentry spans by route template and record page-size query params and response size, so events latency aggregates across sessions.
- e11c7e8: Send a Server-Timing header on every response so DevTools can separate handler time from network delay.
- 5ec1a26: Add a Postgres index on `session_event` by event type (`event->>'type'`), so queries that filter events by type no longer parse every event payload. The migration uses `IF NOT EXISTS`, so large deployments can pre-create the index `CONCURRENTLY` to avoid blocking event inserts during the build.
- 0b09c03: New Agent chats are stamped `tfg.is_create_agent`, and existing sessions are rewritten so they still reopen as the agent builder and stay out of memory.
- d818222: Schedule-run sessions now carry `tfg.source = 'schedule'` metadata, and existing schedule-run sessions are backfilled so source counts include them.
- 09ec808: Add Settings → Appearance with a typeface picker; default face is Geist
- eb8fc56: Load Memory and Web search settings through queries and show skeletons while they load.
- 8c73885: Shell UI polish: page fade, denser full-height tables (default 25 rows, sticky header), matched sidebar icons, light slate chrome + indigo selected nav items (history unchanged), Agents/Schedules Chat + tighter vertical ellipsis, try-agent history icon (no row age / agent subtitle).
- e54e1ea: Named-agent session create validates skills with the service API key when `agent_id` is set; inline sessions and agent save still use the caller token.
- cb4eff6: Add subagent model routing, off by default and enabled per tenant with `TRUEFOUNDRY_MODEL_ROUTING` in TrueFoundry mode. A classifier picks the task's cluster of model and effort pairs, and the subagent runs on the cheapest pair the caller has. Core adds the routing module (`createModelRouter`, which classifies with any `IDecisionModel`), `IDecisionModel` and `OpenAIDecisionModel`.
- 4f26e1f: Record a fixed model spec's model on the main thread in the createTurn insert, and emit `thread.switch_model` only when routing picks a different model or effort.
- 6b6d220: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- 8732a95: Persist the model each subagent runs on, including the effort returned with it, so a rebuilt subagent resumes on both. A subagent on a different model from its parent runs on that model's own defaults instead of the parent's params. `AgentDefinition` no longer carries the model; it's a separate `AgentModel`.
- 5f25401: Built-in TrueForge MCP write and destructive tools require approval again, and "approve for this session" and timed approvals now work for them and carry over to later turns. `IToolSet` gains a required `supportsApprovals` flag, and approval policies apply to any tool set (system or user) where it is true. `AgentThread.getUserToolSets()` is replaced by `getToolSets()`.

  - The built-in TrueForge MCP now tells the agent it can attach configured MCP servers and skills to the current chat. After attaching one, the agent asks the user to send another message, because the new tools are available from the next message.
  - TrueForge MCP internal API tool calls use the process mTLS fetch and the caller's credential directly, instead of the Fern SDK passthrough client.

- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- 1b384c3: Replace the "Editing" header label with an "Unsaved changes" indicator before Reset. It shows only when editing a saved agent and the live config differs from it.
- e5350c2: An inline chat can replace its own agent spec through the TrueForge MCP tool `update_current_session`, for example to attach MCP servers or turn capabilities on or off. Send the full spec back; omitted fields are removed. Named sessions reject the update.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- 3050b24: `x-tfg-mcp-headers` passes per-MCP-server headers. Open-source mode merges a server's entry over its registered headers, and an entry `Authorization` skips DCR. TrueFoundry mode sends the entry (flat, or a nested virtual MCP map) as `x-tfy-mcp-headers` and no longer calls authorize before connecting. On a 401: open-source fails when the entry carried `Authorization`, otherwise a DCR server restarts consent; TrueFoundry fails whenever the server had an entry, otherwise asks authorize for a consent URL and fails with 422 when authorize returns none or reports no consent is needed.
- Updated dependencies [e4fd3d4]
- Updated dependencies [bf0fa02]
- Updated dependencies [5fa1a8f]
- Updated dependencies [c7cf075]
- Updated dependencies [ff00eb2]
- Updated dependencies [57779a6]
- Updated dependencies [8d93e1c]
- Updated dependencies [8487786]
- Updated dependencies [4b8a354]
- Updated dependencies [485a1de]
- Updated dependencies [18b5718]
- Updated dependencies [b636956]
- Updated dependencies [0a7ae41]
- Updated dependencies [fe41f24]
- Updated dependencies [e5ae93c]
- Updated dependencies [a83cfd8]
- Updated dependencies [b0742ee]
- Updated dependencies [28b3711]
- Updated dependencies [fe199af]
- Updated dependencies
- Updated dependencies [41ffa49]
- Updated dependencies [80803da]
- Updated dependencies [f8ad5f0]
- Updated dependencies [8e000d0]
- Updated dependencies [50ae5e0]
- Updated dependencies [9421cfb]
- Updated dependencies [e4fd3d4]
- Updated dependencies [cb4eff6]
- Updated dependencies [4f26e1f]
- Updated dependencies [c12c126]
- Updated dependencies [8732a95]
- Updated dependencies [5f25401]
- Updated dependencies [bf57ece]
- Updated dependencies [5e8183a]
- Updated dependencies [b0ce6ec]
- Updated dependencies [3050b24]
  - @truefoundry/trueforge-sdk@0.187.0-rc.1
  - @truefoundry/trueforge-core@0.187.0-rc.1

## 0.186.0

### Patch Changes

- eac2ddf: Apply the same capability checks on agent update as on create: updating an agent now returns 422 if web search or memory is enabled while the tenant switch or provider is missing, or if the named sandbox environment is disabled. Sessions still grandfather stored specs so existing chats keep running.
- e41abb3: Service API key may create or list turns on `/api/v1/sessions/{session_id}/turns` with `assume-user: session-creator` (identity is the session creator).
- 97930d3: Service-key `assume-user` can list and create turns in TrueFoundry mode without a caller token.
- 4b8a354: Make the per-turn sub-agent concurrency limit configurable with `MAX_PARALLEL_SUB_AGENTS`, defaulting to 10.
- 7f5fdba: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 0abc518: Memory failures during a chat are now reported to Sentry: setting up memory for a turn, loading the memory summary at the start of a session (timeouts stay warnings), and the memory search and save tools.
- 0c25dd3: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- 6a07b91: Sync model catalog from truefoundry/models: set Together Qwen/Qwen3.8-2.4T-A95B max output tokens to 131072 and zai-org/GLM-5.2-FP8 context length to 1048575.
- 5ec1a26: Add a Postgres index on `session_event` by event type (`event->>'type'`), so queries that filter events by type no longer parse every event payload. The migration uses `IF NOT EXISTS`, so large deployments can pre-create the index `CONCURRENTLY` to avoid blocking event inserts during the build.
- d818222: Schedule-run sessions now carry `tfg.source = 'schedule'` metadata, and existing schedule-run sessions are backfilled so source counts include them.
- 6b6d220: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- e5350c2: An inline chat can replace its own agent spec through the TrueForge MCP tool `update_current_session`, for example to attach MCP servers or turn capabilities on or off. Send the full spec back; omitted fields are removed. Named sessions reject the update.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- Updated dependencies [4b8a354]
- Updated dependencies [18b5718]
- Updated dependencies [a80ed4a]
- Updated dependencies [bf57ece]
- Updated dependencies [b0ce6ec]
  - @truefoundry/trueforge-core@0.186.0
  - @truefoundry/trueforge-sdk@0.186.0

## 0.186.0-rc.3

### Patch Changes

- Updated dependencies [a80ed4a]
  - @truefoundry/trueforge-sdk@0.186.0-rc.1

## 0.186.0-rc.2

### Patch Changes

- 97930d3: Service-key `assume-user` can list and create turns in TrueFoundry mode without a caller token.

## 0.186.0-rc.1

### Patch Changes

- eac2ddf: Apply the same capability checks on agent update as on create: updating an agent now returns 422 if web search or memory is enabled while the tenant switch or provider is missing, or if the named sandbox environment is disabled. Sessions still grandfather stored specs so existing chats keep running.
- e41abb3: Service API key may create or list turns on `/api/v1/sessions/{session_id}/turns` with `assume-user: session-creator` (identity is the session creator).
- 4b8a354: Make the per-turn sub-agent concurrency limit configurable with `MAX_PARALLEL_SUB_AGENTS`, defaulting to 10.
- 7f5fdba: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- be07a30: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 0abc518: Memory failures during a chat are now reported to Sentry: setting up memory for a turn, loading the memory summary at the start of a session (timeouts stay warnings), and the memory search and save tools.
- 0c25dd3: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- 6a07b91: Sync model catalog from truefoundry/models: set Together Qwen/Qwen3.8-2.4T-A95B max output tokens to 131072 and zai-org/GLM-5.2-FP8 context length to 1048575.
- 5ec1a26: Add a Postgres index on `session_event` by event type (`event->>'type'`), so queries that filter events by type no longer parse every event payload. The migration uses `IF NOT EXISTS`, so large deployments can pre-create the index `CONCURRENTLY` to avoid blocking event inserts during the build.
- d818222: Schedule-run sessions now carry `tfg.source = 'schedule'` metadata, and existing schedule-run sessions are backfilled so source counts include them.
- 6b6d220: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- bf57ece: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- e5350c2: An inline chat can replace its own agent spec through the TrueForge MCP tool `update_current_session`, for example to attach MCP servers or turn capabilities on or off. Send the full spec back; omitted fields are removed. Named sessions reject the update.
- b0ce6ec: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- Updated dependencies [4b8a354]
- Updated dependencies [18b5718]
- Updated dependencies [bf57ece]
- Updated dependencies [b0ce6ec]
  - @truefoundry/trueforge-core@0.186.0-rc.1

## 0.185.0

### Patch Changes

- 05a89e0: Access logs now include `subject_type` and `subject_id` for authenticated requests.
- 5714397: Add a Memory toggle to the agent builder, shown once the tenant has a memory provider. In OSS, admins configure Zep in Settings → Memory (`/api/v1/settings/memory-providers`); in TrueFoundry mode it comes from `TRUEFOUNDRY_MEMORY_*` env. A tenant-wide memory switch, off by default, gates memory in chats, ingestion, and agent specs.
- c5dea02: Apply the same capability checks on agent update as on create: updating an agent now returns 422 if web search or memory is enabled while the tenant switch or provider is missing, or if the named sandbox environment is disabled. Sessions still grandfather stored specs so existing chats keep running.
- 660f649: Remove the deprecated session `shared` field and PATCH sharing flow in favor of access grants, and drop the unused `session.shared` database column. Rename the exported `CreatedBySubject` schema/type to `Subject` without changing creator fields. These API and type removals are breaking changes for consumers.
- 57ef77a: Make the list session events and list turn events page size configurable.

  - `LIST_EVENTS_PAGE_LIMIT_MAX` (default 500) sets the default and max `limit` for `GET /sessions/{session_id}/events` and `GET /sessions/{session_id}/turns/{turn_id}/events`. Larger values return 400.
  - The `listEvents`, `listTurnEvents`, and `listSessionEvents` server ports no longer take `limit`; the server setting controls the page size.

- 43366e0: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.
- 0a9699f: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.
- 965c0e7: Fix PostgreSQL 13 compatibility when persisting MCP server selections and sandbox info by using jsonb_set instead of JSONB subscript assignment.
- 475c0c2: Add POST `/api/internal/sessions/{session_id}/turns` (service API key): non-streaming body, getSessionById, requires external_id + non-null source (skips memory ingest), SessionSource `service` arm.
- 35882e8: Memory failures during a chat are now reported to Sentry: setting up memory for a turn, loading the memory summary at the start of a session (timeouts stay warnings), and the memory search and save tools.
- fd63a9b: Include the tenant id in the metadata of chat messages ingested into memory.
- 35882e8: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- c291315: Sync model catalog from truefoundry/models: add 24 models (OpenAI, Anthropic, Gemini, Fireworks, Together), add reasoning efforts to Gemini gemini-3.5-flash and gemini-flash-lite-latest, add the `none` reasoning effort to Gemini gemini-3.1-flash-lite, gemini-3.5-flash, gemini-3.5-flash-lite and gemini-3.6-flash, and update Fireworks deepseek-v4p1-flash context length.
- 60a1083: Sync model catalog from truefoundry/models: add Anthropic claude-fable-5-2.
- e4fbd21: Sync model catalog from truefoundry/models: add Google Gemini gemini-4-carbon and set Together zai-org/GLM-5.3-Flash context length to 1048575.
- cadd0d1: Add the built-in TrueForge MCP server for managing agents and supporting resources from draft sessions.
- 584a376: `GET /api/v1/mcp-servers/{name}/authorize` no longer sends a `redirectURL` to the TrueFoundry MCP gateway when `return_to` is omitted, so the gateway shows its own post-authentication page instead of redirecting to the TrueForge home. An empty `return_to` is now rejected with 400.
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

- 17eb4d7: Add a Serply remote MCP server preset to the shipped MCP catalog for Google web, News, and Scholar search with a Serply API key.
- 618d6b1: Add a Postgres index on `session_event` by event type (`event->>'type'`), so queries that filter events by type no longer parse every event payload. The migration uses `IF NOT EXISTS`, so large deployments can pre-create the index `CONCURRENTLY` to avoid blocking event inserts during the build.
- 8ef66cc: Replace the session sharing capability's enabled flag with required tenant or subject granularity across the API and UI contracts, and use subject granularity to enable user invitations.
- c5dea02: Schedule-run sessions now carry `tfg.source = 'schedule'` metadata, and existing schedule-run sessions are backfilled so source counts include them.
- 63ab385: A session's `updated_at` now moves when its turn pauses, so a conversation waiting on the user rises in the session list. It still moves again when the turn finishes.
- 80c18f7: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.
- c5dea02: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- c5dea02: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- d099d38: Call Zep through its official SDK for memory ingestion, summaries, search and saved notes, instead of hand-written HTTP requests.
- Updated dependencies [5714397]
- Updated dependencies [a966ce0]
- Updated dependencies [660f649]
- Updated dependencies [475c0c2]
- Updated dependencies [cadd0d1]
- Updated dependencies [1998de5]
- Updated dependencies [8ef66cc]
- Updated dependencies [63ab385]
- Updated dependencies [c5dea02]
- Updated dependencies [c5dea02]
  - @truefoundry/trueforge-sdk@0.185.0
  - @truefoundry/trueforge-core@0.185.0

## 0.185.0-rc.6

### Patch Changes

- 43366e0: List the default sandbox environment first, then sort remaining environments by most recently updated. Sort agents by most recently updated as well. Apply ordering in the backend before pagination. Show the actual updated timestamp for every environment, including platform-managed and read-only environments.

## 0.185.0-rc.5

### Patch Changes

- 0a9699f: Fix editing a message while a turn is open. Save & Rerun no longer sends twice, which threw "Composer is not available", and edit or retry no longer cancels and re-subscribes to the open turn before creating the branch. Tool approvals for directly loaded MCP tools now offer "Approve for 10 minutes" and "Approve in this session"; the runtime resolves the policy target for each pending approval and exposes it as `PendingApproval.policyTarget`. Use In Code stream samples iterate turn events directly: the TypeScript sample no longer unwraps `withMetadata`, and the Python sample opens the stream with a `with` block.

## 0.185.0-rc.4

### Patch Changes

- c5dea02: Apply the same capability checks on agent update as on create: updating an agent now returns 422 if web search or memory is enabled while the tenant switch or provider is missing, or if the named sandbox environment is disabled. Sessions still grandfather stored specs so existing chats keep running.
- c5dea02: Schedule-run sessions now carry `tfg.source = 'schedule'` metadata, and existing schedule-run sessions are backfilled so source counts include them.
- c5dea02: The built-in TrueForge MCP now uses the same id and name, `trueforge:mcp`, and labels its tools as `truefoundry-system` instead of `mcp`.
- c5dea02: Bump high/critical dependency advisories where possible (node-forge, follow-redirects, body-parser, js-yaml, brace-expansion, source-map-js, launch-editor) and upgrade Jest to 30.
- Updated dependencies [c5dea02]
- Updated dependencies [c5dea02]
  - @truefoundry/trueforge-core@0.185.0-rc.2

## 0.185.0-rc.3

### Patch Changes

- 35882e8: Memory failures during a chat are now reported to Sentry: setting up memory for a turn, loading the memory summary at the start of a session (timeouts stay warnings), and the memory search and save tools.
- 35882e8: Turn memory on by default: the tenant memory switch now defaults to on, a migration turns it on for existing tenants, and the agent builder starts new agents with Memory on when memory is available.
- 80c18f7: Document tenant-wide web search and memory switches, clarify those Settings descriptions, and keep query strings intact when the TrueForge MCP server calls list-style API tools.

## 0.185.0-rc.2

### Patch Changes

- 618d6b1: Add a Postgres index on `session_event` by event type (`event->>'type'`), so queries that filter events by type no longer parse every event payload. The migration uses `IF NOT EXISTS`, so large deployments can pre-create the index `CONCURRENTLY` to avoid blocking event inserts during the build.

## 0.185.0-rc.1

### Patch Changes

- 05a89e0: Access logs now include `subject_type` and `subject_id` for authenticated requests.
- 5714397: Add a Memory toggle to the agent builder, shown once the tenant has a memory provider. In OSS, admins configure Zep in Settings → Memory (`/api/v1/settings/memory-providers`); in TrueFoundry mode it comes from `TRUEFOUNDRY_MEMORY_*` env. A tenant-wide memory switch, off by default, gates memory in chats, ingestion, and agent specs.
- 660f649: Remove the deprecated session `shared` field and PATCH sharing flow in favor of access grants, and drop the unused `session.shared` database column. Rename the exported `CreatedBySubject` schema/type to `Subject` without changing creator fields. These API and type removals are breaking changes for consumers.
- 57ef77a: Make the list session events and list turn events page size configurable.

  - `LIST_EVENTS_PAGE_LIMIT_MAX` (default 100) sets the default and max `limit` for `GET /sessions/{session_id}/events` and `GET /sessions/{session_id}/turns/{turn_id}/events`. Larger values return 400.
  - The `listEvents`, `listTurnEvents`, and `listSessionEvents` server ports no longer take `limit`; the server setting controls the page size.

- 965c0e7: Fix PostgreSQL 13 compatibility when persisting MCP server selections and sandbox info by using jsonb_set instead of JSONB subscript assignment.
- 475c0c2: Add POST `/api/internal/sessions/{session_id}/turns` (service API key): non-streaming body, getSessionById, requires external_id + non-null source (skips memory ingest), SessionSource `service` arm.
- fd63a9b: Include the tenant id in the metadata of chat messages ingested into memory.
- c291315: Sync model catalog from truefoundry/models: add 24 models (OpenAI, Anthropic, Gemini, Fireworks, Together), add reasoning efforts to Gemini gemini-3.5-flash and gemini-flash-lite-latest, add the `none` reasoning effort to Gemini gemini-3.1-flash-lite, gemini-3.5-flash, gemini-3.5-flash-lite and gemini-3.6-flash, and update Fireworks deepseek-v4p1-flash context length.
- 60a1083: Sync model catalog from truefoundry/models: add Anthropic claude-fable-5-2.
- e4fbd21: Sync model catalog from truefoundry/models: add Google Gemini gemini-4-carbon and set Together zai-org/GLM-5.3-Flash context length to 1048575.
- cadd0d1: Add the built-in TrueForge MCP server for managing agents and supporting resources from draft sessions.
- 584a376: `GET /api/v1/mcp-servers/{name}/authorize` no longer sends a `redirectURL` to the TrueFoundry MCP gateway when `return_to` is omitted, so the gateway shows its own post-authentication page instead of redirecting to the TrueForge home. An empty `return_to` is now rejected with 400.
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

- 17eb4d7: Add a Serply remote MCP server preset to the shipped MCP catalog for Google web, News, and Scholar search with a Serply API key.
- 8ef66cc: Replace the session sharing capability's enabled flag with required tenant or subject granularity across the API and UI contracts, and use subject granularity to enable user invitations.
- 63ab385: A session's `updated_at` now moves when its turn pauses, so a conversation waiting on the user rises in the session list. It still moves again when the turn finishes.
- d099d38: Call Zep through its official SDK for memory ingestion, summaries, search and saved notes, instead of hand-written HTTP requests.
- Updated dependencies [5714397]
- Updated dependencies [a966ce0]
- Updated dependencies [660f649]
- Updated dependencies [475c0c2]
- Updated dependencies [cadd0d1]
- Updated dependencies [1998de5]
- Updated dependencies [8ef66cc]
- Updated dependencies [63ab385]
  - @truefoundry/trueforge-sdk@0.185.0-rc.1
  - @truefoundry/trueforge-core@0.185.0-rc.1

## 0.184.0

### Patch Changes

- e05589c: Add long-term memory to chat sessions.

  - On a session's first turn, the user's memory summary is added once as a hidden message, capped at about 1,000 tokens.
  - UI chats and sessions on agents with `config.memory.enabled` get `memory_search` and `memory_add` tools on the main agent only; `memory_add` runs only when the user asks to remember something.
  - Memory works in TrueFoundry mode only, behind the `TRUEFOUNDRY_MEMORY_*` settings and the tenant allowlist.
  - Saving an agent or inline spec that turns memory on while it is unavailable for the deployment or tenant returns 422.

- 379d26a: Default the model HTTP header timeout to 20 seconds in the core client and server configuration. Keep the model body timeout at 120 seconds and preserve the environment override.
- 7255130: Add indexes for agent-filtered session listing, the sandbox environment pending-build poll, and MCP OAuth pending authorizations by server.
- f3998c9: Gate Environments chrome and CRUD on provider env support: hide UI and return 422 when the shared sandbox has no snapshot/env concept. Capabilities expose `sandbox.environments.enabled` for that gate.
- a313ffd: Sandbox environments created or updated in TrueFoundry mode now store `type: truefoundry` while `sandbox_provider` keeps the backing provider (e.g. Daytona). A TrueFoundry-mode-only migration backfills `type` on existing environment versions.
- 6e3a320: Limit frontend Sentry tracing to session API calls, one trace per call, and record SSE first-chunk latency, stall count and stream errors as span attributes.
- 1b30b71: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.
- 9c116a9: Prepend `user-agent: trueforge/<version>` on model and MCP outbound fetches (via `OutboundFetchOptions.userAgent`) and on ServiceFoundry server calls so TrueFoundry can identify TrueForge traffic and its version.
- 033a3c1: Add long-term memory ingestion behind `TRUEFOUNDRY_MEMORY_ENABLED` (TrueFoundry mode only, off by default), configured like the shared sandbox with `TRUEFOUNDRY_MEMORY_PROVIDER` (`zep`), `TRUEFOUNDRY_MEMORY_API_KEY` an optional `TRUEFOUNDRY_MEMORY_SERVER_URL` and optional `TRUEFOUNDRY_MEMORY_SETTINGS` JSON for the loop, for the tenants in `TRUEFOUNDRY_MEMORY_TENANT_ALLOWLIST` (every tenant when it is empty). Only ids reach Zep, never a user's or agent's name: Zep users map back to TrueForge users through their metadata. A `memory-ingest` controller loop sends finished UI chats, and sessions on registry agents whose manifest enables memory, to Zep: user messages, `ask_user_question` answers and the final agent reply (context only). Progress is kept in a new `memory_ingest_cursor` table. Export `ASK_USER_QUESTION_TOOL_NAME` from core.
- Updated dependencies [e05589c]
- Updated dependencies [379d26a]
- Updated dependencies [f3998c9]
- Updated dependencies [1b30b71]
- Updated dependencies [9c116a9]
- Updated dependencies [033a3c1]
  - @truefoundry/trueforge-core@0.184.0
  - @truefoundry/trueforge-sdk@0.184.0

## 0.184.0-rc.1

### Patch Changes

- e05589c: Add long-term memory to chat sessions.

  - On a session's first turn, the user's memory summary is added once as a hidden message, capped at about 1,000 tokens.
  - UI chats and sessions on agents with `config.memory.enabled` get `memory_search` and `memory_add` tools on the main agent only; `memory_add` runs only when the user asks to remember something.
  - Memory works in TrueFoundry mode only, behind the `TRUEFOUNDRY_MEMORY_*` settings and the tenant allowlist.
  - Saving an agent or inline spec that turns memory on while it is unavailable for the deployment or tenant returns 422.

- 379d26a: Default the model HTTP header timeout to 20 seconds in the core client and server configuration. Keep the model body timeout at 120 seconds and preserve the environment override.
- 7255130: Add indexes for agent-filtered session listing, the sandbox environment pending-build poll, and MCP OAuth pending authorizations by server.
- f3998c9: Gate Environments chrome and CRUD on provider env support: hide UI and return 422 when the shared sandbox has no snapshot/env concept. Capabilities expose `sandbox.environments.enabled` for that gate.
- a313ffd: Sandbox environments created or updated in TrueFoundry mode now store `type: truefoundry` while `sandbox_provider` keeps the backing provider (e.g. Daytona). A TrueFoundry-mode-only migration backfills `type` on existing environment versions.
- 6e3a320: Limit frontend Sentry tracing to session API calls, one trace per call, and record SSE first-chunk latency, stall count and stream errors as span attributes.
- 1b30b71: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.
- 9c116a9: Prepend `user-agent: trueforge/<version>` on model and MCP outbound fetches (via `OutboundFetchOptions.userAgent`) and on ServiceFoundry server calls so TrueFoundry can identify TrueForge traffic and its version.
- 033a3c1: Add long-term memory ingestion behind `TRUEFOUNDRY_MEMORY_ENABLED` (TrueFoundry mode only, off by default), configured like the shared sandbox with `TRUEFOUNDRY_MEMORY_PROVIDER` (`zep`), `TRUEFOUNDRY_MEMORY_API_KEY` an optional `TRUEFOUNDRY_MEMORY_SERVER_URL` and optional `TRUEFOUNDRY_MEMORY_SETTINGS` JSON for the loop, for the tenants in `TRUEFOUNDRY_MEMORY_TENANT_ALLOWLIST` (every tenant when it is empty). Only ids reach Zep, never a user's or agent's name: Zep users map back to TrueForge users through their metadata. A `memory-ingest` controller loop sends finished UI chats, and sessions on registry agents whose manifest enables memory, to Zep: user messages, `ask_user_question` answers and the final agent reply (context only). Progress is kept in a new `memory_ingest_cursor` table. Export `ASK_USER_QUESTION_TOOL_NAME` from core.
- Updated dependencies [e05589c]
- Updated dependencies [379d26a]
- Updated dependencies [f3998c9]
- Updated dependencies [1b30b71]
- Updated dependencies [9c116a9]
- Updated dependencies [033a3c1]
  - @truefoundry/trueforge-core@0.184.0-rc.1
  - @truefoundry/trueforge-sdk@0.184.0-rc.1

## 0.183.0

### Patch Changes

- 65078a1: Add optional Sentry error reporting to the frontend, enabled by the VITE_SENTRY_DSN build arg. Trace user-triggered API calls (session create, turn streams) in Sentry.
- 6a014b6: Mark sandbox env builds failed on Daytona 4xx (e.g. over provider resource caps), lower default env resource caps to 4 CPU / 8 GiB / 10 GiB, and name the Helm controller container trueforge-controller.
- 5d9f7e1: Limit frontend Sentry tracing to session API calls, one trace per call, and record SSE first-chunk latency, stall count and stream errors as span attributes.
- 4d0c0f9: Session grants now give read access, and sharing with everyone in the tenant is a `tenant` grant. `Session.shared` reflects the tenant grant, and the deprecated `PATCH /sessions/{id} { shared }` now grants or revokes it. Adds the `session_sharing.enabled` capability.
- 61872ac: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.
- a718e71: Accept `x-tfg-tools` as an array of MCP tool definitions (`inputSchema`, optional `outputSchema`) on a TrueFoundry-mode turn. The header is read by a per-request store and mounted on the main thread through `TurnResourceResolver`. Local tool lists keep `outputSchema` and `annotations`.
- Updated dependencies [e7c661a]
- Updated dependencies [4d0c0f9]
- Updated dependencies [61872ac]
- Updated dependencies [a718e71]
  - @truefoundry/trueforge-core@0.183.0
  - @truefoundry/trueforge-sdk@0.183.0

## 0.183.0-rc.3

### Patch Changes

- 61872ac: Add a tenant-wide web search switch stored in the new `configuration` table, with `GET` and `PATCH /api/v1/settings/configuration` behind an admin gate. Capabilities and session or agent writes follow it, so web search cannot be turned on while the switch is off; a spec that already has it on keeps it, which also leaves existing agents and their schedules running. The `settings` capability now reports one entry per settings section with its own `enabled` and `manage_providers`. Catalog settings routes that the deployment does not own answer 422 naming the route, where they previously answered 403.
- Updated dependencies [61872ac]
  - @truefoundry/trueforge-sdk@0.183.0-rc.1

## 0.183.0-rc.2

### Patch Changes

- 5d9f7e1: Limit frontend Sentry tracing to session API calls, one trace per call, and record SSE first-chunk latency, stall count and stream errors as span attributes.

## 0.183.0-rc.1

### Patch Changes

- 65078a1: Add optional Sentry error reporting to the frontend, enabled by the VITE_SENTRY_DSN build arg. Trace user-triggered API calls (session create, turn streams) in Sentry.
- 6a014b6: Mark sandbox env builds failed on Daytona 4xx (e.g. over provider resource caps), lower default env resource caps to 4 CPU / 8 GiB / 10 GiB, and name the Helm controller container trueforge-controller.
- 4d0c0f9: Session grants now give read access, and sharing with everyone in the tenant is a `tenant` grant. `Session.shared` reflects the tenant grant, and the deprecated `PATCH /sessions/{id} { shared }` now grants or revokes it. Adds the `session_sharing.enabled` capability.
- a718e71: Accept `x-tfg-tools` as an array of MCP tool definitions (`inputSchema`, optional `outputSchema`) on a TrueFoundry-mode turn. The header is read by a per-request store and mounted on the main thread through `TurnResourceResolver`. Local tool lists keep `outputSchema` and `annotations`.
- Updated dependencies [e7c661a]
- Updated dependencies [4d0c0f9]
- Updated dependencies [a718e71]
  - @truefoundry/trueforge-core@0.183.0-rc.1

## 0.182.0

### Patch Changes

- 3a73934: Use an explicit server or controller resources table as-is, then resourceTierOverride, then global.resourceTier. The default tier is small.
- 7b325d9: Drop the redundant `last_turn_id` column from sessions; the session tip is now read from `last_turn_details.id`.
- 92748e0: Add an EvoLink remote MCP server preset to the shipped MCP catalog, signed in with OAuth dynamic client registration, so users can generate images, video, music and speech with 150+ models.
- 6b40e15: Add optional Sentry error reporting to the frontend, enabled by the VITE_SENTRY_DSN build arg. Trace user-triggered API calls (session create, turn streams) in Sentry.
- f91d0c3: Send `x-tfy-conversation-id` (session id) on gateway model/MCP calls alongside `tfg.session_id` metadata.
- b094bff: Vulnerability fix: rebuild against remirrored `tfy-internal/node:24` / `:24-dev` (verified Node v24.22.1) so published images pick up the updated ECR Node base.
- 8d3413a: Mark sandbox env builds failed on Daytona 4xx (e.g. over provider resource caps), lower default env resource caps to 4 CPU / 8 GiB / 10 GiB, and name the Helm controller container trueforge-controller.
- 6722969: Add session grants API (share, list, revoke) and user listing.
- ae7c705: Session grants now give read access, and sharing with everyone in the tenant is a `tenant` grant. `Session.shared` reflects the tenant grant, and the deprecated `PATCH /sessions/{id} { shared }` now grants or revokes it. Adds the `session_sharing.enabled` capability.
- 141b33a: Backfill `tfg.source: ui` session metadata on existing non-scheduled sessions so they stay in Chat History once it filters on that key.
- e87e9f2: Accept `x-tfg-tools` as an array of MCP tool definitions (`inputSchema`, optional `outputSchema`) on a TrueFoundry-mode turn. The header is read by a per-request store and mounted on the main thread through `TurnResourceResolver`. Local tool lists keep `outputSchema` and `annotations`.
- Updated dependencies [7a7a0b6]
- Updated dependencies [7b325d9]
- Updated dependencies [e6a2e9e]
- Updated dependencies [cf786ee]
- Updated dependencies [6722969]
- Updated dependencies [ae7c705]
- Updated dependencies [e87e9f2]
  - @truefoundry/trueforge-core@0.182.0
  - @truefoundry/trueforge-sdk@0.182.0

## 0.182.0-rc.4

### Patch Changes

- 6b40e15: Add optional Sentry error reporting to the frontend, enabled by the VITE_SENTRY_DSN build arg. Trace user-triggered API calls (session create, turn streams) in Sentry.
- e87e9f2: Accept `x-tfg-tools` as an array of MCP tool definitions (`inputSchema`, optional `outputSchema`) on a TrueFoundry-mode turn. The header is read by a per-request store and mounted on the main thread through `TurnResourceResolver`. Local tool lists keep `outputSchema` and `annotations`.
- Updated dependencies [e87e9f2]
  - @truefoundry/trueforge-core@0.182.0-rc.3

## 0.182.0-rc.3

### Patch Changes

- 8d3413a: Mark sandbox env builds failed on Daytona 4xx (e.g. over provider resource caps), lower default env resource caps to 4 CPU / 8 GiB / 10 GiB, and name the Helm controller container trueforge-controller.

## 0.182.0-rc.2

### Patch Changes

- ae7c705: Session grants now give read access, and sharing with everyone in the tenant is a `tenant` grant. `Session.shared` reflects the tenant grant, and the deprecated `PATCH /sessions/{id} { shared }` now grants or revokes it. Adds the `session_sharing.enabled` capability.
- Updated dependencies [ae7c705]
  - @truefoundry/trueforge-core@0.182.0-rc.2

## 0.182.0-rc.1

### Patch Changes

- 3a73934: Use an explicit server or controller resources table as-is, then resourceTierOverride, then global.resourceTier. The default tier is small.
- 7b325d9: Drop the redundant `last_turn_id` column from sessions; the session tip is now read from `last_turn_details.id`.
- 92748e0: Add an EvoLink remote MCP server preset to the shipped MCP catalog, signed in with OAuth dynamic client registration, so users can generate images, video, music and speech with 150+ models.
- f91d0c3: Send `x-tfy-conversation-id` (session id) on gateway model/MCP calls alongside `tfg.session_id` metadata.
- b094bff: Vulnerability fix: rebuild against remirrored `tfy-internal/node:24` / `:24-dev` (verified Node v24.22.1) so published images pick up the updated ECR Node base.
- 6722969: Add session grants API (share, list, revoke) and user listing.
- 141b33a: Backfill `tfg.source: ui` session metadata on existing non-scheduled sessions so they stay in Chat History once it filters on that key.
- Updated dependencies [7a7a0b6]
- Updated dependencies [7b325d9]
- Updated dependencies [e6a2e9e]
- Updated dependencies [cf786ee]
- Updated dependencies [6722969]
  - @truefoundry/trueforge-core@0.182.0-rc.1
  - @truefoundry/trueforge-sdk@0.182.0-rc.1

## 0.181.0

### Patch Changes

- 8e2563e: Use an explicit server or controller resources table as-is, then resourceTierOverride, then global.resourceTier. The default tier is small.
- 9bed345: Emit `thread.context_compaction_started` / `thread.context_compaction_finished` around context compaction (trigger, usage, duration_ms).
- 67fc305: Default the reasoning effort to `medium` when the selected model offers it, instead of defaulting to the lowest effort. TrueFoundry model listing now passes `mergeParams` to the provider-integrations API so provider-level parameter defaults are included in each model's advertised parameters.
- f5427d9: Pass each MCP server's saved description into deferred tool instructions. A server with `preload: false` now shows its description before its tools are listed.
- a527e57: Send `x-tfy-forward-pings: true` on TrueFoundry-mode model invokes. Support per-call LLM `headers` and `metadata` (TrueFoundry folds metadata into `x-tfy-metadata`), and stamp `tfg.compaction: true` on context-compaction calls so those requests are visible in traces.
- 6f36cdd: Vulnerability fix: rebuild against remirrored `tfy-internal/node:24` / `:24-dev` (verified Node v24.22.1) so published images pick up the updated ECR Node base.
- d11b369: Add a keyless Keenable remote MCP server preset to the shipped MCP catalog so users can opt into Keenable web search alongside the existing presets.
- 288d76e: Add a `warning` field to models returned by `GET /api/v1/models` when reasoning effort or context length is not configured, noting it may affect TrueForge performance.
- 4682d87: Bump npm-security dependencies: `@modelcontextprotocol/sdk`, `hono`, and `undici`.
- e0566ef: Record outbound HTTP, model calls, MCP, harness limits, tool-call duration, active threads, turn lifetime, Parallel web search, ServiceFoundry requests, and Postgres query duration on the existing Prometheus scrape. Daytona and Redis SDK meters are included on that same scrape.
- 0c071f6: Default reasoning effort now follows `medium` → `high` → `low` in both the draft (New Chat) composer and the agent builder (Agent Config) when the selected model does not offer `medium`, instead of falling back to the lowest offered effort.
- f5d3b75: Reject backslash and control-character open redirects in OIDC `return_to` handling.
- 90c7b1c: Unify admin checks with `hasAdminRole` (tenant-admin in TrueFoundry) and gate sandbox environment create to admins while allowing the creator or an admin to update or delete. Expose schedule and sandbox environment `MANAGE`/`DELETE` (and tenant `sandbox_environment` `CREATE`) via list-permissions so the UI matches the API; settings access remains disabled in TrueFoundry via `canAccessSettings`.
- 5bb093e: Schedule runs now return `session_id`, the session each run created, so clients can open a run's
  session. Existing runs are backfilled; runs without a session return `null`.
- 82e50e2: Report logged failures to Sentry except HTTP statuses from 200 through 499, including when that status sits on a wrapped cause. The log message is the Sentry title, and the thrown error is the cause and stack. Those events include the active tenant, request, session, and turn ids. Printed lines omit that marker even when Sentry is off.
- c21132e: Sessions now return `last_turn_details` (`{ id, state: { status } }`, null before the first turn), kept in sync as the last turn changes status. Existing sessions are backfilled.
- 012f8fc: Block HTTPS-to-HTTP redirects in the outbound SSRF-guarded fetch so cleartext downgrades cannot follow a secure hop.
- Updated dependencies [5bb093e]
- Updated dependencies [9bed345]
- Updated dependencies [f5427d9]
- Updated dependencies [a527e57]
- Updated dependencies [7318806]
- Updated dependencies [fcb48de]
- Updated dependencies [6247d67]
- Updated dependencies [4682d87]
- Updated dependencies [e0566ef]
- Updated dependencies [90c7b1c]
- Updated dependencies [82e50e2]
- Updated dependencies [c21132e]
- Updated dependencies [012f8fc]
  - @truefoundry/trueforge-sdk@0.181.0
  - @truefoundry/trueforge-core@0.181.0

## 0.181.0-rc.3

### Patch Changes

- 6f36cdd: Vulnerability fix: rebuild against remirrored `tfy-internal/node:24` / `:24-dev` (verified Node v24.22.1) so published images pick up the updated ECR Node base.

## 0.181.0-rc.2

### Patch Changes

- 8e2563e: Use an explicit server or controller resources table as-is, then resourceTierOverride, then global.resourceTier. The default tier is small.

## 0.181.0-rc.1

### Patch Changes

- 9bed345: Emit `thread.context_compaction_started` / `thread.context_compaction_finished` around context compaction (trigger, usage, duration_ms).
- 67fc305: Default the reasoning effort to `medium` when the selected model offers it, instead of defaulting to the lowest effort. TrueFoundry model listing now passes `mergeParams` to the provider-integrations API so provider-level parameter defaults are included in each model's advertised parameters.
- f5427d9: Pass each MCP server's saved description into deferred tool instructions. A server with `preload: false` now shows its description before its tools are listed.
- a527e57: Send `x-tfy-forward-pings: true` on TrueFoundry-mode model invokes. Support per-call LLM `headers` and `metadata` (TrueFoundry folds metadata into `x-tfy-metadata`), and stamp `tfg.compaction: true` on context-compaction calls so those requests are visible in traces.
- d11b369: Add a keyless Keenable remote MCP server preset to the shipped MCP catalog so users can opt into Keenable web search alongside the existing presets.
- 288d76e: Add a `warning` field to models returned by `GET /api/v1/models` when reasoning effort or context length is not configured, noting it may affect TrueForge performance.
- 4682d87: Bump npm-security dependencies: `@modelcontextprotocol/sdk`, `hono`, and `undici`.
- e0566ef: Record outbound HTTP, model calls, MCP, harness limits, tool-call duration, active threads, turn lifetime, Parallel web search, ServiceFoundry requests, and Postgres query duration on the existing Prometheus scrape. Daytona and Redis SDK meters are included on that same scrape.
- 0c071f6: Default reasoning effort now follows `medium` → `high` → `low` in both the draft (New Chat) composer and the agent builder (Agent Config) when the selected model does not offer `medium`, instead of falling back to the lowest offered effort.
- f5d3b75: Reject backslash and control-character open redirects in OIDC `return_to` handling.
- 90c7b1c: Unify admin checks with `hasAdminRole` (tenant-admin in TrueFoundry) and gate sandbox environment create to admins while allowing the creator or an admin to update or delete. Expose schedule and sandbox environment `MANAGE`/`DELETE` (and tenant `sandbox_environment` `CREATE`) via list-permissions so the UI matches the API; settings access remains disabled in TrueFoundry via `canAccessSettings`.
- 5bb093e: Schedule runs now return `session_id`, the session each run created, so clients can open a run's
  session. Existing runs are backfilled; runs without a session return `null`.
- 82e50e2: Report logged failures to Sentry except HTTP statuses from 200 through 499, including when that status sits on a wrapped cause. The log message is the Sentry title, and the thrown error is the cause and stack. Those events include the active tenant, request, session, and turn ids. Printed lines omit that marker even when Sentry is off.
- c21132e: Sessions now return `last_turn_details` (`{ id, state: { status } }`, null before the first turn), kept in sync as the last turn changes status. Existing sessions are backfilled.
- 012f8fc: Block HTTPS-to-HTTP redirects in the outbound SSRF-guarded fetch so cleartext downgrades cannot follow a secure hop.
- Updated dependencies [5bb093e]
- Updated dependencies [9bed345]
- Updated dependencies [f5427d9]
- Updated dependencies [a527e57]
- Updated dependencies [7318806]
- Updated dependencies [fcb48de]
- Updated dependencies [6247d67]
- Updated dependencies [4682d87]
- Updated dependencies [e0566ef]
- Updated dependencies [90c7b1c]
- Updated dependencies [82e50e2]
- Updated dependencies [c21132e]
- Updated dependencies [012f8fc]
  - @truefoundry/trueforge-sdk@0.181.0-rc.1
  - @truefoundry/trueforge-core@0.181.0-rc.1

## 0.180.0

### Patch Changes

- 36a0bfa: Preserve supervisord ENTRYPOINT on Daytona custom-environment buildInfo snapshots so the sandbox NATS bridge starts (Daytona otherwise defaults to sleep infinity).
- d233f44: Set Daytona `requestTimeoutMs` to 60s so the SDK applies a per-exec HTTP deadline (command timeout + 5s) and a hung toolbox response cannot leave a turn blocked without a tool.response.
- 0a1606d: Default the reasoning effort to `medium` when the selected model offers it, instead of defaulting to the lowest effort. TrueFoundry model listing now passes `mergeParams` to the provider-integrations API so provider-level parameter defaults are included in each model's advertised parameters.
- 0a42995: In TrueFoundry mode, `x-tfg-skills`, `x-tfg-mcp`, and `x-tfg-models` are allowed when creating an inline session, replacing its spec, or running a turn on it. Create and replace only use the headers to check the spec and do not save them. `x-tfg-skills` must list every skill as a git skill; registry skill ids are not accepted. MCP servers and models fall back to the registry when a name is missing. Other routes reject these headers.
- 3b2405e: Add tenant, request, session, and turn ids to server and controller logs so a failure can be filtered to one request or turn. Log lines no longer include the package version.
- ce2a843: Add newer model presets to the shipped model catalog for the providers it already lists.
- 26c77c4: Add optional AgentSpec-shaped `model` (`{ name: provider/model, params? }`) on `model.message` events, stamp it from the bound agent definition for new turns, and backfill the session tip turn's events / turn output from the session agent model FQN.
- 8cd3f33: Expose Prometheus request metrics at `GET /metrics` so a scraper can see rate, status, and latency for `/api` requests.
- f10e3b8: Default reasoning effort now follows `medium` → `high` → `low` in both the draft (New Chat) composer and the agent builder (Agent Config) when the selected model does not offer `medium`, instead of falling back to the lowest offered effort.
- d3d80a2: Use the `rediss://` URL scheme for standalone Redis when `REDIS_TLS_ENABLED` is true so TLS connections advertise the secure protocol in the connection URL.
- b037c92: Only validate `model.params.reasoning_effort` against a model's advertised efforts when that list is non-empty, so models without configured efforts no longer reject specs that set it.
- b575b9a: Compare the service API key with `crypto.timingSafeEqual` so a rejected credential does not leak how much of the key matched.
- 9208cc8: Allow tenant members to use sandbox environments created by other members while keeping update and delete actions restricted to the creator.
- 5da156a: Add a host-overridable Register Skills action next to the Skills modal title. The default slot waits for capabilities, routes to Settings → Skills or a platform URL, and hides when neither applies.
- eb5560c: Add a keyless You.com remote MCP server preset to the shipped MCP catalog so users can opt into You.com web search alongside the existing presets.
- Updated dependencies [5dd0089]
- Updated dependencies [36a0bfa]
- Updated dependencies [0a1606d]
- Updated dependencies [5fd9cca]
- Updated dependencies [26c77c4]
- Updated dependencies [be2bb87]
- Updated dependencies [248e768]
- Updated dependencies [05cef0b]
  - @truefoundry/trueforge-core@0.180.0
  - @truefoundry/trueforge-sdk@0.180.0

## 0.180.0-rc.4

### Patch Changes

- Updated dependencies [5fd9cca]
  - @truefoundry/trueforge-core@0.180.0-rc.3

## 0.180.0-rc.3

### Patch Changes

- f10e3b8: Default reasoning effort now follows `medium` → `high` → `low` in both the draft (New Chat) composer and the agent builder (Agent Config) when the selected model does not offer `medium`, instead of falling back to the lowest offered effort.

## 0.180.0-rc.2

### Patch Changes

- 0a1606d: Default the reasoning effort to `medium` when the selected model offers it (falling back to the lowest real effort otherwise), instead of defaulting to the lowest effort. TrueFoundry model listing now passes `mergeParams` to the provider-integrations API so provider-level parameter defaults are included in each model's advertised parameters.
- Updated dependencies [0a1606d]
  - @truefoundry/trueforge-core@0.180.0-rc.2

## 0.180.0-rc.1

### Patch Changes

- 36a0bfa: Preserve supervisord ENTRYPOINT on Daytona custom-environment buildInfo snapshots so the sandbox NATS bridge starts (Daytona otherwise defaults to sleep infinity).
- d233f44: Set Daytona `requestTimeoutMs` to 60s so the SDK applies a per-exec HTTP deadline (command timeout + 5s) and a hung toolbox response cannot leave a turn blocked without a tool.response.
- 0a42995: In TrueFoundry mode, `x-tfg-skills`, `x-tfg-mcp`, and `x-tfg-models` are allowed when creating an inline session, replacing its spec, or running a turn on it. Create and replace only use the headers to check the spec and do not save them. `x-tfg-skills` must list every skill as a git skill; registry skill ids are not accepted. MCP servers and models fall back to the registry when a name is missing. Other routes reject these headers.
- 3b2405e: Add tenant, request, session, and turn ids to server and controller logs so a failure can be filtered to one request or turn. Log lines no longer include the package version.
- ce2a843: Add newer model presets to the shipped model catalog for the providers it already lists.
- 26c77c4: Add optional AgentSpec-shaped `model` (`{ name: provider/model, params? }`) on `model.message` events, stamp it from the bound agent definition for new turns, and backfill the session tip turn's events / turn output from the session agent model FQN.
- 8cd3f33: Expose Prometheus request metrics at `GET /metrics` so a scraper can see rate, status, and latency for `/api` requests.
- d3d80a2: Use the `rediss://` URL scheme for standalone Redis when `REDIS_TLS_ENABLED` is true so TLS connections advertise the secure protocol in the connection URL.
- b037c92: Only validate `model.params.reasoning_effort` against a model's advertised efforts when that list is non-empty, so models without configured efforts no longer reject specs that set it.
- b575b9a: Compare the service API key with `crypto.timingSafeEqual` so a rejected credential does not leak how much of the key matched.
- 9208cc8: Allow tenant members to use sandbox environments created by other members while keeping update and delete actions restricted to the creator.
- 5da156a: Add a host-overridable Register Skills action next to the Skills modal title. The default slot waits for capabilities, routes to Settings → Skills or a platform URL, and hides when neither applies.
- eb5560c: Add a keyless You.com remote MCP server preset to the shipped MCP catalog so users can opt into You.com web search alongside the existing presets.
- Updated dependencies [5dd0089]
- Updated dependencies [36a0bfa]
- Updated dependencies [26c77c4]
- Updated dependencies [be2bb87]
- Updated dependencies [248e768]
- Updated dependencies [05cef0b]
  - @truefoundry/trueforge-core@0.180.0-rc.1

## 0.179.0

### Patch Changes

- 97f7d7f: Bump `@modelcontextprotocol/sdk` from 1.30.1 to 1.31.0.
- bbe23c8: Preserve supervisord ENTRYPOINT on Daytona custom-environment buildInfo snapshots so the sandbox NATS bridge starts (Daytona otherwise defaults to sleep infinity).
- f975575: On Daytona sandbox create, reactivate inactive snapshots with a clear retry error, and raise a P1 for unexpected create failures (not authz).
- 6a38bc1: Map Daytona sandbox-environment secret sync HTTP 4xx failures to 422 instead of 502.
- 95f5c5c: Remove the sandbox-environments frontend feature flag and always enable environments UI.
- 8cc8453: Log a traceback for every error that leaves the server as a non-2xx response. Thrown `HTTPException`s below 500 were returned with nothing in the log but the access-log line, so a 400/422/424 could not be traced to the code that raised it. Route handlers that caught an error and converted it into a client error now rethrow it as an `HTTPException` carrying the original as `cause`, and OpenAPI request validation throws instead of answering directly, so the app error handler is the one place that builds the error envelope and logs it. Each line carries method, path, status, the error chain, and the stack. When the handler rethrows with `cause`, the traceback includes the route throw and each cause stack. Routine `401`/`403`/`404` rejections stay at debug level.
- e1f470f: Raise the default model HTTP headers and body timeouts to 2 minutes so slow first-token and idle stream responses are not dropped.
- f072150: Remove `AUTOMATICALLY_MOVE_TRUEFORGE_TABLES_FROM_PUBLIC_TO_TRUEFORGE_SCHEMA` and the Postgres bootstrap that moved public tables into `POSTGRES_SCHEMA`; schema creation stays with the Migrator and init migration.
- ee3cbc4: Remove the internal ServiceFoundry agent and session import API used for the TrueFoundry to TrueForge backfill, including the unused managed-agent ID passed on agent create.
- 694a572: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- e25945d: Add configurable sandbox resource caps and limit environment variable and secret names in the UI.
- 87634d8: Truncate derived session titles on grapheme boundaries so emoji clusters are never split, and leave
  the title unset when nothing fits instead of storing a blank value.
- a2f2877: Allow tenant members to use sandbox environments created by other members while keeping update and delete actions restricted to the creator.
- Updated dependencies [97f7d7f]
- Updated dependencies [bbe23c8]
- Updated dependencies [f975575]
- Updated dependencies [8cc8453]
- Updated dependencies [e1f470f]
- Updated dependencies [694a572]
- Updated dependencies [bbe23c8]
  - @truefoundry/trueforge-core@0.179.0
  - @truefoundry/trueforge-sdk@0.179.0

## 0.179.0-rc.3

### Patch Changes

- a2f2877: Allow tenant members to use sandbox environments created by other members while keeping update and delete actions restricted to the creator.

## 0.179.0-rc.2

### Patch Changes

- bbe23c8: Preserve supervisord ENTRYPOINT on Daytona custom-environment buildInfo snapshots so the sandbox NATS bridge starts (Daytona otherwise defaults to sleep infinity).
- Updated dependencies [bbe23c8]
- Updated dependencies [bbe23c8]
  - @truefoundry/trueforge-core@0.179.0-rc.2

## 0.179.0-rc.1

### Patch Changes

- 97f7d7f: Bump `@modelcontextprotocol/sdk` from 1.30.1 to 1.31.0.
- f975575: On Daytona sandbox create, reactivate inactive snapshots with a clear retry error, and raise a P1 for unexpected create failures (not authz).
- 6a38bc1: Map Daytona sandbox-environment secret sync HTTP 4xx failures to 422 instead of 502.
- 95f5c5c: Remove the sandbox-environments frontend feature flag and always enable environments UI.
- 8cc8453: Log a traceback for every error that leaves the server as a non-2xx response. Thrown `HTTPException`s below 500 were returned with nothing in the log but the access-log line, so a 400/422/424 could not be traced to the code that raised it. Route handlers that caught an error and converted it into a client error now rethrow it as an `HTTPException` carrying the original as `cause`, and OpenAPI request validation throws instead of answering directly, so the app error handler is the one place that builds the error envelope and logs it. Each line carries method, path, status, the error chain, and the stack. When the handler rethrows with `cause`, the traceback includes the route throw and each cause stack. Routine `401`/`403`/`404` rejections stay at debug level.
- e1f470f: Raise the default model HTTP headers and body timeouts to 2 minutes so slow first-token and idle stream responses are not dropped.
- f072150: Remove `AUTOMATICALLY_MOVE_TRUEFORGE_TABLES_FROM_PUBLIC_TO_TRUEFORGE_SCHEMA` and the Postgres bootstrap that moved public tables into `POSTGRES_SCHEMA`; schema creation stays with the Migrator and init migration.
- ee3cbc4: Remove the internal ServiceFoundry agent and session import API used for the TrueFoundry to TrueForge backfill, including the unused managed-agent ID passed on agent create.
- 694a572: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- e25945d: Add configurable sandbox resource caps and limit environment variable and secret names in the UI.
- 87634d8: Truncate derived session titles on grapheme boundaries so emoji clusters are never split, and leave
  the title unset when nothing fits instead of storing a blank value.
- Updated dependencies [97f7d7f]
- Updated dependencies [f975575]
- Updated dependencies [8cc8453]
- Updated dependencies [e1f470f]
- Updated dependencies [694a572]
  - @truefoundry/trueforge-core@0.179.0-rc.1
  - @truefoundry/trueforge-sdk@0.179.0-rc.1

## 0.178.0

### Patch Changes

- 93824b0: Map Daytona sandbox-environment secret sync HTTP 4xx failures to 422 instead of 502.
- 8578796: Remove the sandbox-environments frontend feature flag and always enable environments UI.
- 5300f50: Add a frontend feature flag for sandbox-environment management.
- 8b6c4bf: Raise the default model HTTP body timeout to 60s and shorten the default MCP request timeout to 2 minutes.
- b6a7781: Raise the default model HTTP headers timeout to 60 seconds so slow first-token responses are not dropped.
- 06884d0: Raise the default model HTTP headers and body timeouts to 2 minutes so slow first-token and idle stream responses are not dropped.
- 9bb142d: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- 8578796: Add configurable sandbox resource caps and limit environment variable and secret names in the UI.
- 8d39138: Add a host-pluggable analytics contract (`analytics.track` / `AnalyticsProvider`) with a shared event catalog and first-wave click instrumentation. Hosts own the vendor sink; the SDK never ships PostHog.
- d6b1389: Time out a hung create-turn SSE write so turn drain and subscribe dual-writes keep running.
- Updated dependencies [8c24138]
- Updated dependencies [8b6c4bf]
- Updated dependencies [8c24138]
- Updated dependencies [b6a7781]
- Updated dependencies [06884d0]
- Updated dependencies [9bb142d]
  - @truefoundry/trueforge-sdk@0.178.0
  - @truefoundry/trueforge-core@0.178.0

## 0.178.0-rc.4

### Patch Changes

- 06884d0: Raise the default model HTTP headers and body timeouts to 2 minutes so slow first-token and idle stream responses are not dropped.
- Updated dependencies [06884d0]
  - @truefoundry/trueforge-core@0.178.0-rc.2

## 0.178.0-rc.3

### Patch Changes

- 93824b0: Map Daytona sandbox-environment secret sync HTTP 4xx failures to 422 instead of 502.
- 9bb142d: Reject duplicate sandbox environment names on create (POST) instead of overwriting via upsert.
- Updated dependencies [9bb142d]
  - @truefoundry/trueforge-sdk@0.178.0-rc.2

## 0.178.0-rc.2

### Patch Changes

- 8578796: Remove the sandbox-environments frontend feature flag and always enable environments UI.
- 8578796: Add configurable sandbox resource caps and limit environment variable and secret names in the UI.

## 0.178.0-rc.1

### Patch Changes

- 5300f50: Add a frontend feature flag for sandbox-environment management.
- 8b6c4bf: Raise the default model HTTP body timeout to 60s and shorten the default MCP request timeout to 2 minutes.
- b6a7781: Raise the default model HTTP headers timeout to 60 seconds so slow first-token responses are not dropped.
- 8d39138: Add a host-pluggable analytics contract (`analytics.track` / `AnalyticsProvider`) with a shared event catalog and first-wave click instrumentation. Hosts own the vendor sink; the SDK never ships PostHog.
- d6b1389: Time out a hung create-turn SSE write so turn drain and subscribe dual-writes keep running.
- Updated dependencies [8c24138]
- Updated dependencies [8b6c4bf]
- Updated dependencies [8c24138]
- Updated dependencies [b6a7781]
  - @truefoundry/trueforge-sdk@0.178.0-rc.1
  - @truefoundry/trueforge-core@0.178.0-rc.1

## 0.177.0

### Patch Changes

- 5b7abb6: Bump `monaco-editor` to `^0.57.0` to address known vulnerabilities, and point the frontend Monaco worker plugin at the 0.56+ export paths so production builds resolve workers correctly.
- 29e7aab: Add `DELETE` for settings catalog entries (model providers, MCP servers, skills), rejected with 409 naming the agents that still reference the entry; a model-provider update that drops a model in use is rejected the same way. Deleting an MCP server also clears its stored OAuth grants. Settings now confirms removals (including connectors) and keeps a refused removal's reason in the dialog; removing a provider's last model removes the provider. The connector list offers Connect on added-but-unauthenticated OAuth servers.
- 5b7abb6: Default sandbox environment on provider configure (with provider status-column drop), capabilities/resolve via default env status, and a controller loop that builds the latest pending environment version per env. Core: generic SandboxProvider/Sandbox, HarnessSandbox, and Daytona build/getBuildStatus on the provider.
- 5b7abb6: Bump dependencies to address known vulnerabilities (Dependabot), including `undici`, AI SDK providers, `zod`, and related transitive fixes.
- 5b7abb6: Stop `pnpm fetch` from leaving a full `node_modules/.pnpm` in the image store stage so the production install no longer copies build tooling (esbuild, TypeScript, etc.) into the runtime image.
- 968b883: Add a frontend feature flag for sandbox-environment management.
- 5b7abb6: Reset in-flight sub-agents and open tool calls when a turn starts with a user message, without emitting public thread.done for cancelled children.
- b9429a0: Raise the default model HTTP body timeout to 60s and shorten the default MCP request timeout to 2 minutes.
- fc99f4e: Raise the default model HTTP headers timeout to 60 seconds so slow first-token responses are not dropped.
- 4fde7e9: Split outbound HTTP into an agnostic SSRF `createOutboundFetch` plus separate generic/model/MCP Agents (`OUTBOUND_HTTP_*`, `MODEL_HTTP_*`, `MCP_HTTP_*`) with configurable connect/headers/body timeouts and retries.
- 5b7abb6: Add sandbox-environment CRUD (tables, PUT upsert, subject ownership, soft-delete). Versions land as `pending` for a future controller. AgentSpec `config.sandbox.environment_name` names a caller-owned env; name `default` is reserved; delete returns 409 while agents reference it. Turn create clones the env snapshot (when built) and applies resources, env vars, and networking.
- fde4d4a: Sync sandbox-environment networking secrets to Daytona org secrets on PUT (plaintext is never stored), keep Daytona refs in `sandbox_environment_secret`, and mount those secret names at sandbox create time.
- 5b7abb6: Treat `paused` as a live turn. `updateTurnNonTerminalState` switches `running` and `paused` and appends `turn.update` without session metrics. Terminal writes and `freezeAndGetTurn` accept a paused tip. `createTurn` rejects a paused predecessor until it is frozen. `updateTurnState` is now `updateTurnTerminalState`.
- b9429a0: Time out a hung create-turn SSE write so turn drain and subscribe dual-writes keep running.
- Updated dependencies [5b7abb6]
- Updated dependencies [5b7abb6]
- Updated dependencies [5b7abb6]
- Updated dependencies [5b7abb6]
- Updated dependencies [b9429a0]
- Updated dependencies [fc99f4e]
- Updated dependencies [4fde7e9]
- Updated dependencies [5b7abb6]
- Updated dependencies [fde4d4a]
- Updated dependencies [5b7abb6]
  - @truefoundry/trueforge-sdk@0.177.0
  - @truefoundry/trueforge-core@0.177.0

## 0.177.0-rc.4

### Patch Changes

- fc99f4e: Raise the default model HTTP headers timeout to 60 seconds so slow first-token responses are not dropped.
- Updated dependencies [fc99f4e]
  - @truefoundry/trueforge-core@0.177.0-rc.3

## 0.177.0-rc.3

### Patch Changes

- b9429a0: Raise the default model HTTP body timeout to 60s and shorten the default MCP request timeout to 2 minutes.
- b9429a0: Time out a hung create-turn SSE write so turn drain and subscribe dual-writes keep running.
- Updated dependencies [b9429a0]
  - @truefoundry/trueforge-core@0.177.0-rc.2

## 0.177.0-rc.2

### Patch Changes

- 968b883: Add a frontend feature flag for sandbox-environment management.

## 0.177.0-rc.1

### Patch Changes

- 5b7abb6: Bump `monaco-editor` to `^0.57.0` to address known vulnerabilities, and point the frontend Monaco worker plugin at the 0.56+ export paths so production builds resolve workers correctly.
- 29e7aab: Add `DELETE` for settings catalog entries (model providers, MCP servers, skills), rejected with 409 naming the agents that still reference the entry; a model-provider update that drops a model in use is rejected the same way. Deleting an MCP server also clears its stored OAuth grants. Settings now confirms removals (including connectors) and keeps a refused removal's reason in the dialog; removing a provider's last model removes the provider. The connector list offers Connect on added-but-unauthenticated OAuth servers.
- 5b7abb6: Default sandbox environment on provider configure (with provider status-column drop), capabilities/resolve via default env status, and a controller loop that builds the latest pending environment version per env. Core: generic SandboxProvider/Sandbox, HarnessSandbox, and Daytona build/getBuildStatus on the provider.
- 5b7abb6: Bump dependencies to address known vulnerabilities (Dependabot), including `undici`, AI SDK providers, `zod`, and related transitive fixes.
- 5b7abb6: Stop `pnpm fetch` from leaving a full `node_modules/.pnpm` in the image store stage so the production install no longer copies build tooling (esbuild, TypeScript, etc.) into the runtime image.
- 5b7abb6: Reset in-flight sub-agents and open tool calls when a turn starts with a user message, without emitting public thread.done for cancelled children.
- 4fde7e9: Split outbound HTTP into an agnostic SSRF `createOutboundFetch` plus separate generic/model/MCP Agents (`OUTBOUND_HTTP_*`, `MODEL_HTTP_*`, `MCP_HTTP_*`) with configurable connect/headers/body timeouts and retries.
- 5b7abb6: Add sandbox-environment CRUD (tables, PUT upsert, subject ownership, soft-delete). Versions land as `pending` for a future controller. AgentSpec `config.sandbox.environment_name` names a caller-owned env; name `default` is reserved; delete returns 409 while agents reference it. Turn create clones the env snapshot (when built) and applies resources, env vars, and networking.
- fde4d4a: Sync sandbox-environment networking secrets to Daytona org secrets on PUT (plaintext is never stored), keep Daytona refs in `sandbox_environment_secret`, and mount those secret names at sandbox create time.
- 5b7abb6: Treat `paused` as a live turn. `updateTurnNonTerminalState` switches `running` and `paused` and appends `turn.update` without session metrics. Terminal writes and `freezeAndGetTurn` accept a paused tip. `createTurn` rejects a paused predecessor until it is frozen. `updateTurnState` is now `updateTurnTerminalState`.
- Updated dependencies [5b7abb6]
- Updated dependencies [5b7abb6]
- Updated dependencies [5b7abb6]
- Updated dependencies [5b7abb6]
- Updated dependencies [4fde7e9]
- Updated dependencies [5b7abb6]
- Updated dependencies [fde4d4a]
- Updated dependencies [5b7abb6]
  - @truefoundry/trueforge-sdk@0.177.0-rc.1
  - @truefoundry/trueforge-core@0.177.0-rc.1

## 0.3.0

### Minor Changes

- 829ac6e: Add OSS web-search provider settings and catalog (Parallel): singleton settings/catalog APIs, optional API key, and UI adapter without mode config so built-in web search works outside TrueFoundry mode.
- cf55de9: Add Redis Sentinel + TLS with exclusive transport fail-fast (`REDIS_CONNECTION` DU). Redis is optional at config load for controller/migrate; server still requires it at connect. Sentinel shared-client errors no longer stop the peering heartbeat.

### Patch Changes

- 33cbe52: Default MCP tool approval to `@write` and `@destructive` again. Unlabeled tools still run without a pause unless named or covered by `@all`.
- a638cfc: Stop reflecting the raw token-exchange error into the OIDC failure redirect. The message carried upstream endpoint and issuer detail into the browser's address bar; failures now use the same generic `login_failed` reason as the other callback paths, with full detail kept in the server log.
- b440969: Accept `x-tfg-models` in TrueFoundry mode alongside `x-tfg-mcp` and `x-tfg-skills`: model providers a request defines by name, each an OpenAI-compatible endpoint with its own `base_url`, optional `auth.api_key`, and `models`. A spec's `provider/model` resolves against them for validation and turn execution, taking precedence over the tenant registry for that request only; unfiltered provider and model lists still show only configured resources.
- 8dd9bea: Bind MCP OAuth callbacks to the TrueForge session in the browser. Completing consent now requires an authenticated session whose subject matches the pending authorization's user, so a forwarded authorize URL cannot attach another user's grant to the initiator's account.
- 46c8280: Add newer model presets to the shipped model catalog for the providers it already lists.
- c023517: Add sandbox_environment / sandbox_environment_version tables and dummy CRUD APIs at `/api/v1/sandbox-environments`.
- 4726a31: Let a session owner mark a session shared so any subject in the tenant can read it by id, including turns and events (not subscribe or sandbox downloads).
- f98e575: Add Sentry for critical-flow error reporting (TrueFoundry auth-server or SENTRY_DSN init) with configurable additional tags.
- 0c82412: Add `POST /sessions/{session_id}/turns/{turn_id}/events` for tip HITL / policy events.
- 5adde28: Add `turn_inbound_events` store API for durable tip HITL send-event inbox (insert / list unconsumed / mark consumed), with Postgres and SQLite migrations.
- bbc4f7d: Add `user.mcp_auth_continue` (`{ "type": "user.mcp_auth_continue" }`) on POST `/events`, session events, and the SSE stream. Add paused to turn state.
- b342a21: Add `user.tool_approval_policy` send-event schema (`allow_session`, optional ISO `expire_at`). Send-only like `user.tool_approval` / `user.tool_response` — not on the durable stream.
- a855122: Rename the published runtime package to `@truefoundry/trueforge-assistant-ui-runtime`, move it into the TrueForge workspace, rename its public runtime APIs to TrueForge, and remove the legacy TrueFoundry server adapter and server configuration.
- e8c500b: Rename server mTLS env vars from `TRUEFORGE_MTLS_ENABLED` / `TRUEFORGE_MTLS_CERTS_DIR` to `MTLS_ENABLED` / `MTLS_CERTS_DIR`. Independent of ServiceFoundry `TRUEFOUNDRY_MTLS_*`.
- Updated dependencies [829ac6e]
- Updated dependencies [829ac6e]
- Updated dependencies [829ac6e]
- Updated dependencies [33cbe52]
- Updated dependencies [4726a31]
- Updated dependencies [0c82412]
- Updated dependencies [5adde28]
- Updated dependencies [bbc4f7d]
- Updated dependencies [b342a21]
- Updated dependencies [829ac6e]
- Updated dependencies [5b209be]
- Updated dependencies [829ac6e]
- Updated dependencies [cf55de9]
- Updated dependencies [1b1050a]
  - @truefoundry/trueforge-sdk@0.2.1
  - @truefoundry/trueforge-core@0.3.0

## 0.3.0-rc.0

### Minor Changes

- 829ac6e: Add OSS web-search provider settings and catalog (Parallel): singleton settings/catalog APIs, optional API key, and UI adapter without mode config so built-in web search works outside TrueFoundry mode.
- cf55de9: Add Redis Sentinel + TLS with exclusive transport fail-fast (`REDIS_CONNECTION` DU). Redis is optional at config load for controller/migrate; server still requires it at connect. Sentinel shared-client errors no longer stop the peering heartbeat.

### Patch Changes

- a855122: Rename the published runtime package to `@truefoundry/trueforge-assistant-ui-runtime`, move it into the TrueForge workspace, rename its public runtime APIs to TrueForge, and remove the legacy TrueFoundry server adapter and server configuration.
- e8c500b: Rename server mTLS env vars from `TRUEFORGE_MTLS_ENABLED` / `TRUEFORGE_MTLS_CERTS_DIR` to `MTLS_ENABLED` / `MTLS_CERTS_DIR`. Independent of ServiceFoundry `TRUEFOUNDRY_MTLS_*`.
- Updated dependencies [829ac6e]
- Updated dependencies [5b209be]
- Updated dependencies [829ac6e]
- Updated dependencies [cf55de9]
- Updated dependencies [1b1050a]
  - @truefoundry/trueforge-sdk@0.2.1-rc.0
  - @truefoundry/trueforge-core@0.3.0-rc.0

## 0.2.1

### Patch Changes

- 13c7c4f: Keep TrueFoundry gateway metadata out of the turns engine behind a required per-turn headers resolver, and keep stamping harness `tfg.*` metadata on schedule-run turns.
- 6a97f6a: Block RFC1918, CGNAT, reserved, link-local, and loopback destinations on outbound MCP and model-provider HTTP, plus in-cluster hostnames, with optional host allow/block lists and NETWORK_POLICY_ENABLED (default on).
- 6b9b981: Resolve TrueFoundry MCP OAuth redirect origin from a cached tenant control-plane URL lookup instead of request context.
- Updated dependencies [f905d9f]
- Updated dependencies [6a97f6a]
- Updated dependencies [e5e651c]
  - @truefoundry/trueforge-core@0.2.1

## 0.2.0

### Minor Changes

- 8491843: Add a slot-driven agent Metrics tab with aggregate cards, time-range filtering, and Harness-backed line charts.
- a70543b: Agent access is decided only by the `Authorizer`: standalone/OIDC lets everyone list and use agents and restricts update/delete to the creator; TrueFoundry uses external permissions api.

  You can read a session, turn, events, metrics, schedule, or its runs if you created it, or if you manage the named agent it is bound to. Creating still requires permission to use that agent. Only the creator can update, delete, or cancel a session, create a turn, or download sandbox files. Only the creator can update, delete, pause, resume, or run a schedule. An OIDC settings admin can no longer see other users' schedules.

- 1222563: Make the Postgres app schema configurable via `POSTGRES_SCHEMA` (default `trueforge`) for `search_path`, migrations, and schema bootstrap.
- 49164e7: Add optional mutual TLS for the HTTPS listener and schedule controller→server hop via `TRUEFORGE_MTLS_ENABLED` / `TRUEFORGE_MTLS_CERTS_DIR`. Off by default; independent of ServiceFoundry `TRUEFOUNDRY_MTLS_*`.
- 9bfcdaa: Replace string creator fields (`created_by` / `triggered_by`) with a non-null `created_by_subject` JSON object on agent, session, schedule, and schedule_run. Ownership and list filters use `tenant_id` + `created_by_subject.subject_id`.
- a3a1395: Adds first-class cron schedules for existing agents: persist them, manage them via /api/v1/schedules, validate cron policy at write time, and advance due runs through a single-dispatcher claim path.
- 4b1aa55: Enforce external agent authorization on agent list, get, snippets, update, delete, and referenced-agent use.
- 74eae6c: Remove pagination from list MCP servers across the API, SDK, and UI; return and search the complete configured MCP catalog client-side.
- 0297727: Add context-management compaction triggers with model-aware defaults and migrate persisted legacy token thresholds.
- ef316d2: Add optional `OIDC_ALLOWED_EMAILS` allowlist (exact addresses and `*` globs) so OIDC logins can be limited to approved emails or domains.
- 4b120b8: Schedule runs now execute through one internal API call authenticated with `TRUEFORGE_API_KEY`. The server loads the saved run, schedule, and agent, then uses one agent-scoped token for turn resources in TrueFoundry mode.
- 0453157: [truefoundry] Use ServiceFoundry dual vend-token response: authenticate as the agent for registry lookups, and as the user (with agent in `act`) for MCP authorize/auth status, gateway model api_key, and MCP invoke.
- 2025cef: Store Postgres app tables and Kysely migration bookkeeping in a dedicated `trueforge` schema, with an automatic one-time move from `public` so existing installs keep their data and migration history.
- 8f1a2dc: [truefoundry] Add a TrueFoundry-managed model registry. When `TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL` is set, models are listed from the TrueFoundry ServiceFoundry server and turns are routed through the tenant's default AI Gateway with the caller's token. Mutually exclusive with OIDC. Supports internal mutual TLS to the ServiceFoundry server via `TRUEFOUNDRY_MTLS_ENABLED`/`TRUEFOUNDRY_MTLS_CERTS_DIR`.
- 4137af1: Unify request-scoped RequestContext across standalone, OIDC, and TrueFoundry auth. `/auth/me` returns `{ data: { type, tenant_id, subject, roles } }` (`type` is `oidc-connected` | `default`; OpenAPI/SDK regen deferred to CI).
- e4c4b56: Add built-in web search/fetch system tools (Parallel via `parallel-web`), gated by `AgentSpec.config.web_search` (default off) and TrueFoundry-mode host env `TRUEFOUNDRY_WEB_SEARCH_PROVIDER`. New drafts seed `web_search.enabled` from `/capabilities` when a provider is configured.

### Patch Changes

- 12978ac: Accept `x-tfg-mcp` and `x-tfg-skills` in TrueFoundry mode: MCP servers and skills a request defines by name, taking precedence over the tenant registry for that request only. Both resolve for spec validation and turn execution; an unfiltered list still shows only configured resources, so request-scoped ones never appear in settings. Inline MCP credentials come from the manifest's own `auth.headers`, which lets a rotating token ride each turn.
- a09f2b1: fix(local-sandbox): allow SRT proxy sockets on Linux
- fad55d8: Persist turn ownership as `active_executor_id` on the turn row, mint plain ULID turn ids, and peer cancel via the DB owner instead of embedding the executor in the turn id.
- d89b2ff: Persist zero-initialized metrics on agent sessions.
- 172bf14: Add caller-scoped session metrics meters, charts, and chart-data under `/internal/metrics` via a server-owned `ISessionMetricsStore`.
- d89b2ff: Fold session metrics totals on createTurn and terminal writes.
- af40621: Add persisted `agent.metadata` on Postgres and SQLite; store `updateAgent` can patch manifest and/or metadata.
- 1c67237: Add agent `external_id` (`string | null` on create) with a tenant-scoped partial unique index (Postgres and SQLite).
- 38abb11: [truefoundry] Sync ServiceFoundry remote agents on create/update/delete and store the remote id in `external_id`. Filter `listAgents` by `external_ids`. Keep general ServiceFoundry HTTP at 10s and agent CRUD calls at 3s.
- 49360bc: Drop unused `agent.metadata`; remote identity is stored in `external_id`.
- 38abb11: Reject reserved agent names `tfg` and `trueforge` in create requests.
- 7968f59: [truefoundry] Use injected `db` for TrueFoundryAgentStore advisory-lock transactions.
- db37b6e: Sandbox skills: unify git and registry mounts onto `.tfy-desired-skills.json` (SkillMounter + skill_downloader), and always attach a mounter so existing skills are cleaned up.
- 762ecc0: [truefoundry] TrueFoundry skills catalog: proxy GET /skills and /skills/versions from ServiceFoundry; settings skill writes return 424. SkillManifest is a type-discriminated oneOf of GitSkill | TrueFoundryRegistrySkill (`type: truefoundry`; name is FQN, display_name is short). AvailableSkill exposes optional metadata (display_name, repository_name, version). AgentSpec skill refs allow opaque FQN names, optional preload (registry), and max 50. UI draft skill mounts map catalog `id` to AgentSpec `name`.
- fc38f74: AgentSpec skills: TrueFoundry save/turn resolve via SFY; standalone git validate/resolve on the skill store.
- 6c12e59: Constrain ResourceName (NameSchema) to hyphen-only 2–64 and migrate existing "."/"_" names.
- 584e815: Gate Save Agent (create) on tenant CREATE from list-permissions, keep Update Agent on agent MANAGE, unwrap `{ type, permissions }`, and bump `@truefoundry/assistant-ui-runtime` to `0.1.39`.
- a60f4c2: Add GET /api/v1/agents/{agent_id}/code-snippets with TypeScript TrueForge SDK stream and non-stream samples.
- 8c31eae: Persist top-level agent description and sync it to ServiceFoundry on create/update.
- 502699b: Include `token: "USER_API_KEY"` in TypeScript agent code snippets when OIDC or TrueFoundry auth is enabled.
- 4e72afc: Announce boot loading with a light-themed orb for contrast outside ThemeProvider.
- f2ca338: Show a spinner on the app boot screens instead of "Loading application…" text.
- 3539da2: Add `brand.mode` (`icon-title` | `icon-only` | `logo`) so hosts pick chrome look first; `name` always labels the mark, and `resolveBrandChrome` maps mode to layout chrome.
- 4c522e2: Bump `@truefoundry/assistant-ui-runtime` to `0.1.30`.
- 4c522e2: Bump `@truefoundry/assistant-ui-runtime` to `0.1.31`.
- fd1bf7f: Bump `@truefoundry/assistant-ui-runtime` to `0.1.38` for assistant completion timestamps and keep-alive turn streams on session switch.
- 4be60e7: Bump `@truefoundry/assistant-ui-runtime` to `0.1.41` for turn-scoped sandbox artifact downloads and to stop stale session history from merging after a session switch.
- 940c4e5: Prefer MCP Python SDK 2.0 snake_case tool annotation fields, with camelCase fallback for older SDKs, without changing destructive-tool detection behavior.
- 55cc5e7: Add a dedicated controller entry point (`dist/controller-main.js`) that runs the periodic control loops (schedule dispatch) as a single-replica process for distributed mode (`STANDALONE=false`). It targets the server API via the new `SERVER_URL` env (default `http://localhost:$PORT`). Standalone mode keeps running the controller inside the server process.
- ffcd60d: [truefoundry] Forward inbound `x-tfy-metadata` from create-turn to TrueFoundry-mode gateway calls, merged with harness session, turn, and agent ids.
- 629b6e9: Show Created by (avatar + name) on Agents and Schedules tables when creator info is present.
- 2dcb3a0: Add `created_by_me` to list sessions and list schedules so callers can restrict results to resources they created (excluding managed-agent visibility).
- 58940a7: Report a Daytona key that cannot register snapshots as missing key permissions (403) instead of an invalid API key (422), and name the grants to add in the Daytona dashboard.
- c40129c: Cap Daytona status-refresh calls at 1 minute so a stalled provider cannot hang request handlers.
- b32d2be: Filter chat history to sessions created by the current user, and bump `@truefoundry/assistant-ui-runtime` to `0.1.34`.
- a9430bd: Accept optional `base_url` on agent code-snippets (FE public host); fall back to request origin + `PUBLIC_BASE_URL` path.
- 9f3b4cd: Make optional `VITE_BASE_PATH` apply to both the UI public path and API/auth URLs (defaults to `/`).
- a655537: Update published dependency ranges (AI SDK, Hono, MCP SDK, Redis, assistant-ui, and related packages).
- 4e3b5be: [truefoundry] Forward session, turn, and agent context as `x-tfy-metadata` on TrueFoundry-mode model and MCP gateway calls.
- 4b120b8: [truefoundry] Use agent-scoped tokens for saved-agent turns in TrueFoundry mode while inline turns keep using the caller token.
- 349e420: Add internal POST /api/internal/import/agents and POST /sessions (snapshot) plus GET /checkpoint?tenant_id= for SF→TrueForge backfill. Import requires the service API key. Named session import links a local agent when present (or SF agent_id / dummy). Drafts use agent_spec; when SF also sends name/id those go in metadata. Checkpoint is per-tenant min created_at of imported sessions.
- 5ccac3d: Update /healthz to return JSON status and package version
- 4111287: Add POST `/api/internal/list-permissions` via `Authorizer.getPermissions` (owner grants for schedules/sessions; agents include `USE`, with TrueFoundry agents mapped from SFY `USE_AGENT`/`MANAGE_AGENT`/`DELETE_AGENT`).
- a000b47: List sessions accepts `metadata[key]=value` query params (OpenAPI deepObject) for exact metadata containment filtering. Bare JSON-string `metadata` query params are rejected. Metadata keys are limited to 32 characters and cannot include `[]` or whitespace so they do not collide with the bracket query form.
- 4e7b67a: Check live per-user MCP authentication before loading tools in the agent builder.
- 551b6a8: Default MCP tool approval to `@destructive` only. Selecting Other/read-only tools clears approval; selecting destructive tools keeps it on. Migrate mounts still carrying the old `@write`+`@destructive` default.
- 80d5bee: Move `resolveInvokeHeaders` onto `IMcpServerWithAuthStore` (not `IMcpServerStore`) so DB backends stay CRUD-only and turn/MCP invoke paths take the request-scoped with-auth store for configured headers and TrueFoundry gateway Bearer.
- c83145a: Abort remote MCP HTTP response bodies over 50MB (`MCP_TOOL_CALL_MAX_RESPONSE_BYTES`) so oversized tool results cannot OOM the process.
- 5ae0781: [truefoundry] TrueFoundry MCP OAuth authorize redirect uses the tenant `controlPlaneURL` from the session instead of the process `PUBLIC_BASE_URL` origin.
- 9501536: [truefoundry] Make MCPServerManifest a type-discriminated oneOf of RemoteMCPServerManifest and TrueFoundryMCPServerManifest.
- 541d65d: Split MCP server persistence (`IMcpServerStore`) from Connect UX auth (`IMcpServerWithAuthStore` / `McpServerWithAuthStore`) so DB backends stay CRUD + OAuth client columns while authorize/status/revoke compose in via a token store.
- fba6129: Require Node.js 22.14+ (`better-sqlite3` v13 is built for Node-API 10 and SIGSEGVs on 22.13 and below).
- 0ec8dc6: Omit session `total_cost_in_usd` when cost is unavailable (instead of defaulting to 0), matching turn metrics.
- dc2151f: Paginate `GET /api/v1/agents` with `limit` / `page_token` and a `pagination` envelope; optional `agent_name` filters by case-insensitive substring. Agents library uses rows-per-page and prev/next against the token-paginated API. Schedule create and the schedules listing agent filter use a searchable agent combobox backed by the same filtered list API.
- 2b6c566: Paginate `GET /api/v1/schedules/{schedule_id}/runs` with `limit` / `page_token` and a `pagination` envelope.
- c221ac6: Fail Postgres connects after 10s and log idle pool errors so a backend restart cannot crash the process.
- 7dc8757: Log while connecting to Postgres and Redis on startup, and skip access logs for `/assets/`.
- c4078c6: Apply Postgres TLS via Pool `ssl` like servicefoundry (`POSTGRES_SSL_MODE` + cert/key/CA paths), not `sslmode` on the URL.
- c65b813: Apply `POSTGRES_SSL_MODE` as `sslmode` on the Postgres connection URL.
- a1af95d: Add public GET /api/v1/mcp-servers/{name} returning the chat projection with live per-user auth_status.
- 9846d6d: Add Python TrueForge SDK stream and non-stream samples to agent Use in Code snippets, merging deltas with is_event_delta / merge_event_delta.
- f4fb4bd: Accept `DATABASE_URL` for hosted mode so managed Postgres (e.g. Railway) can be wired without discrete `POSTGRES_*` vars.
- a36ffaf: Namespace all Redis keys and pub/sub channels under `tfg:` so TrueForge can share a Redis instance without colliding with other apps.
- 555bef0: Allow sandbox artifact downloads to use paths relative to the sandbox working directory.
- 461166e: [truefoundry] Use agent name for ServiceFoundry remote agent description so save succeeds when instructions are empty.
- e307f15: Derive the UI public prefix from the pathname of `PUBLIC_BASE_URL` at process start so one published frontend can run behind any path-stripping proxy.
- a37cdea: Add NOT NULL `agent_id` on `schedule` (backfilled from `agent`), FK to `agent(id)` ON DELETE CASCADE (replacing the `(tenant_id, agent_name)` FK), and `(tenant_id, agent_id)` index for per-agent listing.
- 3bc2ed8: List schedules is token-paginated (`limit` / `page_token`) and filters by comma-separated `agent_names`.
- feb94aa: Add GET /api/v1/schedules/{schedule_id}/runs to list a schedule's runs (newest `scheduled_for` first), with the same creator-or-admin access as other schedule routes.
- 8e64757: Add POST /api/v1/schedules/runs to trigger an immediate schedule run
- bb8d3d3: Persist optional `reason` on schedule runs when hand-off fails. Exposed on ScheduleRun responses as nullable string.
- 4ced8ef: Dispatch schedule runs through the session/turn API: get-or-create a session keyed by run id, then create a turn only when that session has none.
- 38ce068: Add tenant-unique optional session `external_id`, `Sessions.getOrCreateByExternalId`, and an idempotent `POST /internal/sessions/get-or-create-by-external-id` endpoint and SDK method.
- b654052: Add caller-owned session `metadata` (`Record<string, string>` with size limits) on create, update, and read. Persist as a new `session.metadata` jsonb column; leave session `custom` unchanged.
- 4a91f47: Allow renaming sessions via `PATCH /api/v1/sessions/{session_id}` with an optional `title` (trimmed, 1–50 chars).
- 11865b4: Add optional session `source`. Persist as nullable JSONB with a list filter index; expose on session responses and list via `source_type` / `source_id`. Schedule dispatch sets source on create; public create/update do not accept it.
- 46fadce: [truefoundry] Point-lookup ServiceFoundry model integrations by provider account and model name, and fetch the full catalog in one unpaginated request.
- b601db8: Simplify agent Use In Code snippets to create/stream/print/map/merge events.
- 5b33ab6: [truefoundry] TrueFoundry skills: use caller JWT for catalog/validate; never agent vend tokens.
- 3c1d544: Fetch MCP servers and gateway installations in parallel.
- 3d385af: Cap SQLite leftover WAL at 64 MiB after checkpoint so a full disk cannot grow the WAL unbounded.
- 5e68fa4: [truefoundry] TrueFoundry-mode `/api/v1/auth/login` redirects to `PUBLIC_BASE_URL` origin + caller `return_to` (platform `/signin/external?redirectPath=…`).
- 1c16780: [truefoundry] TrueFoundry MCP: live SFY auth status on single-server GET and mid-turn authorize gating for every auth mode.
- 4c1260e: [truefoundry] Wire TrueFoundry MCP authorize, status, and delete through ServiceFoundry; stub list auth_status; gate oauth2 invoke mid-turn with authRequired; paginate MCP server lists. UI treats SFY consent `code`/`error` on the FE landing like local DCR success/failure.
- 32bf7d6: [truefoundry] TrueFoundry MCP invoke headers are owned by the MCP store (`resolveInvokeHeaders`), so gateway Bearer comes from the request-scoped store rather than being threaded through turn/tools APIs.
- 185dc04: Per-MCP-server request headers via `x-tfg-mcp-headers`, merged into the invoke headers for the named server. Lets a caller that authenticates as one identity give each MCP server the identity it should actually see.
- ac091cc: [truefoundry] TrueFoundry mode: shared Daytona sandbox via TRUEFOUNDRY_SANDBOX_* env and settings-server snapshot (lru-cache TTL).
- 5bc13d0: [truefoundry] Pass TrueFoundry agents metadata through TrueFoundry agent import.
- 44f9cbe: [truefoundry] TrueFoundry mode: env-backed Daytona | truefoundry sandbox via TRUEFOUNDRY_SANDBOX_* (static SETTINGS JSON). Settings OpenAPI stays Daytona-only (`SandboxProviderManifest`); truefoundry is store-internal (`StoredSandboxProviderManifest`).
- c77e7df: [truefoundry] TrueFoundry mode: optional `TRUEFOUNDRY_TENANT_ID_TO_ALLOWED_MODEL_PROVIDER_ACCOUNTS` JSON map of tenant id → provider account names to limit which virtual providers are listed per tenant.
- 4e72afc: Use an animated thinking orb for application boot and server initialization.
- f175245: [truefoundry] Add TrueFoundry-managed MCP list/get (SFY registry, gateway proxy URL, create/update 424).
- a655537: Add a `turn.update` event schema with paused/running status and `action_required_on_events`.
- 1b5b674: Add a host-overridable user avatar slot with initials and display-name chrome across every built-in layout, wired to the current authenticated frontend user.
- 5d72138: Keep `npx @truefoundry/trueforge` working on native Windows: import Kysely migrations with `pathToFileURL`, and keep sandbox guest paths POSIX. Source development stays Unix/WSL; CI also runs unit and SQLite store tests on Windows.
- Updated dependencies [354991d]
- Updated dependencies [fad55d8]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [d89b2ff]
- Updated dependencies [648273b]
- Updated dependencies [172bf14]
- Updated dependencies [d89b2ff]
- Updated dependencies [db37b6e]
- Updated dependencies [762ecc0]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [fc38f74]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [01ee934]
- Updated dependencies [a70543b]
- Updated dependencies [940c4e5]
- Updated dependencies [2dcb3a0]
- Updated dependencies [9bfcdaa]
- Updated dependencies [c40129c]
- Updated dependencies [a655537]
- Updated dependencies [4111287]
- Updated dependencies [a000b47]
- Updated dependencies [551b6a8]
- Updated dependencies [2cb51a5]
- Updated dependencies [74eae6c]
- Updated dependencies [c83145a]
- Updated dependencies [9501536]
- Updated dependencies [0297727]
- Updated dependencies [0ec8dc6]
- Updated dependencies [dc2151f]
- Updated dependencies [134dcb9]
- Updated dependencies [bf5233d]
- Updated dependencies [a36ffaf]
- Updated dependencies [52987a7]
- Updated dependencies [38ce068]
- Updated dependencies [b654052]
- Updated dependencies [11865b4]
- Updated dependencies [4c1260e]
- Updated dependencies [44f9cbe]
- Updated dependencies [ba79ce5]
- Updated dependencies [8f1a2dc]
- Updated dependencies [afe816e]
- Updated dependencies [f175245]
- Updated dependencies [a5f220f]
- Updated dependencies [a655537]
- Updated dependencies [e4c4b56]
- Updated dependencies [5d72138]
  - @truefoundry/trueforge-core@0.2.0
  - @truefoundry/trueforge-sdk@0.2.0

## 0.2.0-rc.14

### Patch Changes

- 5ae0781: [truefoundry] TrueFoundry MCP OAuth authorize redirect uses the tenant `controlPlaneURL` from the session instead of the process `PUBLIC_BASE_URL` origin.

## 0.2.0-rc.13

### Minor Changes

- e4c4b56: Add built-in web search/fetch system tools (Parallel via `parallel-web`), gated by `AgentSpec.config.web_search` (default off) and TrueFoundry-mode host env `TRUEFOUNDRY_WEB_SEARCH_PROVIDER`. New drafts seed `web_search.enabled` from `/capabilities` when a provider is configured.

### Patch Changes

- 4be60e7: Bump `@truefoundry/assistant-ui-runtime` to `0.1.41` for turn-scoped sandbox artifact downloads and to stop stale session history from merging after a session switch.
- 551b6a8: Default MCP tool approval to `@destructive` only. Selecting Other/read-only tools clears approval; selecting destructive tools keeps it on. Migrate mounts still carrying the old `@write`+`@destructive` default.
- c83145a: Abort remote MCP HTTP response bodies over 50MB (`MCP_TOOL_CALL_MAX_RESPONSE_BYTES`) so oversized tool results cannot OOM the process.
- 4a91f47: Allow renaming sessions via `PATCH /api/v1/sessions/{session_id}` with an optional `title` (trimmed, 1–50 chars).
- 3d385af: Cap SQLite leftover WAL at 64 MiB after checkpoint so a full disk cannot grow the WAL unbounded.
- a655537: Add a `turn.update` event schema with paused/running status and `action_required_on_events`.
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [551b6a8]
- Updated dependencies [c83145a]
- Updated dependencies [a655537]
- Updated dependencies [e4c4b56]
  - @truefoundry/trueforge-sdk@0.2.0-rc.9
  - @truefoundry/trueforge-core@0.2.0-rc.6

## 0.2.0-rc.12

### Patch Changes

- 584e815: Gate Save Agent (create) on tenant CREATE from list-permissions, keep Update Agent on agent MANAGE, unwrap `{ type, permissions }`, and bump `@truefoundry/assistant-ui-runtime` to `0.1.39`.
- ffcd60d: [truefoundry] Forward inbound `x-tfy-metadata` from create-turn to TrueFoundry-mode gateway calls, merged with harness session, turn, and agent ids.
- c221ac6: Fail Postgres connects after 10s and log idle pool errors so a backend restart cannot crash the process.
- 7dc8757: Log while connecting to Postgres and Redis on startup, and skip access logs for `/assets/`.
- c4078c6: Apply Postgres TLS via Pool `ssl` like servicefoundry (`POSTGRES_SSL_MODE` + cert/key/CA paths), not `sslmode` on the URL.
- Updated dependencies [01ee934]
- Updated dependencies [2cb51a5]
- Updated dependencies [bf5233d]
  - @truefoundry/trueforge-core@0.2.0-rc.5

## 0.2.0-rc.11

### Patch Changes

- fd1bf7f: Bump `@truefoundry/assistant-ui-runtime` to `0.1.38` for assistant completion timestamps and keep-alive turn streams on session switch.
- 9846d6d: Add Python TrueForge SDK stream and non-stream samples to agent Use in Code snippets, merging deltas with is_event_delta / merge_event_delta.
- c77e7df: [truefoundry] TrueFoundry mode: optional `TRUEFOUNDRY_TENANT_ID_TO_ALLOWED_MODEL_PROVIDER_ACCOUNTS` JSON map of tenant id → provider account names to limit which virtual providers are listed per tenant.
- Updated dependencies [648273b]
- Updated dependencies [134dcb9]
  - @truefoundry/trueforge-sdk@0.2.0-rc.8

## 0.2.0-rc.10

### Patch Changes

- Updated dependencies [648273b]
  - @truefoundry/trueforge-sdk@0.2.0-rc.7

## 0.2.0-rc.9

### Patch Changes

- 6c12e59: Constrain ResourceName (NameSchema) to hyphen-only 2–64 and migrate existing "."/"_" names.
- Updated dependencies [648273b]
  - @truefoundry/trueforge-sdk@0.2.0-rc.6

## 0.2.0-rc.8

### Patch Changes

- 5bc13d0: [truefoundry] Pass TrueFoundry agents metadata through TrueFoundry agent import.

## 0.2.0-rc.7

### Patch Changes

- 5bc13d0: [truefoundry] Pass collaborators through TrueFoundry agent import.

## 0.2.0-rc.6

### Minor Changes

- 0453157: [truefoundry] Use ServiceFoundry dual vend-token response: authenticate as the agent for registry lookups, and as the user (with agent in `act`) for MCP authorize/auth status, gateway model api_key, and MCP invoke.

### Patch Changes

- 8c31eae: Persist top-level agent description and sync it to ServiceFoundry on create/update.
- 4e3b5be: [truefoundry] Forward session, turn, and agent context as `x-tfy-metadata` on TrueFoundry-mode model and MCP gateway calls.
- 9501536: [truefoundry] Make MCPServerManifest a type-discriminated oneOf of RemoteMCPServerManifest and TrueFoundryMCPServerManifest.
- dc2151f: Paginate `GET /api/v1/agents` with `limit` / `page_token` and a `pagination` envelope; optional `agent_name` filters by case-insensitive substring. Agents library uses rows-per-page and prev/next against the token-paginated API. Schedule create and the schedules listing agent filter use a searchable agent combobox backed by the same filtered list API.
- Updated dependencies [648273b]
- Updated dependencies [9501536]
- Updated dependencies [dc2151f]
- Updated dependencies [ba79ce5]
  - @truefoundry/trueforge-sdk@0.2.0-rc.5
  - @truefoundry/trueforge-core@0.2.0-rc.4

## 0.2.0-rc.5

### Patch Changes

- 502699b: Include `token: "USER_API_KEY"` in TypeScript agent code snippets when OIDC or TrueFoundry auth is enabled.
- 4e72afc: Announce boot loading with a light-themed orb for contrast outside ThemeProvider.
- 4e72afc: Use an animated thinking orb for application boot and server initialization.

## 0.2.0-rc.4

### Minor Changes

- 4b120b8: Schedule runs now execute through one internal API call authenticated with `TRUEFORGE_API_KEY`. The server loads the saved run, schedule, and agent, then uses one agent-scoped token for turn resources in TrueFoundry mode.

### Patch Changes

- 629b6e9: Show Created by (avatar + name) on Agents and Schedules tables when creator info is present.
- Updated dependencies [648273b]
  - @truefoundry/trueforge-sdk@0.2.0-rc.4

## 0.2.0-rc.3

### Minor Changes

- 74eae6c: Remove pagination from list MCP servers across the API, SDK, and UI; return and search the complete configured MCP catalog client-side.

### Patch Changes

- db37b6e: Sandbox skills: unify git and registry mounts onto `.tfy-desired-skills.json` (SkillMounter + skill_downloader), and always attach a mounter so existing skills are cleaned up.
- 762ecc0: [truefoundry] TrueFoundry skills catalog: proxy GET /skills and /skills/versions from ServiceFoundry; settings skill writes return 424. SkillManifest is a type-discriminated oneOf of GitSkill | TrueFoundryRegistrySkill (`type: truefoundry`; name is FQN, display_name is short). AvailableSkill exposes optional metadata (display_name, repository_name, version). AgentSpec skill refs allow opaque FQN names, optional preload (registry), and max 50. UI draft skill mounts map catalog `id` to AgentSpec `name`.
- fc38f74: AgentSpec skills: TrueFoundry save/turn resolve via SFY; standalone git validate/resolve on the skill store.
- f2ca338: Show a spinner on the app boot screens instead of "Loading application…" text.
- 4c522e2: Bump `@truefoundry/assistant-ui-runtime` to `0.1.30`.
- 4c522e2: Bump `@truefoundry/assistant-ui-runtime` to `0.1.31`.
- b32d2be: Filter chat history to sessions created by the current user, and bump `@truefoundry/assistant-ui-runtime` to `0.1.34`.
- a9430bd: Accept optional `base_url` on agent code-snippets (FE public host); fall back to request origin + `PUBLIC_BASE_URL` path.
- 349e420: Add internal POST /api/internal/import/agents and POST /sessions (snapshot) plus GET /checkpoint?tenant_id= for SF→TrueForge backfill. Import requires the service API key. Named session import links a local agent when present (or SF agent_id / dummy). Drafts use agent_spec; when SF also sends name/id those go in metadata. Checkpoint is per-tenant min created_at of imported sessions.
- 4111287: Add POST `/api/internal/list-permissions` via `Authorizer.getPermissions` (owner grants for schedules/sessions; agents include `USE`, with TrueFoundry agents mapped from SFY `USE_AGENT`/`MANAGE_AGENT`/`DELETE_AGENT`).
- 4e7b67a: Check live per-user MCP authentication before loading tools in the agent builder.
- 2b6c566: Paginate `GET /api/v1/schedules/{schedule_id}/runs` with `limit` / `page_token` and a `pagination` envelope.
- a1af95d: Add public GET /api/v1/mcp-servers/{name} returning the chat projection with live per-user auth_status.
- a36ffaf: Namespace all Redis keys and pub/sub channels under `tfg:` so TrueForge can share a Redis instance without colliding with other apps.
- 555bef0: Allow sandbox artifact downloads to use paths relative to the sandbox working directory.
- e307f15: Derive the UI public prefix from the pathname of `PUBLIC_BASE_URL` at process start so one published frontend can run behind any path-stripping proxy.
- bb8d3d3: Persist optional `reason` on schedule runs when hand-off fails. Exposed on ScheduleRun responses as nullable string.
- 46fadce: [truefoundry] Point-lookup ServiceFoundry model integrations by provider account and model name, and fetch the full catalog in one unpaginated request.
- b601db8: Simplify agent Use In Code snippets to create/stream/print/map/merge events.
- 5b33ab6: [truefoundry] TrueFoundry skills: use caller JWT for catalog/validate; never agent vend tokens.
- 5e68fa4: [truefoundry] TrueFoundry-mode `/api/v1/auth/login` redirects to `PUBLIC_BASE_URL` origin + caller `return_to` (platform `/signin/external?redirectPath=…`).
- 1c16780: [truefoundry] TrueFoundry MCP: live SFY auth status on single-server GET and mid-turn authorize gating for every auth mode.
- 44f9cbe: [truefoundry] TrueFoundry mode: env-backed Daytona | truefoundry sandbox via TRUEFOUNDRY_SANDBOX_* (static SETTINGS JSON). Settings OpenAPI stays Daytona-only (`SandboxProviderManifest`); truefoundry is store-internal (`StoredSandboxProviderManifest`).
- Updated dependencies [db37b6e]
- Updated dependencies [762ecc0]
- Updated dependencies [648273b]
- Updated dependencies [fc38f74]
- Updated dependencies [648273b]
- Updated dependencies [648273b]
- Updated dependencies [4111287]
- Updated dependencies [74eae6c]
- Updated dependencies [a36ffaf]
- Updated dependencies [44f9cbe]
- Updated dependencies [afe816e]
- Updated dependencies [a5f220f]
  - @truefoundry/trueforge-core@0.2.0-rc.3
  - @truefoundry/trueforge-sdk@0.2.0-rc.3

## 0.2.0-rc.2

### Patch Changes

- a000b47: List sessions accepts `metadata[key]=value` query params (OpenAPI deepObject) for exact metadata containment filtering. Bare JSON-string `metadata` query params are rejected. Metadata keys are limited to 32 characters and cannot include `[]` or whitespace so they do not collide with the bracket query form.
- 0ec8dc6: Omit session `total_cost_in_usd` when cost is unavailable (instead of defaulting to 0), matching turn metrics.
- 461166e: [truefoundry] Use agent name for ServiceFoundry remote agent description so save succeeds when instructions are empty.
- 11865b4: Add optional session `source`. Persist as nullable JSONB with a list filter index; expose on session responses and list via `source_type` / `source_id`. Schedule dispatch sets source on create; public create/update do not accept it.
- 3c1d544: Fetch MCP servers and gateway installations in parallel.
- ac091cc: [truefoundry] TrueFoundry mode: shared Daytona sandbox via TRUEFOUNDRY_SANDBOX_* env and settings-server snapshot (lru-cache TTL).
- 5d72138: Keep `npx @truefoundry/trueforge` working on native Windows: import Kysely migrations with `pathToFileURL`, and keep sandbox guest paths POSIX. Source development stays Unix/WSL; CI also runs unit and SQLite store tests on Windows.
- Updated dependencies [a000b47]
- Updated dependencies [0ec8dc6]
- Updated dependencies [11865b4]
- Updated dependencies [5d72138]
  - @truefoundry/trueforge-core@0.2.0-rc.2
  - @truefoundry/trueforge-sdk@0.1.4-rc.2

## 0.2.0-rc.1

### Minor Changes

- 8491843: Add a slot-driven agent Metrics tab with aggregate cards, time-range filtering, and Harness-backed line charts.
- a70543b: Agent access is decided only by the `Authorizer`: standalone/OIDC lets everyone list and use agents and restricts update/delete to the creator; TrueFoundry uses external permissions api.

  You can read a session, turn, events, metrics, schedule, or its runs if you created it, or if you manage the named agent it is bound to. Creating still requires permission to use that agent. Only the creator can update, delete, or cancel a session, create a turn, or download sandbox files. Only the creator can update, delete, pause, resume, or run a schedule. An OIDC settings admin can no longer see other users' schedules.

- 49164e7: Add optional mutual TLS for the HTTPS listener and schedule controller→server hop via `TRUEFORGE_MTLS_ENABLED` / `TRUEFORGE_MTLS_CERTS_DIR`. Off by default; independent of ServiceFoundry `TRUEFOUNDRY_MTLS_*`.
- 9bfcdaa: Replace string creator fields (`created_by` / `triggered_by`) with a non-null `created_by_subject` JSON object on agent, session, schedule, and schedule_run. Ownership and list filters use `tenant_id` + `created_by_subject.subject_id`.
- a3a1395: Adds first-class cron schedules for existing agents: persist them, manage them via /api/v1/schedules, validate cron policy at write time, and advance due runs through a single-dispatcher claim path.
- 4b1aa55: Enforce external agent authorization on agent list, get, snippets, update, delete, and referenced-agent use.
- ef316d2: Add optional `OIDC_ALLOWED_EMAILS` allowlist (exact addresses and `*` globs) so OIDC logins can be limited to approved emails or domains.
- 2025cef: Store Postgres app tables and Kysely migration bookkeeping in a dedicated `trueforge` schema, with an automatic one-time move from `public` so existing installs keep their data and migration history.
- 8f1a2dc: [truefoundry] Add a TrueFoundry-managed model registry. When `TRUEFOUNDRY_SERVICEFOUNDRY_SERVER_URL` is set, models are listed from the TrueFoundry ServiceFoundry server and turns are routed through the tenant's default AI Gateway with the caller's token. Mutually exclusive with OIDC. Supports internal mutual TLS to the ServiceFoundry server via `TRUEFOUNDRY_MTLS_ENABLED`/`TRUEFOUNDRY_MTLS_CERTS_DIR`.
- 4137af1: Unify request-scoped RequestContext across standalone, OIDC, and TrueFoundry auth. `/auth/me` returns `{ data: { type, tenant_id, subject, roles } }` (`type` is `oidc-connected` | `default`; OpenAPI/SDK regen deferred to CI).

### Patch Changes

- d89b2ff: Persist zero-initialized metrics on agent sessions.
- 172bf14: Add caller-scoped session metrics meters, charts, and chart-data under `/internal/metrics` via a server-owned `ISessionMetricsStore`.
- d89b2ff: Fold session metrics totals on createTurn and terminal writes.
- af40621: Add persisted `agent.metadata` on Postgres and SQLite; store `updateAgent` can patch manifest and/or metadata.
- 1c67237: Add agent `external_id` (`string | null` on create) with a tenant-scoped partial unique index (Postgres and SQLite).
- 38abb11: [truefoundry] Sync ServiceFoundry remote agents on create/update/delete and store the remote id in `external_id`. Filter `listAgents` by `external_ids`. Keep general ServiceFoundry HTTP at 10s and agent CRUD calls at 3s.
- 49360bc: Drop unused `agent.metadata`; remote identity is stored in `external_id`.
- 38abb11: Reject reserved agent names `tfg` and `trueforge` in create requests.
- 7968f59: [truefoundry] Use injected `db` for TrueFoundryAgentStore advisory-lock transactions.
- a60f4c2: Add GET /api/v1/agents/{agent_id}/code-snippets with TypeScript TrueForge SDK stream and non-stream samples.
- 55cc5e7: Add a dedicated controller entry point (`dist/controller-main.js`) that runs the periodic control loops (schedule dispatch) as a single-replica process for distributed mode (`STANDALONE=false`). It targets the server API via the new `SERVER_URL` env (default `http://localhost:$PORT`). Standalone mode keeps running the controller inside the server process.
- 2dcb3a0: Add `created_by_me` to list sessions and list schedules so callers can restrict results to resources they created (excluding managed-agent visibility).
- 58940a7: Report a Daytona key that cannot register snapshots as missing key permissions (403) instead of an invalid API key (422), and name the grants to add in the Daytona dashboard.
- c40129c: Cap Daytona status-refresh calls at 1 minute so a stalled provider cannot hang request handlers.
- 9f3b4cd: Make optional `VITE_BASE_PATH` apply to both the UI public path and API/auth URLs (defaults to `/`).
- 80d5bee: Move `resolveInvokeHeaders` onto `IMcpServerWithAuthStore` (not `IMcpServerStore`) so DB backends stay CRUD-only and turn/MCP invoke paths take the request-scoped with-auth store for configured headers and TrueFoundry gateway Bearer.
- 541d65d: Split MCP server persistence (`IMcpServerStore`) from Connect UX auth (`IMcpServerWithAuthStore` / `McpServerWithAuthStore`) so DB backends stay CRUD + OAuth client columns while authorize/status/revoke compose in via a token store.
- c65b813: Apply `POSTGRES_SSL_MODE` as `sslmode` on the Postgres connection URL.
- f4fb4bd: Accept `DATABASE_URL` for hosted mode so managed Postgres (e.g. Railway) can be wired without discrete `POSTGRES_*` vars.
- a37cdea: Add NOT NULL `agent_id` on `schedule` (backfilled from `agent`), FK to `agent(id)` ON DELETE CASCADE (replacing the `(tenant_id, agent_name)` FK), and `(tenant_id, agent_id)` index for per-agent listing.
- 3bc2ed8: List schedules is token-paginated (`limit` / `page_token`) and filters by comma-separated `agent_names`.
- feb94aa: Add GET /api/v1/schedules/{schedule_id}/runs to list a schedule's runs (newest `scheduled_for` first), with the same creator-or-admin access as other schedule routes.
- 8e64757: Add POST /api/v1/schedules/runs to trigger an immediate schedule run
- 4ced8ef: Dispatch schedule runs through the session/turn API: get-or-create a session keyed by run id, then create a turn only when that session has none.
- 38ce068: Add tenant-unique optional session `external_id`, `Sessions.getOrCreateByExternalId`, and an idempotent `POST /internal/sessions/get-or-create-by-external-id` endpoint and SDK method.
- b654052: Add caller-owned session `metadata` (`Record<string, string>` with size limits) on create, update, and read. Persist as a new `session.metadata` jsonb column; leave session `custom` unchanged.
- 4c1260e: [truefoundry] Wire TrueFoundry MCP authorize, status, and delete through ServiceFoundry; stub list auth_status; gate oauth2 invoke mid-turn with authRequired; paginate MCP server lists. UI treats SFY consent `code`/`error` on the FE landing like local DCR success/failure.
- 32bf7d6: [truefoundry] TrueFoundry MCP invoke headers are owned by the MCP store (`resolveInvokeHeaders`), so gateway Bearer comes from the request-scoped store rather than being threaded through turn/tools APIs.
- 185dc04: Per-MCP-server request headers via `x-tfg-mcp-headers`, merged into the invoke headers for the named server. Lets a caller that authenticates as one identity give each MCP server the identity it should actually see.
- f175245: [truefoundry] Add TrueFoundry-managed MCP list/get (SFY registry, gateway proxy URL, create/update 424).
- Updated dependencies [648273b]
- Updated dependencies [d89b2ff]
- Updated dependencies [648273b]
- Updated dependencies [172bf14]
- Updated dependencies [d89b2ff]
- Updated dependencies [a70543b]
- Updated dependencies [2dcb3a0]
- Updated dependencies [9bfcdaa]
- Updated dependencies [c40129c]
- Updated dependencies [52987a7]
- Updated dependencies [38ce068]
- Updated dependencies [b654052]
- Updated dependencies [4c1260e]
- Updated dependencies [8f1a2dc]
- Updated dependencies [f175245]
  - @truefoundry/trueforge-sdk@0.1.4-rc.1
  - @truefoundry/trueforge-core@0.2.0-rc.1

## 0.2.0-rc.0

### Minor Changes

- 0297727: Add context-management compaction triggers with model-aware defaults and migrate persisted legacy token thresholds.

### Patch Changes

- 3539da2: Add `brand.mode` (`icon-title` | `icon-only` | `logo`) so hosts pick chrome look first; `name` always labels the mark, and `resolveBrandChrome` maps mode to layout chrome.
- 940c4e5: Prefer MCP Python SDK 2.0 snake_case tool annotation fields, with camelCase fallback for older SDKs, without changing destructive-tool detection behavior.
- a655537: Update published dependency ranges (AI SDK, Hono, MCP SDK, Redis, assistant-ui, and related packages).
- 5ccac3d: Update /healthz to return JSON status and package version
- fba6129: Require Node.js 22.14+ (`better-sqlite3` v13 is built for Node-API 10 and SIGSEGVs on 22.13 and below).
- Updated dependencies [940c4e5]
- Updated dependencies [a655537]
- Updated dependencies [0297727]
  - @truefoundry/trueforge-core@0.2.0-rc.0

## 0.1.4

### Patch Changes

- 42eee39: Enable a standalone in-memory local sandbox fallback (no settings row), persist fancy `v1:type:raw` sandbox ids, drop tenant-prefix ownership checks, keep TFY sandbox writes cwd-relative (no `/opt` / `/usr/local`), let each sandbox provider own PATH (no hardcoded Daytona tail in Sandbox), and grant only the Code Mode socket parent in SRT (not host `/tmp`).
- cc49d4a: Rename catalog, sandbox-file download, and MCP tools paths; Fern upsert becomes create_or_update. Sessions and turns default and max 25; session and turn event lists default and max 100.
- d7a640f: Align OpenAPI type names across AgentSpec, settings, catalogs, and chat pickers: Catalog/Configured/Available resource views, AgentSpec nested Model/Skill/InitialUserMessage, Put*Request → Update*Request, MCP acronym casing, GetMeResponse, and explicit names for nested AgentSpec/capabilities schemas.
- 6251d2a: Omit POST /api/v1/auth/logout from the SDK; the UI posts the cookie-clearing path directly.
- 2c3278e: Treat a replayed OIDC callback (browser Back after a successful login) as already signed-in instead of `/?error=login_failed`, and ignore that stale query when a session is still valid.
- 5e03c3d: Collapse Mintlify API Reference groups to Auth, Capabilities, Models, MCP Servers, Skills, Sandboxes, Agents, and Agent Sessions.
- Updated dependencies [42eee39]
- Updated dependencies [d7a640f]
- Updated dependencies [7ae5376]
- Updated dependencies [889caca]
- Updated dependencies [2ca7fb2]
- Updated dependencies [43d780e]
  - @truefoundry/trueforge-core@0.1.4

## 0.1.4-rc.0

### Patch Changes

- 42eee39: Enable a standalone in-memory local sandbox fallback (no settings row), persist fancy `v1:type:raw` sandbox ids, drop tenant-prefix ownership checks, keep TFY sandbox writes cwd-relative (no `/opt` / `/usr/local`), let each sandbox provider own PATH (no hardcoded Daytona tail in Sandbox), and grant only the Code Mode socket parent in SRT (not host `/tmp`).
- cc49d4a: Rename catalog, sandbox-file download, and MCP tools paths; Fern upsert becomes create_or_update. Sessions and turns default and max 25; session and turn event lists default and max 100.
- d7a640f: Align OpenAPI type names across AgentSpec, settings, catalogs, and chat pickers: Catalog/Configured/Available resource views, AgentSpec nested Model/Skill/InitialUserMessage, Put*Request → Update*Request, MCP acronym casing, GetMeResponse, and explicit names for nested AgentSpec/capabilities schemas.
- 6251d2a: Omit POST /api/v1/auth/logout from the SDK; the UI posts the cookie-clearing path directly.
- 2c3278e: Treat a replayed OIDC callback (browser Back after a successful login) as already signed-in instead of `/?error=login_failed`, and ignore that stale query when a session is still valid.
- 5e03c3d: Collapse Mintlify API Reference groups to Auth, Capabilities, Models, MCP Servers, Skills, Sandboxes, Agents, and Agent Sessions.
- Updated dependencies [42eee39]
- Updated dependencies [d7a640f]
- Updated dependencies [7ae5376]
- Updated dependencies [889caca]
- Updated dependencies [2ca7fb2]
- Updated dependencies [43d780e]
  - @truefoundry/trueforge-core@0.1.4-rc.0

## 0.1.3

### Patch Changes

- 3113aa4: Rename the MCP servers SDK method from `deleteAuthorize` to `deleteAuthorization`.
- 45dc6cd: Replace MCP authorize `redirect_url` with a same-origin `return_to` path to prevent open redirects after OAuth.
- c546350: Pass `tenantName` on `SandboxOptions` instead of injecting `TFY_TENANT_NAME` via exec env.
- Updated dependencies [08700d1]
- Updated dependencies [c546350]
  - @truefoundry/trueforge-core@0.1.3

## 0.1.2

### Patch Changes

- 9485811: Clear DCR OAuth tokens and pending authorizations when an MCP server URL changes, since the URL is the token audience.
- 5b981ab: Cancel a session even when the owning executor is gone (restart) or Redis cannot confirm abort. Freeze the running turn in the store so a new turn can start. `freezeAndGetTurn` now takes the cancellation reason (barge-in stays `cancelled-for-next-turn`; explicit cancel stays `client-cancelled`). Redis timeout and transport failures still freeze, with a warning that the cancel is not clean.
- Updated dependencies [363a522]
- Updated dependencies [5b981ab]
  - @truefoundry/trueforge-core@0.1.2

## 0.1.1

### Patch Changes

- 69237db: Await Daytona snapshot registration on sandbox provider configure so auth failures return 422 instead of a false pending status, and keep GET status refreshes persisted.
- f056973: Reject oversized HTTP request bodies with 413 via config-driven Hono bodyLimit (MAX_REQUEST_BODY_BYTES).
- 9a4d1a7: Add opt-in `withRouter` URL sync for shell places (`/`, `/agents/:agentName`, `/sessions/:sessionId`, `/settings`), with path customization via `routes` and `react-router-dom` as an optional peer. Serve the app shell for client-side deep links from the TrueForge server.
- Updated dependencies [69237db]
- Updated dependencies [7783fc0]
  - @truefoundry/trueforge-core@0.1.1

## 0.1.0

### Minor Changes

- b56c003: Initial 0.1.0-rc.1 prerelease of all public packages.

### Patch Changes

- e9bf976: Wrap settings MCP, skills, model-provider, and sandbox create/put bodies as `{ manifest }`. List/get items nest the stored document (`name` plus `manifest`, plus derived fields). Create returns 201. Chat lists and catalogs stay flat. Adapter catalogs follow the new SDK shapes.
- Updated dependencies [b56c003]
  - @truefoundry/trueforge-core@0.1.0

## 0.1.0-rc.1

### Patch Changes

- e9bf976: Wrap settings MCP, skills, model-provider, and sandbox create/put bodies as `{ manifest }`. List/get items nest the stored document (`name` plus `manifest`, plus derived fields). Create returns 201. Chat lists and catalogs stay flat. Adapter catalogs follow the new SDK shapes.

## 0.1.0-rc.0

### Minor Changes

- b56c003: Initial 0.1.0-rc.1 prerelease of all public packages.

### Patch Changes

- Updated dependencies [b56c003]
  - @truefoundry/trueforge-core@0.1.0-rc.0
