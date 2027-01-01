# Reference
## Internal
<details><summary><code>client.internal.<a href="src/trueforge_sdk/internal/client.py#L44-L88">list_permissions</a>(...) -> ListPermissionsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Return granted actions for the requested resources.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, ListPermissionsResources, PermissionResourceType

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.internal.list_permissions(
    resources=[
        ListPermissionsResources(
            resource_ids=[
                "resource_ids"
            ],
            resource_type=PermissionResourceType.AGENT,
        )
    ],
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**resources:** `typing.List[ListPermissionsResources]` — Resources to evaluate, grouped by resource type.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Agents
<details><summary><code>client.agents.<a href="src/trueforge_sdk/agents/client.py#L35-L82">list</a>(...) -> ListAgentsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List configured agents for the tenant, ordered by name. Optional `agent_name` filters by substring.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.agents.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 50, max 100.
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**agent_name:** `typing.Optional[str]` — Case-insensitive substring match on agent name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.agents.<a href="src/trueforge_sdk/agents/client.py#L84-L132">create</a>(...) -> GetAgentResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Creates an agent and allocates an immutable id. Fails if `name` is already taken. Name cannot be changed later.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, AgentSpec, FixedModel

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.agents.create(
    description="description",
    manifest=AgentSpec(
        model=FixedModel(
            name="name",
            type="fixed",
        ),
    ),
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**description:** `str` 
    
</dd>
</dl>

<dl>
<dd>

**manifest:** `AgentSpec` 
    
</dd>
</dl>

<dl>
<dd>

**name:** `ResourceName` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.agents.<a href="src/trueforge_sdk/agents/client.py#L134-L164">get</a>(...) -> GetAgentResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Fetch a configured agent by immutable id.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.agents.get(
    agent_id="agent_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent_id:** `str` — Immutable agent identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.agents.<a href="src/trueforge_sdk/agents/client.py#L166-L214">update</a>(...) -> GetAgentResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Update an existing agent by immutable id.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, AgentSpec, FixedModel

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.agents.update(
    agent_id="agent_id",
    manifest=AgentSpec(
        model=FixedModel(
            name="name",
            type="fixed",
        ),
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent_id:** `str` — Immutable agent identifier.
    
</dd>
</dl>

<dl>
<dd>

**manifest:** `AgentSpec` 
    
</dd>
</dl>

<dl>
<dd>

**description:** `typing.Optional[str]` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.agents.<a href="src/trueforge_sdk/agents/client.py#L216-L246">delete</a>(...) -> DeleteAgentResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Delete a configured agent by immutable id, along with its channels.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.agents.delete(
    agent_id="agent_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent_id:** `str` — Immutable agent identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Artifacts
<details><summary><code>client.artifacts.<a href="src/trueforge_sdk/artifacts/client.py#L35-L80">list</a>(...) -> ListArtifactsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List artifacts the caller can read (created by them or shared with them), most recently updated first. Optionally filter by name substring.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.artifacts.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**name:** `typing.Optional[str]` — Case-insensitive substring match on artifact name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.artifacts.<a href="src/trueforge_sdk/artifacts/client.py#L82-L112">get</a>(...) -> GetArtifactResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Get an artifact with its files metadata.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.artifacts.get(
    artifact_id="artifact_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**artifact_id:** `str` — Artifact identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.artifacts.<a href="src/trueforge_sdk/artifacts/client.py#L114-L146">delete</a>(...) -> DeleteArtifactResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Delete an artifact.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.artifacts.delete(
    artifact_id="artifact_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**artifact_id:** `str` — Artifact identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.artifacts.<a href="src/trueforge_sdk/artifacts/client.py#L148-L187">list_files</a>(...) -> ListArtifactFilesResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List one directory of the artifact's files, with download URLs for files.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.artifacts.list_files(
    artifact_id="artifact_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**artifact_id:** `str` — Artifact identifier.
    
</dd>
</dl>

<dl>
<dd>

**path:** `typing.Optional[str]` — Directory to list, relative to the artifact files (e.g. `data/`). Defaults to the top level.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.artifacts.<a href="src/trueforge_sdk/artifacts/client.py#L189-L225">update</a>(...) -> UpdateArtifactResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Update an artifact.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.artifacts.update(
    artifact_id="artifact_id",
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**artifact_id:** `str` — Artifact identifier.
    
</dd>
</dl>

<dl>
<dd>

**name:** `str` — New artifact name. Whitespace is collapsed and trimmed; must not be blank.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Auth
<details><summary><code>client.auth.<a href="src/trueforge_sdk/auth/client.py#L26-L51">me</a>() -> GetMeResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Returns the authenticated caller identity (`type`, `tenant_id`, `subject`, `roles`) wrapped as `{ data }`. `type` is `oidc-connected` when browser OIDC is enabled, otherwise `default`. When auth is enabled this requires a valid `id_token` cookie or `Authorization: Bearer` token (401 otherwise). When auth is disabled, returns the standalone default identity.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.auth.me()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Server
<details><summary><code>client.server.<a href="src/trueforge_sdk/server/client.py#L26-L51">get_capabilities</a>() -> GetCapabilitiesResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Report optional runtime capabilities available for this tenant.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.server.get_capabilities()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Channels
<details><summary><code>client.channels.<a href="src/trueforge_sdk/channels/client.py#L36-L85">list</a>(...) -> ListChannelsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List the channels of the given agents that the caller created or whose agent they manage, newest first.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.channels.list(
    agent_names="agent_names",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent_names:** `str` — Agents whose channels to list (comma-separated names).
    
</dd>
</dl>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.channels.<a href="src/trueforge_sdk/channels/client.py#L87-L135">create</a>(...) -> GetChannelResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Connect an external messaging app to an agent, at most one per channel type. The app's credentials are checked before saving.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, ChannelManifest

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.channels.create(
    agent_name="agent_name",
    manifest=ChannelManifest(
        app_id="app_id",
        bot_token="bot_token",
        signing_secret="signing_secret",
        team_id="team_id",
        type="slack",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent_name:** `ResourceName` 
    
</dd>
</dl>

<dl>
<dd>

**manifest:** `ChannelManifest` 
    
</dd>
</dl>

<dl>
<dd>

**status:** `typing.Optional[ChannelStatus]` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.channels.<a href="src/trueforge_sdk/channels/client.py#L137-L167">get</a>(...) -> GetChannelResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

A single channel. Secret values are redacted.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.channels.get(
    channel_id="channel_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**channel_id:** `str` — Immutable channel identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.channels.<a href="src/trueforge_sdk/channels/client.py#L169-L219">update</a>(...) -> GetChannelResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Replace the status and manifest; the agent is fixed at create. A redacted secret keeps the stored value, and changed credentials are checked again.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, ChannelManifest, ChannelStatus

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.channels.update(
    channel_id="channel_id",
    manifest=ChannelManifest(
        app_id="app_id",
        bot_token="bot_token",
        signing_secret="signing_secret",
        team_id="team_id",
        type="slack",
    ),
    status=ChannelStatus.ACTIVE,
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**channel_id:** `str` — Immutable channel identifier.
    
</dd>
</dl>

<dl>
<dd>

**manifest:** `ChannelManifest` 
    
</dd>
</dl>

<dl>
<dd>

**status:** `ChannelStatus` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.channels.<a href="src/trueforge_sdk/channels/client.py#L221-L253">delete</a>(...) -> DeleteChannelResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Delete a channel. Its app stops reaching the agent.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.channels.delete(
    channel_id="channel_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**channel_id:** `str` — Immutable channel identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## MCP Servers
<details><summary><code>client.mcp_servers.<a href="src/trueforge_sdk/mcp_servers/client.py#L30-L55">list</a>() -> ListAvailableMcpServersResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Configured MCP servers as a slim name/url list for the composer.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.mcp_servers.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.mcp_servers.<a href="src/trueforge_sdk/mcp_servers/client.py#L57-L89">get</a>(...) -> GetAvailableMcpServerResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

A single MCP server as the slim chat projection, with live per-user auth_status.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.mcp_servers.get(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — MCP server name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.mcp_servers.<a href="src/trueforge_sdk/mcp_servers/client.py#L91-L130">authorize</a>(...) -> McpAuthStatus</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Returns current auth status. When OAuth is required, includes an authorization URL. Optional return_to is the post-consent landing path.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.mcp_servers.authorize(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — MCP server name.
    
</dd>
</dl>

<dl>
<dd>

**return_to:** `typing.Optional[str]` — Same-origin path to land in the browser after consent. When omitted, no post-consent redirect is requested.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.mcp_servers.<a href="src/trueforge_sdk/mcp_servers/client.py#L132-L164">delete_authorization</a>(...) -> GetMcpServerResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Disconnects OAuth for the MCP server when applicable and returns the updated server with auth_status. No-op when the server does not use stored OAuth tokens.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.mcp_servers.delete_authorization(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — MCP server name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.mcp_servers.<a href="src/trueforge_sdk/mcp_servers/client.py#L166-L198">list_tools</a>(...) -> ListMcpServerToolsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

All tools exposed by the given MCP server (non-paginated), as returned by the MCP `tools/list` call.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.mcp_servers.list_tools(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — MCP server name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Models
<details><summary><code>client.models.<a href="src/trueforge_sdk/models/client.py#L26-L51">list</a>() -> ListAvailableModelsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Configured models as a slim FQN list for the composer. Each model reports whether it supports Auto routing and, if so, the categories it serves.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.models.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## RoleAssignments
<details><summary><code>client.role_assignments.<a href="src/trueforge_sdk/role_assignments/client.py#L34-L83">list</a>(...) -> ListRoleAssignmentsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List the subjects granted a role on a resource, oldest grant first. Requires read access to the resource.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.role_assignments.list(
    resource_id="resource_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**resource_type:** `RoleAssignmentResourceType` — Kind of resource the roles are granted on.
    
</dd>
</dl>

<dl>
<dd>

**resource_id:** `str` — ID of the resource.
    
</dd>
</dl>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.role_assignments.<a href="src/trueforge_sdk/role_assignments/client.py#L85-L122">update</a>(...) -> UpdateRoleAssignmentsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Grant and revoke roles on resources in one atomic request; revokes apply first. Requires manage access to every resource. Changing a role needs a revoke of the existing role.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.role_assignments.update()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**grant:** `typing.Optional[typing.List[UpdateRoleAssignmentsRequestGrant]]` — Roles to grant (up to 50).
    
</dd>
</dl>

<dl>
<dd>

**revoke:** `typing.Optional[typing.List[UpdateRoleAssignmentsRequestRevocation]]` — Subjects whose roles on a resource are removed (up to 50).
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## SandboxEnvironments
<details><summary><code>client.sandbox_environments.<a href="src/trueforge_sdk/sandbox_environments/client.py#L34-L75">list</a>(...) -> ListSandboxEnvironmentsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List available sandbox environments
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sandbox_environments.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25, max 1000.
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sandbox_environments.<a href="src/trueforge_sdk/sandbox_environments/client.py#L77-L110">create</a>(...) -> GetSandboxEnvironmentResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Creates by `manifest.name`. Fails if the name is already taken. Requires a configured sandbox provider.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, SandboxEnvironmentManifestRequest

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sandbox_environments.create(
    manifest=SandboxEnvironmentManifestRequest(
        name="name",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `SandboxEnvironmentManifestRequest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sandbox_environments.<a href="src/trueforge_sdk/sandbox_environments/client.py#L112-L145">create_or_update</a>(...) -> GetSandboxEnvironmentResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Create a new sandbox environment or update an existing one.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, SandboxEnvironmentManifestRequest

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sandbox_environments.create_or_update(
    manifest=SandboxEnvironmentManifestRequest(
        name="name",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `SandboxEnvironmentManifestRequest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sandbox_environments.<a href="src/trueforge_sdk/sandbox_environments/client.py#L147-L177">get</a>(...) -> GetSandboxEnvironmentResponse</code></summary>
<dl>
<dd>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sandbox_environments.get(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — Sandbox environment name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sandbox_environments.<a href="src/trueforge_sdk/sandbox_environments/client.py#L179-L211">delete</a>(...) -> DeleteSandboxEnvironmentResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Delete a sandbox environment. Fails if any agent still references it, if it is the tenant default, or if it is the reserved platform environment.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sandbox_environments.delete(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — Sandbox environment name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sandbox_environments.<a href="src/trueforge_sdk/sandbox_environments/client.py#L213-L258">update</a>(...) -> GetSandboxEnvironmentResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Update sandbox environment metadata.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sandbox_environments.update(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — Sandbox environment name.
    
</dd>
</dl>

<dl>
<dd>

**enabled:** `typing.Optional[bool]` — Whether new chats and agents may select this environment.
    
</dd>
</dl>

<dl>
<dd>

**is_default:** `typing.Optional[bool]` — If true, make this environment the default in new chats and agents.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Schedules
<details><summary><code>client.schedules.<a href="src/trueforge_sdk/schedules/client.py#L38-L93">list</a>(...) -> ListSchedulesResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List schedules for the tenant, newest first.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.schedules.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**agent_names:** `typing.Optional[str]` — Filter by one or more agent names (comma-separated). When set, at least one name is required.
    
</dd>
</dl>

<dl>
<dd>

**created_by_me:** `typing.Optional[bool]` — When true, only schedules created by the authenticated subject.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.schedules.<a href="src/trueforge_sdk/schedules/client.py#L95-L142">create</a>(...) -> GetScheduleResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Create a schedule for an existing agent (by name) and add its first pending run when active.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, ScheduleManifest

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.schedules.create(
    agent_name="agent_name",
    manifest=ScheduleManifest(
        cron="cron",
        task="task",
    ),
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent_name:** `ResourceName` 
    
</dd>
</dl>

<dl>
<dd>

**manifest:** `ScheduleManifest` 
    
</dd>
</dl>

<dl>
<dd>

**name:** `ResourceName` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.schedules.<a href="src/trueforge_sdk/schedules/client.py#L144-L176">create_run</a>(...) -> CreateScheduleRunResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Start a schedule run immediately using the schedule task. Does not replace or advance the cron pending run.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.schedules.create_run(
    schedule_id="schedule_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**schedule_id:** `str` — Immutable schedule identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.schedules.<a href="src/trueforge_sdk/schedules/client.py#L178-L208">get</a>(...) -> GetScheduleResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Get a schedule by id.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.schedules.get(
    schedule_id="schedule_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**schedule_id:** `str` — Immutable schedule identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.schedules.<a href="src/trueforge_sdk/schedules/client.py#L210-L258">update</a>(...) -> GetScheduleResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Replace name and manifest; replaces or drops the pending run when status/cron/timezone change.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, ScheduleManifest

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.schedules.update(
    schedule_id="schedule_id",
    manifest=ScheduleManifest(
        cron="cron",
        task="task",
    ),
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**schedule_id:** `str` — Immutable schedule identifier.
    
</dd>
</dl>

<dl>
<dd>

**manifest:** `ScheduleManifest` 
    
</dd>
</dl>

<dl>
<dd>

**name:** `ResourceName` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.schedules.<a href="src/trueforge_sdk/schedules/client.py#L260-L292">delete</a>(...) -> DeleteScheduleResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Delete a schedule and its runs. Idempotent.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.schedules.delete(
    schedule_id="schedule_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**schedule_id:** `str` — Immutable schedule identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.schedules.<a href="src/trueforge_sdk/schedules/client.py#L294-L343">list_runs</a>(...) -> ListScheduleRunsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List runs of a schedule, newest `scheduled_for` first. Available to its creator or a manager of its agent.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.schedules.list_runs(
    schedule_id="schedule_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**schedule_id:** `str` — Immutable schedule identifier.
    
</dd>
</dl>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Secrets
<details><summary><code>client.secrets.<a href="src/trueforge_sdk/secrets/client.py#L28-L73">list</a>(...) -> ListSecretsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List the secrets visible to the caller, for use in secret fields. Values are never returned. Deployments without a secret store answer 501.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.secrets.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**query:** `typing.Optional[str]` — Case-insensitive substring match on the name.
    
</dd>
</dl>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25, max 100.
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Sessions
<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L57-L142">list</a>(...) -> ListSessionsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List the sessions (newest first by default).
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25, max 25.
    
</dd>
</dl>

<dl>
<dd>

**order:** `typing.Optional[ListSessionsOrder]` — Sort sessions by `updated_at`. Defaults to "desc".
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque keyset cursor from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**start_timestamp:** `typing.Optional[datetime.datetime]` — Inclusive lower bound on `created_at` (ISO-8601 / RFC 3339).
    
</dd>
</dl>

<dl>
<dd>

**end_timestamp:** `typing.Optional[datetime.datetime]` — Inclusive upper bound on `created_at` (ISO-8601 / RFC 3339).
    
</dd>
</dl>

<dl>
<dd>

**agent_id:** `typing.Optional[str]` — When set, only sessions bound to this agent id are returned.
    
</dd>
</dl>

<dl>
<dd>

**created_by_me:** `typing.Optional[bool]` — When true, only sessions created by the authenticated subject.
    
</dd>
</dl>

<dl>
<dd>

**metadata:** `typing.Optional[SessionMetadata]` — Exact metadata pairs as metadata[key]=value. Sessions must contain all pairs.
    
</dd>
</dl>

<dl>
<dd>

**source_type:** `typing.Optional[SessionSourceType]` — When set, returns only sessions created by this source type.
    
</dd>
</dl>

<dl>
<dd>

**source_id:** `typing.Optional[str]` — When set, returns only sessions from this specific source. Requires source_type.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L144-L183">create</a>(...) -> GetSessionResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Create a session with `agent` as either `{ name }` (named registry binding) or `{ spec: AgentSpec }` (inline). Named sessions snapshot the agent name at create and resolve the live agent on each turn. Responses use `{ type: "reference", name, id }` or `{ type: "inline", spec }`.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, SessionAgentNameRef

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.create(
    agent=SessionAgentNameRef(
        name="name",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent:** `CreateSessionAgent` 
    
</dd>
</dl>

<dl>
<dd>

**metadata:** `typing.Optional[SessionMetadata]` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L185-L215">get</a>(...) -> GetSessionResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Fetch a session by ID. Allowed for the creator, a manager of the bound named agent, or a subject with a session access grant.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.get(
    session_id="session_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L217-L246">delete</a>(...)</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Delete a session and all related turns, events, and internal state. Only the session creator may delete it. Idempotent if already gone.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.delete(
    session_id="session_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L248-L295">update</a>(...) -> GetSessionResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Update a session: optional `title`, `metadata`, and (inline sessions only) `agent` as `{ spec: AgentSpec }`. Named sessions reject agent updates. An empty body is a valid no-op that refreshes `updated_at`. Only the session creator may update it.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.update(
    session_id="session_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**agent:** `typing.Optional[SessionAgentSpecBody]` 
    
</dd>
</dl>

<dl>
<dd>

**metadata:** `typing.Optional[SessionMetadata]` 
    
</dd>
</dl>

<dl>
<dd>

**title:** `typing.Optional[str]` — Human-readable session title.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L297-L329">list_artifacts</a>(...) -> ListSessionArtifactsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List artifacts created or updated in this session, most recently updated first.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.list_artifacts(
    session_id="session_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L331-L363">cancel</a>(...) -> CancelSessionResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Cancel the running last turn for a session. Only the session creator may cancel.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.cancel(
    session_id="session_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L365-L422">list_events</a>(...) -> ListSessionEventsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List session events as `{ turn_id, event }` across the active turn branch (newest first), including persisted events from a running tip. Each turn contributes turn.created, content events (model.message, tool.call, …), and turn.done when terminal; streaming deltas are not included. Use `page_token` to paginate backward toward older events while retaining the original branch anchor. Allowed for the creator, a manager of the bound named agent, or a subject with a session access grant.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.list_events(
    session_id="session_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Pagination cursor from `pagination.next_page_token`. It retains the branch anchor turn and returns older events toward the session start.
    
</dd>
</dl>

<dl>
<dd>

**last_turn_id:** `typing.Optional[str]` — Newest turn in the listing window (initial load only; ignored when `page_token` is set). Lists that turn and its ancestors, newest events first. Omit to use the session last turn.
    
</dd>
</dl>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to and is capped at the server-configured maximum.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L424-L456">list_grants</a>(...) -> ListSessionGrantsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List the subjects this session is shared with.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.list_grants(
    session_id="session_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L458-L503">update_grants</a>(...) -> ListSessionGrantsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Share this session with subjects and remove access for others in one atomic request. Subjects get read access to the session, its turns and its events. A `tenant` subject, whose `subject_id` must be your tenant ID, shares with everyone in the tenant. Granting an existing subject or revoking one without access is a no-op. Returns every subject the session is shared with.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.update_grants(
    session_id="session_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**grant:** `typing.Optional[typing.List[SessionGrantSubject]]` — Subjects to share the session with (up to 50).
    
</dd>
</dl>

<dl>
<dd>

**revoke:** `typing.Optional[typing.List[SessionGrantSubject]]` — Subjects to remove access for (up to 50).
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L505-L562">list_turns</a>(...) -> ListTurnsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List turns for a session (newest first by default), token-paginated. Allowed for the creator, a manager of the bound named agent, or any tenant member when the session is shared.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.list_turns(
    session_id="session_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25, max 25.
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**assume_user:** `typing.Optional[typing.Literal]` — Service API key only: which user identity to assume. Currently only session-creator.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L564-L632">create_turn_stream</a>(...) -> typing.Iterator[bytes]</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Create a turn within a session and execute it.
Only the session creator may create turns.
When `stream` is true (default), respond with a Server-Sent Events stream of turn events.
When `stream` is false, return the turn immediately with `state.status: "running"` while execution continues in the background; use get turn or subscribe to observe completion.
Use `previous_turn_id` to chain to the session's last turn (defaults to `auto`); use `none` for a new root.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge
from trueforge_sdk.sessions import CreateTurnSessionsStreamRequestInputItem

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.create_turn_stream(
    session_id="session_id",
    input=[
        CreateTurnSessionsStreamRequestInputItem(
            content="content",
            type="user.message",
        )
    ],
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**input:** `typing.List[CreateTurnSessionsStreamRequestInputItem]` — User messages for this turn. At least one is required.
    
</dd>
</dl>

<dl>
<dd>

**stream:** `typing.Literal` — When true (default), stream turn events as SSE. When false, return the running turn immediately.
    
</dd>
</dl>

<dl>
<dd>

**assume_user:** `typing.Optional[typing.Literal]` — Service API key only: which user identity to assume. Currently only session-creator.
    
</dd>
</dl>

<dl>
<dd>

**previous_turn_id:** `typing.Optional[PreviousTurnIdInput]` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L634-L696">create_turn</a>(...) -> GetTurnResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Create a turn within a session and execute it.
Only the session creator may create turns.
When `stream` is true (default), respond with a Server-Sent Events stream of turn events.
When `stream` is false, return the turn immediately with `state.status: "running"` while execution continues in the background; use get turn or subscribe to observe completion.
Use `previous_turn_id` to chain to the session's last turn (defaults to `auto`); use `none` for a new root.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge
from trueforge_sdk.sessions import CreateTurnSessionsStreamRequestInputItem

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.create_turn_stream(
    session_id="session_id",
    input=[
        CreateTurnSessionsStreamRequestInputItem(
            content="content",
            type="user.message",
        )
    ],
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**input:** `typing.List[CreateTurnSessionsRequestInputItem]` — User messages for this turn. At least one is required.
    
</dd>
</dl>

<dl>
<dd>

**stream:** `typing.Literal` — When true (default), stream turn events as SSE. When false, return the running turn immediately.
    
</dd>
</dl>

<dl>
<dd>

**assume_user:** `typing.Optional[typing.Literal]` — Service API key only: which user identity to assume. Currently only session-creator.
    
</dd>
</dl>

<dl>
<dd>

**previous_turn_id:** `typing.Optional[PreviousTurnIdInput]` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L698-L734">get_turn</a>(...) -> GetTurnResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Fetch a single turn by ID. Allowed for the creator, a manager of the bound named agent, or any tenant member when the session is shared.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.get_turn(
    session_id="session_id",
    turn_id="turn_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**turn_id:** `str` — Turn identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L736-L778">download_sandbox_file</a>(...) -> typing.Iterator[bytes]</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Download a file from the sandbox this turn ran in. Paths come from the assistant's `sandbox_artifacts` block. Only the session creator may download.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.download_sandbox_file(
    session_id="session_id",
    turn_id="turn_id",
    path="x",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**turn_id:** `str` — Turn identifier.
    
</dd>
</dl>

<dl>
<dd>

**path:** `str` — Absolute or sandbox-working-directory-relative file path, as listed in the assistant's `sandbox_artifacts` block.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L780-L843">list_turn_events</a>(...) -> ListTurnEventsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Paginated persisted events for a turn (insertion order by default). Allowed for the creator, a manager of the bound named agent, or any tenant member when the session is shared.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.list_turn_events(
    session_id="session_id",
    turn_id="turn_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**turn_id:** `str` — Turn identifier.
    
</dd>
</dl>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to and is capped at the server-configured maximum.
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**order:** `typing.Optional[ListTurnEventsOrder]` — Sort events by insertion order. Defaults to "asc".
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L845-L892">create_turn_events</a>(...) -> CreateTurnEventResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Create events for a turn. Only the session creator may create them.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, UserMcpAuthContinueInputEvent

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.create_turn_events(
    session_id="session_id",
    turn_id="turn_id",
    events=[
        UserMcpAuthContinueInputEvent(
            type="user.mcp_auth_continue",
        )
    ],
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**turn_id:** `str` — Turn identifier.
    
</dd>
</dl>

<dl>
<dd>

**events:** `typing.List[TurnUserEventMessage]` — One or more user events.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.sessions.<a href="src/trueforge_sdk/sessions/client.py#L894-L959">subscribe_to_turn</a>(...) -> typing.Iterator[bytes]</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Subscribe to the live SSE stream. Resume with from_event_id or after_event_id.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.sessions.subscribe_to_turn(
    session_id="session_id",
    turn_id="turn_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**session_id:** `str` — Session identifier.
    
</dd>
</dl>

<dl>
<dd>

**turn_id:** `str` — Turn identifier.
    
</dd>
</dl>

<dl>
<dd>

**after_sequence_number:** `typing.Optional[int]` — Deprecated. Rejected on new turns. Use from_event_id or after_event_id instead.
    
</dd>
</dl>

<dl>
<dd>

**from_event_id:** `typing.Optional[str]` — Inclusive cursor. Replay starts at the entry with this event id
    
</dd>
</dl>

<dl>
<dd>

**after_event_id:** `typing.Optional[str]` — Exclusive cursor. Replay starts after the last entry with this event id.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Skills
<details><summary><code>client.skills.<a href="src/trueforge_sdk/skills/client.py#L27-L52">list</a>() -> ListAvailableSkillsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Configured skills as a slim name/description list for the composer.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.skills.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.skills.<a href="src/trueforge_sdk/skills/client.py#L54-L86">list_versions</a>(...) -> ListSkillVersionsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Versions for one skill.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.skills.list_versions(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — Skill name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Users
<details><summary><code>client.users.<a href="src/trueforge_sdk/users/client.py#L28-L79">list</a>(...) -> ListUsersResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List users in the tenant that sessions can be shared with. Searches email and display name, or looks up specific users with `ids`.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.users.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**query:** `typing.Optional[str]` — Case-insensitive substring match on email or display name.
    
</dd>
</dl>

<dl>
<dd>

**limit:** `typing.Optional[int]` — Page size. Defaults to 25, max 100.
    
</dd>
</dl>

<dl>
<dd>

**page_token:** `typing.Optional[str]` — Opaque token from a previous response `next_page_token`.
    
</dd>
</dl>

<dl>
<dd>

**ids:** `typing.Optional[str]` — Return only these users (comma-separated ids, up to 100). Users that are unknown or inactive are omitted. Cannot be combined with `query` or `page_token`.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Catalogs DecisionModels
<details><summary><code>client.catalogs.decision_models.<a href="src/trueforge_sdk/catalogs/decision_models/client.py#L26-L51">list</a>() -> GetDecisionModelCatalogResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Shipped decision-model presets for Auto routing (discovery-only).
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.catalogs.decision_models.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Catalogs McpServers
<details><summary><code>client.catalogs.mcp_servers.<a href="src/trueforge_sdk/catalogs/mcp_servers/client.py#L26-L51">list</a>() -> GetMcpServerCatalogResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Shipped MCP server presets (discovery-only). Copy into PUT /settings/mcp-servers to configure.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.catalogs.mcp_servers.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Catalogs MemoryProviders
<details><summary><code>client.catalogs.memory_providers.<a href="src/trueforge_sdk/catalogs/memory_providers/client.py#L26-L51">list</a>() -> GetMemoryProviderCatalogResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Shipped memory provider presets.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.catalogs.memory_providers.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Catalogs ModelProviders
<details><summary><code>client.catalogs.model_providers.<a href="src/trueforge_sdk/catalogs/model_providers/client.py#L26-L51">list</a>() -> GetModelProviderCatalogResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Shipped model-provider presets (discovery-only). Copy into POST /settings/model-providers to configure. Includes a `custom` sentinel with `supported_reasoning_efforts`.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.catalogs.model_providers.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Catalogs SandboxProviders
<details><summary><code>client.catalogs.sandbox_providers.<a href="src/trueforge_sdk/catalogs/sandbox_providers/client.py#L26-L51">list</a>() -> GetSandboxProviderCatalogResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Shipped sandbox-provider presets (discovery-only). Copy into PUT /settings/sandbox-providers to configure.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.catalogs.sandbox_providers.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Catalogs Skills
<details><summary><code>client.catalogs.skills.<a href="src/trueforge_sdk/catalogs/skills/client.py#L26-L51">list</a>() -> GetSkillCatalogResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Shipped skill presets (discovery-only). Copy into PUT /settings/skills to configure.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.catalogs.skills.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Catalogs WebSearchProviders
<details><summary><code>client.catalogs.web_search_providers.<a href="src/trueforge_sdk/catalogs/web_search_providers/client.py#L26-L51">list</a>() -> GetWebSearchProviderCatalogResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Shipped web-search provider presets.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.catalogs.web_search_providers.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Internal Metrics
<details><summary><code>client.internal.metrics.<a href="src/trueforge_sdk/internal/metrics/client.py#L30-L55">list_charts</a>() -> GetSessionMetricsChartResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

List available session metric charts.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.internal.metrics.list_charts()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.internal.metrics.<a href="src/trueforge_sdk/internal/metrics/client.py#L57-L119">get_chart_data</a>(...) -> GetSessionMetricsChartDataResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Return one chart for the caller's sessions on a named agent over an inclusive creation-time window. Uses hourly buckets for windows up to 24 hours and daily UTC buckets otherwise.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, SessionMetricsChartName
import datetime

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.internal.metrics.get_chart_data(
    agent_id="agent_id",
    start_timestamp=datetime.datetime.fromisoformat("2024-01-15T09:30:00+00:00"),
    end_timestamp=datetime.datetime.fromisoformat("2024-01-15T09:30:00+00:00"),
    chart_name=SessionMetricsChartName.SESSIONS_OVER_TIME,
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent_id:** `str` — Named agent identifier.
    
</dd>
</dl>

<dl>
<dd>

**start_timestamp:** `datetime.datetime` — Inclusive lower bound on session `created_at`.
    
</dd>
</dl>

<dl>
<dd>

**end_timestamp:** `datetime.datetime` — Inclusive upper bound on session `created_at`.
    
</dd>
</dl>

<dl>
<dd>

**chart_name:** `SessionMetricsChartName` — Session metrics chart to return.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.internal.metrics.<a href="src/trueforge_sdk/internal/metrics/client.py#L121-L177">get_meters</a>(...) -> GetSessionMetricsMeterResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Aggregate the caller's session meters for a named agent over an inclusive creation-time window.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge
import datetime

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.internal.metrics.get_meters(
    agent_id="agent_id",
    start_timestamp=datetime.datetime.fromisoformat("2024-01-15T09:30:00+00:00"),
    end_timestamp=datetime.datetime.fromisoformat("2024-01-15T09:30:00+00:00"),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent_id:** `str` — Named agent identifier.
    
</dd>
</dl>

<dl>
<dd>

**start_timestamp:** `datetime.datetime` — Inclusive lower bound on session `created_at`.
    
</dd>
</dl>

<dl>
<dd>

**end_timestamp:** `datetime.datetime` — Inclusive upper bound on session `created_at`.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Internal SandboxEnvironments
<details><summary><code>client.internal.sandbox_environments.<a href="src/trueforge_sdk/internal/sandbox_environments/client.py#L29-L56">list_pending</a>() -> ListPendingSandboxEnvironmentVersionsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Returns pending environment versions for the build controller.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.internal.sandbox_environments.list_pending()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.internal.sandbox_environments.<a href="src/trueforge_sdk/internal/sandbox_environments/client.py#L58-L89">progress</a>(...)</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Registers or polls the snapshot build and updates version status.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.internal.sandbox_environments.progress(
    environment_version_id="environment_version_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**environment_version_id:** `str` — Version row id to progress.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Internal Schedules
<details><summary><code>client.internal.schedules.<a href="src/trueforge_sdk/internal/schedules/client.py#L28-L57">execute_run</a>(...)</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Execute a persisted schedule run using its saved schedule and agent.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.internal.schedules.execute_run(
    schedule_run_id="schedule_run_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**schedule_run_id:** `str` — Immutable schedule run identifier.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Internal Sessions
<details><summary><code>client.internal.sessions.<a href="src/trueforge_sdk/internal/sessions/client.py#L32-L81">get_or_create_by_external_id</a>(...) -> GetSessionResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Idempotent get-or-create: returns the existing session for this `external_id`, or creates one. Optional `metadata` is applied only on create and ignored for an existing session.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, SessionAgentNameRef

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.internal.sessions.get_or_create_by_external_id(
    agent=SessionAgentNameRef(
        name="name",
    ),
    external_id="external_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent:** `CreateSessionAgent` 
    
</dd>
</dl>

<dl>
<dd>

**external_id:** `str` — Caller-supplied id unique within the tenant.
    
</dd>
</dl>

<dl>
<dd>

**metadata:** `typing.Optional[SessionMetadata]` 
    
</dd>
</dl>

<dl>
<dd>

**source:** `typing.Optional[SessionSourceSchedule]` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Internal Agents
<details><summary><code>client.internal.agents.<a href="src/trueforge_sdk/internal/agents/client.py#L26-L67">get_code_snippets</a>(...) -> GetAgentCodeSnippetsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

TrueForge SDK samples (TypeScript and Python, stream and non-stream) for a session and turn against this agent.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.internal.agents.get_code_snippets(
    agent_id="agent_id",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**agent_id:** `str` — Immutable agent identifier.
    
</dd>
</dl>

<dl>
<dd>

**base_url:** `typing.Optional[str]` — Public SDK base URL from the browser. When omitted, derived from the request origin and PUBLIC_BASE_URL.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Settings Configuration
<details><summary><code>client.settings.configuration.<a href="src/trueforge_sdk/settings/configuration/client.py#L30-L55">get</a>() -> GetConfigurationResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Tenant-wide feature switches. Tenants with nothing saved yet get the default switches.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.configuration.get()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.configuration.<a href="src/trueforge_sdk/settings/configuration/client.py#L57-L88">update</a>(...) -> GetConfigurationResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Updates the switches present in the body and leaves the rest. Turning web search off applies to new chats; chats already using it keep it. Auto candidate models must be models the caller has access to and, where model routing is on, cover every routing category.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, ConfigurationManifestPatch

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.configuration.update(
    manifest=ConfigurationManifestPatch(),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `ConfigurationManifestPatch` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Settings DecisionModels
<details><summary><code>client.settings.decision_models.<a href="src/trueforge_sdk/settings/decision_models/client.py#L32-L57">list</a>() -> ListDecisionModelsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

All configured decision models. `auth.api_key` is redacted.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.decision_models.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.decision_models.<a href="src/trueforge_sdk/settings/decision_models/client.py#L59-L97">create</a>(...) -> GetDecisionModelResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Fails if `name` is already taken. The first decision model becomes the default Auto uses. `auth.api_key`: a real value is required; redacted with no stored secret returns 400.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, CustomDecisionModel, DecisionModelAuth

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.decision_models.create(
    manifest=CustomDecisionModel(
        auth=DecisionModelAuth(
            api_key="api_key",
        ),
        base_url="base_url",
        model_id="model_id",
        name="name",
        type="custom",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `DecisionModelManifest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.decision_models.<a href="src/trueforge_sdk/settings/decision_models/client.py#L99-L137">create_or_update</a>(...) -> GetDecisionModelResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Upserts by `name`. The first decision model becomes the default Auto uses; replacing never moves it. `auth.api_key`: real value sets/rotates; redacted keeps existing (400 if none).
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, CustomDecisionModel, DecisionModelAuth

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.decision_models.create_or_update(
    manifest=CustomDecisionModel(
        auth=DecisionModelAuth(
            api_key="api_key",
        ),
        base_url="base_url",
        model_id="model_id",
        name="name",
        type="custom",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `DecisionModelManifest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.decision_models.<a href="src/trueforge_sdk/settings/decision_models/client.py#L139-L171">delete</a>(...) -> DeleteDecisionModelResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Rejected for the default decision model; make another the default first.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.decision_models.delete(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — Decision model name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.decision_models.<a href="src/trueforge_sdk/settings/decision_models/client.py#L173-L205">set_default</a>(...) -> GetDecisionModelResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Make a decision model the one Auto uses, replacing the current default.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.decision_models.set_default(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — Decision model name.
    
</dd>
</dl>

<dl>
<dd>

**is_default:** `typing.Literal` — Makes this the decision model Auto uses, replacing the current default.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Settings McpServers
<details><summary><code>client.settings.mcp_servers.<a href="src/trueforge_sdk/settings/mcp_servers/client.py#L32-L57">list</a>() -> ListMcpServersResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Configured MCP servers with auth_status. Header secrets are redacted.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.mcp_servers.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.mcp_servers.<a href="src/trueforge_sdk/settings/mcp_servers/client.py#L59-L94">create</a>(...) -> GetMcpServerResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Creates an MCP server by `name`. Fails if `name` is already taken. Runs DCR registration when `auth.type` is `dcr`. Header secrets: real value required; redacted with no stored value returns 400.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, RemoteMcpServerManifest

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.mcp_servers.create(
    manifest=RemoteMcpServerManifest(
        description="description",
        name="name",
        type="remote",
        url="url",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `McpServerManifest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.mcp_servers.<a href="src/trueforge_sdk/settings/mcp_servers/client.py#L96-L131">create_or_update</a>(...) -> GetMcpServerResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Create or replace by `name`. Header secrets: real value sets/rotates; redacted keeps existing (400 if none).
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, RemoteMcpServerManifest

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.mcp_servers.create_or_update(
    manifest=RemoteMcpServerManifest(
        description="description",
        name="name",
        type="remote",
        url="url",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `McpServerManifest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.mcp_servers.<a href="src/trueforge_sdk/settings/mcp_servers/client.py#L133-L163">get</a>(...) -> GetMcpServerResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

A single MCP server by name, with nested live auth_status (settings / admin projection). Header auth values are redacted.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.mcp_servers.get(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — MCP server name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.mcp_servers.<a href="src/trueforge_sdk/settings/mcp_servers/client.py#L165-L195">delete</a>(...) -> DeleteMcpServerResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Deletes an MCP server by `name`, along with every stored OAuth token for it. Rejected while any agent still lists the server.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.mcp_servers.delete(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — MCP server name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Settings MemoryProviders
<details><summary><code>client.settings.memory_providers.<a href="src/trueforge_sdk/settings/memory_providers/client.py#L30-L55">get</a>() -> GetMemoryProviderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

The configured provider for this tenant. `auth.api_key` is redacted when present.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.memory_providers.get()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.memory_providers.<a href="src/trueforge_sdk/settings/memory_providers/client.py#L57-L96">create_or_update</a>(...) -> GetMemoryProviderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Upserts the single memory provider for this tenant. `auth.api_key`: real value sets/rotates; redacted keeps existing (400 if none).
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, MemoryProviderManifest, ZepMemoryProviderAuth

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.memory_providers.create_or_update(
    manifest=MemoryProviderManifest(
        auth=ZepMemoryProviderAuth(
            api_key="api_key",
        ),
        type="zep",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `MemoryProviderManifest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Settings ModelProviders
<details><summary><code>client.settings.model_providers.<a href="src/trueforge_sdk/settings/model_providers/client.py#L32-L57">list</a>() -> ListModelProvidersResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

All configured providers with nested manifests.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.model_providers.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.model_providers.<a href="src/trueforge_sdk/settings/model_providers/client.py#L59-L107">create</a>(...) -> GetModelProviderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Creates a provider (models included). Fails if `name` is already taken. Well-known types use `type` as `name` (one each); `custom` is named by the caller. `auth.api_key`: real value required; redacted with no stored secret returns 400.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, AlibabaModelProviderInput, ModelProviderAuth, ConfiguredModelInput, ModelPropertiesInput

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.model_providers.create(
    manifest=AlibabaModelProviderInput(
        auth=ModelProviderAuth(
            api_key="api_key",
        ),
        models=[
            ConfiguredModelInput(
                model_id="model_id",
                name="name",
                properties=ModelPropertiesInput(),
            )
        ],
        type="alibaba",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `ModelProviderManifestInput` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.model_providers.<a href="src/trueforge_sdk/settings/model_providers/client.py#L109-L163">create_or_update</a>(...) -> ListModelProvidersResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Saves the complete list of providers and their models, all or nothing. Providers left out are removed. `auth.api_key`: real value sets/rotates; redacted keeps existing (400 if none, or if `base_url` changed).
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, AlibabaModelProviderInput, ModelProviderAuth, ConfiguredModelInput, ModelPropertiesInput

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.model_providers.create_or_update(
    manifest=[
        AlibabaModelProviderInput(
            auth=ModelProviderAuth(
                api_key="api_key",
            ),
            models=[
                ConfiguredModelInput(
                    model_id="model_id",
                    name="name",
                    properties=ModelPropertiesInput(),
                )
            ],
            type="alibaba",
        )
    ],
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `typing.List[ModelProviderManifestInput]` — The complete list of providers. Stored providers left out are removed.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.model_providers.<a href="src/trueforge_sdk/settings/model_providers/client.py#L165-L197">delete</a>(...) -> DeleteModelProviderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Deletes a provider and every model it declares. Rejected while any agent still uses one of them.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.model_providers.delete(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — Model provider name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.model_providers.<a href="src/trueforge_sdk/settings/model_providers/client.py#L199-L235">delete_model</a>(...) -> DeleteModelProviderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Removes one model from a provider. Removing the last model removes the provider too.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.model_providers.delete_model(
    name="name",
    model_name="model_name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — Model provider name.
    
</dd>
</dl>

<dl>
<dd>

**model_name:** `str` — Name of the model within the provider.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Settings SandboxProviders
<details><summary><code>client.settings.sandbox_providers.<a href="src/trueforge_sdk/settings/sandbox_providers/client.py#L30-L55">get</a>() -> GetSandboxProviderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

The single configured sandbox provider for this tenant. `auth.api_key` is redacted.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.sandbox_providers.get()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.sandbox_providers.<a href="src/trueforge_sdk/settings/sandbox_providers/client.py#L57-L100">create_or_update</a>(...) -> GetSandboxProviderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Upserts the single sandbox provider for this tenant: creates it or replaces its entire configuration. `auth.api_key`: real value sets/rotates; redacted keeps existing (400 if none).
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, SandboxProviderManifest, DaytonaSandboxProviderAuth

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.sandbox_providers.create_or_update(
    manifest=SandboxProviderManifest(
        auth=DaytonaSandboxProviderAuth(
            api_key="api_key",
        ),
        auto_archive_interval_in_minutes=1,
        auto_delete_interval_in_minutes=1,
        auto_stop_interval_in_minutes=1,
        exec_timeout_ms=1,
        type="daytona",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `SandboxProviderManifest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Settings Skills
<details><summary><code>client.settings.skills.<a href="src/trueforge_sdk/settings/skills/client.py#L32-L57">list</a>() -> ListSkillsResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

All configured skills with nested manifests (settings / admin projection).
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.skills.list()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.skills.<a href="src/trueforge_sdk/settings/skills/client.py#L59-L95">create</a>(...) -> GetSkillResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Creates a skill keyed by `name`. Fails if `name` is already taken.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, GitSkill

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.skills.create(
    manifest=GitSkill(
        description="description",
        name="name",
        ref="ref",
        type="git",
        url="url",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `SkillManifest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.skills.<a href="src/trueforge_sdk/settings/skills/client.py#L97-L133">create_or_update</a>(...) -> GetSkillResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Full upsert keyed by `name`: creates the skill or replaces its entire manifest.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, GitSkill

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.skills.create_or_update(
    manifest=GitSkill(
        description="description",
        name="name",
        ref="ref",
        type="git",
        url="url",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `SkillManifest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.skills.<a href="src/trueforge_sdk/settings/skills/client.py#L135-L165">delete</a>(...) -> DeleteSkillResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Deletes a skill by `name`. Rejected while any agent still lists the skill.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.skills.delete(
    name="name",
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**name:** `str` — Skill name.
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

## Settings WebSearchProviders
<details><summary><code>client.settings.web_search_providers.<a href="src/trueforge_sdk/settings/web_search_providers/client.py#L30-L55">get</a>() -> GetWebSearchProviderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

The configured provider for this tenant. `auth.api_key` is redacted when present.
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.web_search_providers.get()

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

<details><summary><code>client.settings.web_search_providers.<a href="src/trueforge_sdk/settings/web_search_providers/client.py#L57-L96">create_or_update</a>(...) -> GetWebSearchProviderResponse</code></summary>
<dl>
<dd>

#### 📝 Description

<dl>
<dd>

<dl>
<dd>

Upserts the single web search provider for this tenant. `auth.api_key`: real value sets/rotates; redacted keeps existing (400 if none).
</dd>
</dl>
</dd>
</dl>

#### 🔌 Usage

<dl>
<dd>

<dl>
<dd>

```python
from trueforge_sdk import TrueForge, WebSearchProviderManifest, ParallelWebSearchProviderAuth

client = TrueForge(
    token="<token>",
    base_url="https://yourhost.com/path/to/api",
)

client.settings.web_search_providers.create_or_update(
    manifest=WebSearchProviderManifest(
        auth=ParallelWebSearchProviderAuth(
            api_key="api_key",
        ),
        type="parallel",
    ),
)

```
</dd>
</dl>
</dd>
</dl>

#### ⚙️ Parameters

<dl>
<dd>

<dl>
<dd>

**manifest:** `WebSearchProviderManifest` 
    
</dd>
</dl>

<dl>
<dd>

**request_options:** `typing.Optional[RequestOptions]` — Request-specific configuration.
    
</dd>
</dl>
</dd>
</dl>


</dd>
</dl>
</details>

