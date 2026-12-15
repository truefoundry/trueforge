import type { AgentSpec } from '@truefoundry/trueforge-core/agent-session';
import {
  AUTO_MODEL,
  MIN_AUTO_CANDIDATE_MODELS,
  parseModelFqn,
  Sandbox,
  SkillMounter,
  type AgentModel,
  type AgentTracing,
  type DaytonaSandboxEnvironment,
  type McpConnection,
  type ModelParams,
  type SandboxProvider,
  type Skill,
  type VercelAIProviderConfig,
} from '@truefoundry/trueforge-core/core';
import { HTTPException } from 'hono/http-exception';
import { join } from 'node:path';
import type { Logger } from 'winston';
import configuration from '../config';
import {
  getAutoModelRoutingForTenant,
  isMemoryEnabledForTenant,
  isWebSearchEnabledForTenant,
  type IConfigurationStore,
} from '../db/configurationStore';
import type { IMcpServerStore, IMcpServerWithAuthStore } from '../db/mcpServerStore';
import type { IMemoryProviderStore } from '../db/memoryProviderStore';
import type { IModelProviderStore, ModelProviderRecord } from '../db/modelProviderStore';
import type { ISandboxEnvironmentStore, SandboxEnvironmentWithVersion } from '../db/sandboxEnvironmentStore';
import type { ISandboxProviderStore, SandboxProviderRecord } from '../db/sandboxProviderStore';
import type { ISkillStore } from '../db/skillStore';
import type { TurnMetadata } from '../db/turnMetadata';
import type { IWebSearchProviderStore } from '../db/webSearchProviderStore';
import { hasConfiguredMemoryProvider } from '../memory/providers';
import { sandboxEnvironmentsEnabled } from '../sandbox/environment/support';
import { LocalSandboxProvider } from '../sandbox/local/provider/LocalSandboxProvider';
import { getCachedLocalSandboxSupport, isLocalSandboxFallbackEnabled } from '../sandbox/localRuntime';
import {
  toSandboxEnvironment,
  toSandboxProviderFromRecord,
  type ResolvedSandboxProvider,
} from '../sandbox/providerUtils';
import type { ReasoningEffort } from '../schemas/modelProvider';
import { hasConfiguredWebSearchProvider } from '../websearch/providers';
import { validateAutoCandidateModels } from './autoModelRouting';
import type { ResolveModelRouting } from './modelRouting';

export const AUTO_MODE_TURNED_OFF_MESSAGE = 'Auto mode is turned off for this tenant';

/**
 * Load turn-ready model config and defaults for a configured FQN (`provider/model`).
 * Malformed FQN or missing provider/model → HTTPException(422).
 */

export async function getModelDetails({
  tenant_id,
  name,
  store,
  turnMetadata,
}: {
  tenant_id: string;
  name: string;
  store: IModelProviderStore;
  turnMetadata?: TurnMetadata;
}): Promise<{
  providerConfig: VercelAIProviderConfig;
  defaultModelParams: ModelParams;
  modelProperties: AgentModel['properties'];
  reasoningEfforts: ReasoningEffort[] | undefined;
}> {
  const parsed = parseModelFqn(name);
  if (parsed === undefined) {
    throw new HTTPException(422, {
      message: `Model name must be a fully qualified "provider/model": ${name}`,
    });
  }
  let provider = await store.getProvider({
    tenant_id,
    name: parsed.providerName,
    model_name: parsed.modelName,
  });
  let model = provider?.manifest.models.find(entry => entry.name === parsed.modelName);
  if (model === undefined) {
    const gatewayModel = await findTrueFoundryGatewayModel({ tenant_id, modelId: name, store });
    if (gatewayModel !== undefined) {
      ({ provider, model } = gatewayModel);
    }
  }
  if (provider === undefined) {
    throw new HTTPException(422, {
      message: `Unknown model "${name}" — provider not configured`,
    });
  }
  if (model === undefined) {
    throw new HTTPException(422, {
      message: `Unknown model "${name}" — not configured on provider`,
    });
  }
  // Provider types are adapter names, so this assignment is what keeps them so: a type with no
  // `buildLanguageModel` case fails to compile here.
  const { type, base_url: baseUrl } = provider.manifest;
  return {
    providerConfig: {
      provider: { type, name: provider.name },
      model: { id: model.model_id, name: model.name },
      name,
      baseUrl,
      apiKey: provider.manifest.auth?.api_key ?? '',
      headers: turnMetadata === undefined ? {} : await store.resolveInvokeHeaders({ record: provider, turnMetadata }),
    },
    defaultModelParams: model.properties.max_output_tokens ? { max_tokens: model.properties.max_output_tokens } : {},
    modelProperties: { contextLength: model.properties.context_length },
    reasoningEfforts: model.properties.reasoning_efforts,
  };
}

/**
 * TrueFoundry mode names gateway models `account/model` (e.g. `tfy-managed/gpt-6.2-sol`), while a
 * standalone `truefoundry` provider names them `truefoundry/<name>` with a hyphen-only name. So that
 * an agent spec written against one deployment also runs on the other, a model ref that matches no
 * `provider/name` also resolves to the `truefoundry` provider model whose `model_id` is that ref.
 */
async function findTrueFoundryGatewayModel({
  tenant_id,
  modelId,
  store,
}: {
  tenant_id: string;
  modelId: string;
  store: IModelProviderStore;
}): Promise<
  | {
      provider: ModelProviderRecord;
      model: ModelProviderRecord['manifest']['models'][number];
    }
  | undefined
> {
  const providers = await store.listProviders({ tenant_id });
  for (const provider of providers) {
    if (provider.manifest.type !== 'truefoundry') {
      continue;
    }
    const model = provider.manifest.models.find(entry => entry.model_id === modelId);
    if (model !== undefined) {
      return { provider, model };
    }
  }
  return undefined;
}

/**
 * Load a configured MCP server for a turn, including the description deferred tools show.
 * Returns undefined when unregistered.
 *
 * TODO: OAuth header resolvers re-run on every RemoteMCP listTools/callTool; cache or gate later.
 */
export async function getMcpConnection({
  tenant_id,
  name,
  store,
  userRef,
  turnMetadata,
}: {
  tenant_id: string;
  name: string;
  store: Pick<IMcpServerWithAuthStore, 'getServer' | 'resolveInvokeHeaders'>;
  userRef: string;
  turnMetadata?: TurnMetadata;
}): Promise<McpConnection | undefined> {
  const record = await store.getServer({ tenant_id, name });
  if (record === undefined) {
    return undefined;
  }
  return {
    name: record.name,
    description: record.manifest.description,
    url: record.manifest.url,
    headers: store.resolveInvokeHeaders({
      record,
      userRef,
      ...(turnMetadata === undefined ? {} : { turnMetadata }),
    }),
  };
}

/** Single path segment under the sandboxes parent (`_` when sessionId is missing or unsafe). */
export function localSandboxSessionSegment(sessionId: string | undefined): string {
  if (sessionId === undefined || sessionId.length === 0 || sessionId.includes('/') || sessionId.includes('..')) {
    return '_';
  }
  return sessionId;
}

/**
 * Configured provider client, or standalone local fallback.
 * Fresh client per call (no network I/O until a provider method runs).
 * Environment is resolved separately via resolveSandboxEnvironment.
 */
export async function resolveSandboxProvider({
  tenant_id,
  store,
  logger,
  sessionId,
}: {
  tenant_id: string;
  store: ISandboxProviderStore;
  logger: Logger;
  sessionId: string;
}): Promise<ResolvedSandboxProvider | LocalSandboxProvider | undefined> {
  const record = await store.getSandboxProvider(tenant_id);
  if (record !== undefined) {
    return toSandboxProviderFromRecord({ record, tenant_id, logger });
  }
  if (!configuration.STANDALONE) {
    return undefined;
  }
  const support = getCachedLocalSandboxSupport();
  if (support?.supported !== true) {
    return undefined;
  }
  return new LocalSandboxProvider({
    sandboxRootPathParent: join(configuration.LOCAL_SANDBOX_ROOT_PARENT, localSandboxSessionSegment(sessionId)),
    codeModeSocketParentPath: configuration.CODE_MODE_SOCKET_PARENT,
    support,
    fileMaxBytesForDownload: configuration.SANDBOX_FILE_MAX_BYTES_FOR_DOWNLOAD,
    logger,
  });
}

function toReadySandboxEnvironment(loaded: SandboxEnvironmentWithVersion): DaytonaSandboxEnvironment {
  const name = loaded.environment.name;
  if (loaded.version.status !== 'ready') {
    throw new HTTPException(422, {
      message:
        loaded.version.status === 'failed'
          ? `Sandbox environment "${name}" build failed (${loaded.version.status_reason ?? 'unknown error'})`
          : `Sandbox environment "${name}" is not ready (status: ${loaded.version.status}) — retry shortly`,
    });
  }
  return toSandboxEnvironment({
    external_ref: loaded.version.external_ref,
    manifest: loaded.version.manifest,
    ...(loaded.mounted_secrets ? { mounted_secrets: loaded.mounted_secrets } : {}),
  });
}

/**
 * Load a ready sandbox environment for create. Throws 422 when a named environment is missing
 * or not ready. With no name, falls back to the tenant default and returns undefined when the
 * tenant has none or it is disabled.
 */
export async function resolveSandboxEnvironment({
  tenant_id,
  name,
  sandboxEnvironmentStore,
}: {
  tenant_id: string;
  name: string | undefined;
  sandboxEnvironmentStore: ISandboxEnvironmentStore;
}): Promise<DaytonaSandboxEnvironment | undefined> {
  if (name === undefined) {
    const fallback = await sandboxEnvironmentStore.getDefaultEnvironment({ tenant_id });
    if (fallback?.environment.enabled !== true) {
      return undefined;
    }
    return toReadySandboxEnvironment(fallback);
  }
  const loaded = await sandboxEnvironmentStore.getActiveEnvironment({
    tenant_id,
    name,
  });
  if (loaded === undefined) {
    throw new HTTPException(422, {
      message: `Unknown sandbox environment "${name}" — not configured`,
    });
  }
  return toReadySandboxEnvironment(loaded);
}

/**
 * Builds a Sandbox for one turn from a resolved provider, optional environment, and skill mounts.
 */
export function buildTurnSandbox<TEnvironment = undefined>(input: {
  provider: SandboxProvider<TEnvironment>;
  environment?: TEnvironment | undefined;
  logger: Logger;
  skills?: readonly Skill[];
  fileDownloadEnabled: boolean;
  existingSandboxId?: string | undefined;
  tracing: AgentTracing;
}): Sandbox<TEnvironment> {
  // Empty mounter still uploads requested-skills file so existing skills are cleaned up.
  return new Sandbox({
    provider: input.provider,
    ...(input.environment !== undefined ? { environment: input.environment } : {}),
    existingSandboxId: input.existingSandboxId,
    fileDownloadEnabled: input.fileDownloadEnabled,
    codeModeApprovalsEnabled: configuration.CODE_MODE_APPROVALS_ENABLED,
    codeModeApprovalTimeoutMs: configuration.CODE_MODE_APPROVAL_TIMEOUT_MS,
    mcpRequestTimeoutMs: configuration.MCP_REQUEST_TIMEOUT_MS,
    mcpConnectTimeoutMs: configuration.MCP_CONNECT_TIMEOUT_MS,
    skillMounter: new SkillMounter({ skills: input.skills ?? [] }),
    tracing: input.tracing,
    logger: input.logger,
  });
}

/**
 * Cross-checks an AgentSpec against configured models / MCP / skills and
 * sandbox capability. Throws HTTPException(422) for semantic failures.
 * Skills must exist in the skill store (git name) or pass SFY resolve (registry FQN).
 * When sandbox is enabled and the configured provider supports environments,
 * `config.sandbox.environment_name` is required.
 */
export async function validateAgentSpec({
  spec,
  tenant_id,
  modelProviderStore,
  mcpServerStore,
  skillStore,
  sandboxProviderStore,
  sandboxEnvironmentStore,
  webSearchProviderStore,
  memoryProviderStore,
  configurationStore,
  previousSpec,
  agentId,
  resolveModelRouting,
  allowDefaultCandidates = false,
}: {
  spec: AgentSpec;
  tenant_id: string;
  created_by_subject_id: string;
  modelProviderStore: IModelProviderStore;
  mcpServerStore: IMcpServerStore;
  skillStore: ISkillStore;
  sandboxProviderStore: ISandboxProviderStore;
  sandboxEnvironmentStore: ISandboxEnvironmentStore;
  webSearchProviderStore: IWebSearchProviderStore;
  memoryProviderStore: IMemoryProviderStore;
  configurationStore: IConfigurationStore;
  previousSpec: AgentSpec | undefined;
  agentId: string | undefined;
  /** `auto` is rejected when routing is unavailable for this tenant. */
  resolveModelRouting: ResolveModelRouting;
  allowDefaultCandidates?: boolean;
}): Promise<void> {
  // An auto model is only valid when this tenant routes models and allows Auto mode, and its candidates can route
  // every category.
  if (spec.model.type === AUTO_MODEL) {
    const routing = await resolveModelRouting(tenant_id);
    if (routing.status === 'unavailable') {
      throw new HTTPException(422, {
        message:
          routing.reason === 'no_decision_model'
            ? 'Model "auto" requires a decision model, which is not configured'
            : 'Model "auto" requires model routing to be enabled for this tenant',
      });
    }
    const autoModelRouting = await getAutoModelRoutingForTenant({ tenant_id, store: configurationStore });
    if (!autoModelRouting.enabled) {
      throw new HTTPException(422, { message: AUTO_MODE_TURNED_OFF_MESSAGE });
    }
    const listed = spec.model.candidate_models;
    // Only a chat may leave the list empty; a saved agent must list its own models.
    if (listed.length === 0 && !allowDefaultCandidates) {
      throw new HTTPException(422, {
        message: `model.candidate_models needs at least ${String(MIN_AUTO_CANDIDATE_MODELS)} models`,
      });
    }
    if (listed.length > 0) {
      const rejection = await validateAutoCandidateModels({ names: listed, tenant_id, modelProviderStore });
      if (rejection?.type === 'inaccessible') {
        throw new HTTPException(422, { message: 'candidate_models must only contain models you have access to' });
      }
      if (rejection?.type === 'rejected') {
        throw new HTTPException(422, { message: rejection.message });
      }
      // Auto only routes among the models an admin enabled in settings. A stored spec keeps the candidates it
      // already had, so removing one from settings does not break saved agents.
      const enabled = new Set(autoModelRouting.candidate_models);
      const kept = new Set(previousSpec?.model.type === AUTO_MODEL ? previousSpec.model.candidate_models : []);
      if (listed.some(name => !enabled.has(name) && !kept.has(name))) {
        throw new HTTPException(422, { message: 'candidate_models must only contain models enabled for Auto' });
      }
    }
  } else {
    const resolved = await getModelDetails({
      tenant_id,
      name: spec.model.name,
      store: modelProviderStore,
    });
    const reasoningEffort = spec.model.params?.reasoning_effort;
    if (reasoningEffort !== undefined) {
      const efforts = resolved.reasoningEfforts;
      if (efforts && efforts.length > 0 && !efforts.some(effort => effort === reasoningEffort)) {
        throw new HTTPException(422, {
          message: `Reasoning effort "${reasoningEffort}" is not supported by model "${spec.model.name}"`,
        });
      }
    }
  }

  const requestedMcpServers = spec.mcp_servers ?? [];
  if (requestedMcpServers.length > 0) {
    const names = requestedMcpServers.map(server => server.name);
    const configuredNames = new Set(
      (
        await mcpServerStore.listServers({
          tenant_id,
          names,
        })
      ).map(record => record.name),
    );
    const unknown = requestedMcpServers.find(server => !configuredNames.has(server.name));
    if (unknown !== undefined) {
      throw new HTTPException(422, {
        message: `Unknown MCP server "${unknown.name}" — not configured`,
      });
    }
  }

  const requestedSkills = spec.skills ?? [];
  if (requestedSkills.length > 0) {
    await skillStore.validateAgentSkills({
      tenant_id,
      skills: requestedSkills,
      agent_id: agentId,
    });
  }

  const wantsSandbox = spec.config.sandbox.enabled;
  const hasSkills = requestedSkills.length > 0;
  let sandboxProvider: SandboxProviderRecord | undefined;
  if (wantsSandbox || hasSkills) {
    sandboxProvider = await sandboxProviderStore.getSandboxProvider(tenant_id);
    if (sandboxProvider === undefined && !isLocalSandboxFallbackEnabled()) {
      throw new HTTPException(422, {
        message: hasSkills
          ? 'skills require a sandbox provider — configure via PUT /settings/sandbox-providers'
          : 'sandbox is enabled but no sandbox provider is configured — PUT /settings/sandbox-providers',
      });
    }
  }

  const environmentName = spec.config.sandbox.environment_name;
  // Daytona is the only env-capable provider; local fallback and TFY on-prem skip this.
  const environmentsRequired =
    wantsSandbox && sandboxEnvironmentsEnabled() && sandboxProvider?.manifest.type === 'daytona';
  if (environmentsRequired && environmentName === undefined) {
    throw new HTTPException(422, {
      message: 'sandbox.environment_name is required when sandbox is enabled',
    });
  }
  if (environmentName !== undefined) {
    const environment = await sandboxEnvironmentStore.getEnvironment({
      tenant_id,
      name: environmentName,
    });
    if (environment === undefined) {
      throw new HTTPException(422, {
        message: `Unknown sandbox environment "${environmentName}" — not configured`,
      });
    }
    if (!environment.environment.enabled && previousSpec?.config.sandbox.environment_name !== environmentName) {
      throw new HTTPException(422, {
        message: `Sandbox environment "${environmentName}" is disabled and cannot be selected`,
      });
    }
  }

  if (spec.config.web_search.enabled && previousSpec?.config.web_search.enabled !== true) {
    const tenantAllows = await isWebSearchEnabledForTenant({ tenant_id, store: configurationStore });
    if (!tenantAllows) {
      throw new HTTPException(422, {
        message:
          'web_search cannot be enabled because it is disabled for this tenant - an admin can re-enable it in settings',
      });
    }
    const hasProvider = await hasConfiguredWebSearchProvider({ tenant_id, store: webSearchProviderStore });
    if (!hasProvider) {
      throw new HTTPException(422, {
        message: 'web_search is enabled but no web-search provider is configured',
      });
    }
  }

  // Sessions may keep memory on a stored spec; agent save always re-checks (previousSpec undefined).
  // Turns still run without memory until the tenant switch and provider both hold again.
  if (spec.config.memory.enabled && previousSpec?.config.memory.enabled !== true) {
    const tenantAllows = await isMemoryEnabledForTenant({ tenant_id, store: configurationStore });
    if (!tenantAllows) {
      throw new HTTPException(422, {
        message:
          'memory cannot be enabled because it is disabled for this tenant - an admin can re-enable it in settings',
      });
    }
    const hasProvider = await hasConfiguredMemoryProvider({ tenant_id, store: memoryProviderStore });
    if (!hasProvider) {
      throw new HTTPException(422, { message: 'memory is enabled but no memory provider is configured' });
    }
  }
}
