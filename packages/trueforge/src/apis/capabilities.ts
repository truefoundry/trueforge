import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { Logger } from 'winston';
import { areCatalogSettingsAvailable, hasAdminRole, type ResolveRequestContext } from '../auth/identity';
import configuration, { artifactsCapabilityForTenant } from '../config';
import {
  getAutoModelRoutingForTenant,
  isMemoryEnabledForTenant,
  isWebSearchEnabledForTenant,
  type IConfigurationStore,
} from '../db/configurationStore';
import type { IMemoryProviderStore } from '../db/memoryProviderStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import type { ISandboxEnvironmentStore } from '../db/sandboxEnvironmentStore';
import type { WithTransaction } from '../db/transaction';
import type { IUserStore } from '../db/userStore';
import type { IWebSearchProviderStore } from '../db/webSearchProviderStore';
import { hasConfiguredMemoryProvider } from '../memory/providers';
import {
  getCapabilitiesRoute,
  type ArtifactsCapability,
  type AutoCapability,
  type SessionSharingCapability,
} from '../routes/capabilityRoutes';
import { canRouteEveryCategory, listAutoCandidateModels } from '../runtime/autoModelRouting';
import type { ResolveModelRouting } from '../runtime/modelRouting';
import { sandboxEnvironmentsEnabled } from '../sandbox/environment/support';
import { SRT_HOST_BINARY_LABELS } from '../sandbox/local/core/hostRun';
import { getCachedLocalSandboxSupport, isLocalSandboxFallbackEnabled } from '../sandbox/localRuntime';
import { hasTrueFoundrySandboxProviderConfig } from '../truefoundry/resolveTrueFoundrySandboxProviderConfig';
import { hasConfiguredWebSearchProvider } from '../websearch/providers';

const LIST_FORMAT = new Intl.ListFormat('en', { type: 'conjunction' });

async function isDefaultEnvironmentPending<TTransaction>({
  tenant_id,
  store,
}: {
  tenant_id: string;
  store: ISandboxEnvironmentStore<TTransaction>;
}): Promise<boolean> {
  const defaultEnv = await store.getDefaultEnvironment({ tenant_id });
  if (defaultEnv === undefined) {
    return false;
  }
  if (defaultEnv.version.status === 'pending') {
    return true;
  }
  // After a failed build, active_version stays failed while a rebuild inserts a pending latest version.
  const latest = await store.getEnvironment({ tenant_id, name: defaultEnv.environment.name });
  return latest?.version.status === 'pending';
}

function sandboxDisabledReasons(defaultPending: boolean): { sandbox: string; skill: string } {
  if (defaultPending) {
    return {
      sandbox: 'The sandbox image is still being prepared — retry shortly.',
      skill: 'Skills run in a sandbox whose image is still being prepared — retry shortly.',
    };
  }
  const support = configuration.STANDALONE ? getCachedLocalSandboxSupport() : undefined;
  if (support?.supported === false) {
    // Only expose known package names, never raw probe output or host paths.
    const missing = Object.entries(SRT_HOST_BINARY_LABELS)
      .filter(([name]) =>
        support.attempts?.some(
          attempt => attempt.kind === 'host' && attempt.name === name && attempt.resolved === undefined,
        ),
      )
      .map(([, label]) => label);
    const sandbox =
      missing.length > 0
        ? `The local sandbox needs ${LIST_FORMAT.format(missing)} on this host; install ${missing.length === 1 ? 'it' : 'them'}, or configure a hosted sandbox provider.`
        : 'The local sandbox is unavailable on this host; configure a hosted sandbox provider.';
    return { sandbox, skill: `Skills run in a sandbox. ${sandbox}` };
  }
  return {
    sandbox: 'No sandbox provider is configured.',
    skill: 'Skills run in a sandbox, which is not configured.',
  };
}

/**
 * Settings sections the caller may open.
 *
 * Catalog sections need a deployment that owns its own catalogs; the tenant switches
 * (web search, memory, auto model routing) only need the admin role, so a TrueFoundry tenant
 * admin reaches them while provider editing stays with the platform. In TrueFoundry mode the
 * memory section also needs the platform's provider, which the env offers per tenant. Auto
 * model routing is closed only where the platform has not enabled it for the tenant (a deployment
 * without a decision model keeps it open so one can be configured); `manage_providers` there
 * means editing the candidate-model list (there is no separate provider catalog).
 */
function settingsCapability({
  isAdmin,
  ownsCatalogs,
  hasMemoryProvider,
  autoConfigured,
}: {
  isAdmin: boolean;
  /** False in TrueFoundry mode, where the platform owns the provider catalogs. */
  ownsCatalogs: boolean;
  /** In TrueFoundry mode, true when the platform's env offers memory to the tenant. */
  hasMemoryProvider: boolean;
  /** True unless the platform has not enabled model routing for this tenant (Auto settings can be shown). */
  autoConfigured: boolean;
}) {
  const canManageProviders = ownsCatalogs && isAdmin;
  const catalogSection = { enabled: canManageProviders, manage_providers: canManageProviders };
  const autoModelRoutingSection = {
    enabled: isAdmin && autoConfigured,
    manage_providers: isAdmin && autoConfigured,
  };
  return {
    model_providers: { enabled: isAdmin, manage_providers: isAdmin },
    mcp_servers: catalogSection,
    skills: catalogSection,
    sandbox_providers: catalogSection,
    web_search: { enabled: isAdmin, manage_providers: canManageProviders },
    memory_providers: { enabled: isAdmin && (ownsCatalogs || hasMemoryProvider), manage_providers: canManageProviders },
    auto_model_routing: autoModelRoutingSection,
    decision_models: catalogSection,
  };
}

const AUTO_TURNED_OFF_REASON = 'Auto mode is turned off for this tenant - it can be turned back on in settings.';
const AUTO_NEEDS_DECISION_MODEL_REASON = 'Auto mode needs a decision model - one can be configured in settings.';
const AUTO_UNAVAILABLE_REASON = 'Auto mode is not available for now';
const AUTO_MODELS_RESTRICTED_REASON =
  'Auto mode has no usable models - models need to be added to the global list of candidate models in settings.';

/**
 * Enabled when routing is set up, the tenant switch is on, and the user's candidate models cover every routing
 * category. `not_supported` (no routing) hides Auto in clients. A failed model listing fails the request, so clients
 * keep their last known capabilities.
 */
async function autoCapability({
  tenant_id,
  modelProviderStore,
  configurationStore,
  resolveModelRouting,
}: {
  tenant_id: string;
  modelProviderStore: IModelProviderStore;
  configurationStore: IConfigurationStore;
  resolveModelRouting: ResolveModelRouting;
}): Promise<AutoCapability> {
  const routing = await resolveModelRouting(tenant_id);
  if (routing.status === 'unavailable') {
    return routing.reason === 'no_decision_model'
      ? { status: 'disabled', reason: AUTO_NEEDS_DECISION_MODEL_REASON }
      : { status: 'not_supported' };
  }
  const autoModelRouting = await getAutoModelRoutingForTenant({ tenant_id, store: configurationStore });
  if (!autoModelRouting.enabled) {
    return { status: 'disabled', reason: AUTO_TURNED_OFF_REASON };
  }
  if (autoModelRouting.candidate_models.length === 0) {
    return { status: 'disabled', reason: AUTO_MODELS_RESTRICTED_REASON };
  }
  const candidateModels = await listAutoCandidateModels({ tenant_id, modelProviderStore, autoModelRouting });
  if (canRouteEveryCategory(candidateModels)) {
    return { status: 'enabled' };
  }
  // Auto is blocked either by the admin's list (the user's own models could route every category) or by the user
  // lacking models. The reason shown differs.
  const accessibleModels = await modelProviderStore.listModels({ tenant_id });
  const adminListIsTooNarrow = canRouteEveryCategory(accessibleModels);
  return {
    status: 'disabled',
    reason: adminListIsTooNarrow ? AUTO_MODELS_RESTRICTED_REASON : AUTO_UNAVAILABLE_REASON,
  };
}

export function createCapabilitiesRouter<TTransaction>(deps: {
  sandboxEnvironmentStore: ISandboxEnvironmentStore<TTransaction>;
  webSearchProviderStore: IWebSearchProviderStore<TTransaction>;
  configurationStore: IConfigurationStore;
  memoryProviderStore: IMemoryProviderStore<TTransaction>;
  resolveModelProviderStore: (c: Context) => IModelProviderStore<TTransaction>;
  resolveModelRouting: ResolveModelRouting;
  userStore: IUserStore;
  withTransaction: WithTransaction<TTransaction>;
  logger: Logger;
  resolveRequestContext: ResolveRequestContext;
}) {
  const router = new OpenAPIHono();
  router.openapi(getCapabilitiesRoute, async c => {
    const requestContext = deps.resolveRequestContext(c);
    // Shared TFY provider (incl. on-prem with no env tip), any enabled ready env, or local fallback.
    // hasTrueFoundrySandboxProviderConfig never throws — incomplete TFY settings stay "disabled".
    const sandboxEnabled =
      hasTrueFoundrySandboxProviderConfig() ||
      isLocalSandboxFallbackEnabled() ||
      (await deps.sandboxEnvironmentStore.hasUsableEnvironment({ tenant_id: requestContext.tenant_id }));
    // Only read the default row on the disabled path; a pending image beats a failed local probe.
    const disabledReasons = sandboxEnabled
      ? undefined
      : sandboxDisabledReasons(
          await isDefaultEnvironmentPending({
            tenant_id: requestContext.tenant_id,
            store: deps.sandboxEnvironmentStore,
          }),
        );
    const [hasProvider, tenantAllowsWebSearch, tenantAllowsMemory, hasMemoryProvider, auto] = await Promise.all([
      hasConfiguredWebSearchProvider({
        tenant_id: requestContext.tenant_id,
        store: deps.webSearchProviderStore,
      }),
      isWebSearchEnabledForTenant({
        tenant_id: requestContext.tenant_id,
        store: deps.configurationStore,
      }),
      isMemoryEnabledForTenant({
        tenant_id: requestContext.tenant_id,
        store: deps.configurationStore,
      }),
      hasConfiguredMemoryProvider({
        tenant_id: requestContext.tenant_id,
        store: deps.memoryProviderStore,
      }),
      autoCapability({
        tenant_id: requestContext.tenant_id,
        modelProviderStore: deps.resolveModelProviderStore(c),
        configurationStore: deps.configurationStore,
        resolveModelRouting: deps.resolveModelRouting,
      }),
    ]);

    const webSearchResponse: { enabled: boolean; reason?: string } = {
      enabled: true,
    };
    if (!tenantAllowsWebSearch) {
      webSearchResponse.enabled = false;
      webSearchResponse.reason = 'Web search is turned off for this tenant - an admin can turn it back on in settings.';
    } else if (!hasProvider) {
      webSearchResponse.enabled = false;
      webSearchResponse.reason = 'Web search needs a provider, which is not configured.';
    }

    // Left out without a provider, so clients hide every memory setting.
    let memoryResponse: { enabled: boolean; reason?: string } | undefined;
    if (hasMemoryProvider && tenantAllowsMemory) {
      memoryResponse = { enabled: true };
    } else if (hasMemoryProvider) {
      memoryResponse = {
        enabled: false,
        reason: 'Memory is turned off for this tenant - an admin can turn it back on in settings.',
      };
    }
    const sessionSharing: SessionSharingCapability = {
      granularity: deps.userStore.supportsUserLookup ? 'subject' : 'tenant',
    };
    const tenantArtifacts = artifactsCapabilityForTenant(requestContext.tenant_id);
    const artifacts: ArtifactsCapability =
      tenantArtifacts.status === 'enabled' && !sandboxEnabled
        ? { status: 'disabled', reason: 'Artifacts need a sandbox, which is not configured.' }
        : tenantArtifacts;
    return c.json(
      {
        data: {
          sandbox: {
            enabled: sandboxEnabled,
            ...(disabledReasons === undefined ? {} : { reason: disabledReasons.sandbox }),
            environments: { enabled: sandboxEnvironmentsEnabled() },
          },
          skill: disabledReasons === undefined ? { enabled: true } : { enabled: false, reason: disabledReasons.skill },
          settings: settingsCapability({
            isAdmin: hasAdminRole(requestContext),
            ownsCatalogs: areCatalogSettingsAvailable(),
            hasMemoryProvider,
            autoConfigured: auto.status !== 'not_supported',
          }),
          web_search: webSearchResponse,
          ...(memoryResponse && { memory: memoryResponse }),
          auto_model_routing: auto,
          artifacts,
          session_sharing: sessionSharing,
          channels: { enabled: configuration.CHANNELS_ENABLED },
        },
      },
      200,
    );
  });
  return router;
}
