import { OpenAPIHono, type RouteHandler } from '@hono/zod-openapi';
import { MIN_AUTO_CANDIDATE_MODELS } from '@truefoundry/trueforge-core/core';
import type { Context } from 'hono';
import type { ResolveRequestContext } from '../auth/identity';
import { isModelAllowedForTenant, type ConfigurationRecord, type IConfigurationStore } from '../db/configurationStore';
import type { IModelProviderStore } from '../db/modelProviderStore';
import { getConfigurationRoute, patchConfigurationRoute } from '../routes/configurationRoutes';
import { validateAutoCandidateModels } from '../runtime/autoModelRouting';
import type { ResolveModelRouting } from '../runtime/modelRouting';
import {
  DEFAULT_CONFIGURATION_MANIFEST,
  type AutoModelRoutingConfiguration,
  type AutoModelRoutingConfigurationPatch,
  type Configuration,
  type ConfigurationManifest,
  type ConfigurationManifestPatch,
  type ModelsConfiguration,
  type ModelsConfigurationPatch,
  type UpdateConfigurationRequest,
} from '../schemas/configuration';

const MIN_CANDIDATE_MODELS_TO_ENABLE_MESSAGE = `Choose at least ${String(MIN_AUTO_CANDIDATE_MODELS)} candidate models before turning on auto model routing.`;

export interface ConfigurationRouterDeps {
  resolveConfigurationStore: (c: Context) => IConfigurationStore;
  /** The caller's models: an admin can only make Auto pick models they have access to. */
  resolveModelProviderStore: (c: Context) => IModelProviderStore;
  resolveModelRouting: ResolveModelRouting;
  resolveRequestContext: ResolveRequestContext;
}

function toConfiguration(record: ConfigurationRecord): Configuration {
  return { manifest: record.manifest, updated_at: record.updated_at };
}

function applyAutoModelRoutingPatch({
  current,
  patch,
}: {
  current: AutoModelRoutingConfiguration;
  patch: AutoModelRoutingConfigurationPatch | undefined;
}): AutoModelRoutingConfiguration {
  if (patch === undefined) {
    return current;
  }
  // Turning Auto off clears its candidates unless the same patch sends a new list.
  if (patch.enabled === false && patch.candidate_models === undefined) {
    return { enabled: false, candidate_models: [] };
  }
  return {
    enabled: patch.enabled ?? current.enabled,
    candidate_models: [...new Set(patch.candidate_models ?? current.candidate_models)],
  };
}

function applyModelsPatch({
  current,
  patch,
}: {
  current: ModelsConfiguration;
  patch: ModelsConfigurationPatch | undefined;
}): ModelsConfiguration {
  if (patch === undefined) {
    return current;
  }
  return {
    names: patch.names === undefined ? current.names : [...new Set(patch.names)],
    auto_routing: applyAutoModelRoutingPatch({ current: current.auto_routing, patch: patch.auto_routing }),
  };
}

/** Listed per switch so a new switch cannot be silently dropped from a patch. */
function applyPatch({
  current,
  patch,
}: {
  current: ConfigurationManifest;
  patch: ConfigurationManifestPatch;
}): ConfigurationManifest {
  return {
    web_search: patch.web_search ?? current.web_search,
    memory: patch.memory ?? current.memory,
    models: applyModelsPatch({ current: current.models, patch: patch.models }),
  };
}

export function createConfigurationRouter(deps: ConfigurationRouterDeps) {
  const getHandler: RouteHandler<typeof getConfigurationRoute> = async c => {
    const requestContext = deps.resolveRequestContext(c);
    // Reading materialises the row, so a tenant always has a stored document after
    // its first visit. The store only inserts when nothing is saved.
    const record = await deps.resolveConfigurationStore(c).getOrCreateConfiguration({
      tenant_id: requestContext.tenant_id,
      default_manifest: DEFAULT_CONFIGURATION_MANIFEST,
    });
    return c.json({ data: toConfiguration(record) }, 200);
  };

  const patchHandler: RouteHandler<typeof patchConfigurationRoute> = async c => {
    const body: UpdateConfigurationRequest = c.req.valid('json');
    const requestContext = deps.resolveRequestContext(c);
    const store = deps.resolveConfigurationStore(c);
    // A tenant with nothing saved starts from the defaults without a row being written, so a rejected patch leaves none.
    const current =
      (await store.getConfiguration(requestContext.tenant_id))?.manifest ?? DEFAULT_CONFIGURATION_MANIFEST;
    const manifest = applyPatch({ current, patch: body.manifest });

    const autoPatch = body.manifest.models?.auto_routing;
    // Drop Auto candidates that the new allowlist no longer includes, unless the caller sent a new candidate list.
    let autoCandidatesDropped = false;
    if (body.manifest.models?.names !== undefined && autoPatch?.candidate_models === undefined) {
      const allowedCandidates = manifest.models.auto_routing.candidate_models.filter(name =>
        isModelAllowedForTenant({ name, allowedModelNames: manifest.models.names }),
      );
      if (allowedCandidates.length !== manifest.models.auto_routing.candidate_models.length) {
        autoCandidatesDropped = true;
        manifest.models.auto_routing = {
          ...manifest.models.auto_routing,
          candidate_models: allowedCandidates,
        };
      }
    }

    // Auto is never on without a valid list; turning it off or patching other switches skips this check.
    const isAutoChange = autoPatch?.candidate_models !== undefined || autoPatch?.enabled === true;
    const shouldValidateAuto = isAutoChange || (autoCandidatesDropped && manifest.models.auto_routing.enabled);
    if (shouldValidateAuto) {
      // Routing availability is only required when the caller explicitly changes Auto; a models.names-only
      // update that drops candidates shouldn't be blocked if routing was later disabled for the tenant.
      if (isAutoChange) {
        const routing = await deps.resolveModelRouting(requestContext.tenant_id);
        if (routing.status === 'unavailable') {
          const message =
            routing.reason === 'no_decision_model'
              ? 'Configure a decision model before changing auto model routing.'
              : 'Model routing is not enabled for this tenant.';
          return c.json({ error: { message } }, 400);
        }
      }
      const { candidate_models } = manifest.models.auto_routing;
      if (candidate_models.length < MIN_AUTO_CANDIDATE_MODELS) {
        return c.json({ error: { message: MIN_CANDIDATE_MODELS_TO_ENABLE_MESSAGE } }, 400);
      }
      const rejection = await validateAutoCandidateModels({
        names: candidate_models,
        tenant_id: requestContext.tenant_id,
        modelProviderStore: deps.resolveModelProviderStore(c),
      });
      if (rejection?.type === 'inaccessible') {
        return c.json(
          { error: { message: 'You do not have access to all candidate models in the provided list.' } },
          400,
        );
      }
      if (rejection !== undefined) {
        return c.json({ error: { message: rejection.message } }, 400);
      }
      if (candidate_models.some(name => !isModelAllowedForTenant({ name, allowedModelNames: manifest.models.names }))) {
        return c.json(
          { error: { message: 'Auto candidate models must be included in the tenant’s allowed models.' } },
          400,
        );
      }
    }

    // Checked only when names are sent, so an Auto-only patch is not blocked by a name that became unavailable.
    if (body.manifest.models?.names !== undefined) {
      const accessibleModels = await deps.resolveModelProviderStore(c).listModels({
        tenant_id: requestContext.tenant_id,
      });
      const accessibleNames = new Set(accessibleModels.map(model => model.name));
      if (manifest.models.names.some(name => !accessibleNames.has(name))) {
        return c.json({ error: { message: 'You do not have access to all models in the provided list.' } }, 400);
      }
    }

    const record = await store.upsertConfiguration({ tenant_id: requestContext.tenant_id, manifest });
    return c.json({ data: toConfiguration(record) }, 200);
  };

  const router = new OpenAPIHono();
  router.openapi(getConfigurationRoute, getHandler);
  router.openapi(patchConfigurationRoute, patchHandler);
  return router;
}
