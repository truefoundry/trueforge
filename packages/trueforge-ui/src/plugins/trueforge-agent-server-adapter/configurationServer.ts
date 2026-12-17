/**
 * Maps the trueforge-ui tenant-switch port onto Harness
 * `/api/v1/settings/configuration` (admin-only, one document per tenant).
 */
import type { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';
import type { ConfigurationServer, TenantConfiguration, UpdateTenantConfigurationRequest } from '../../server/types.js';

function toUiConfiguration(manifest: TrueForgeApi.ConfigurationManifest): TenantConfiguration {
  return {
    webSearch: { enabled: manifest.webSearch.enabled },
    memory: { enabled: manifest.memory.enabled },
    autoModelRouting: {
      enabled: manifest.models.autoRouting.enabled,
      candidateModels: manifest.models.autoRouting.candidateModels,
    },
    allowedModels: manifest.models.names,
  };
}

function toWireModels(req: UpdateTenantConfigurationRequest): TrueForgeApi.ModelsConfigurationPatch | undefined {
  if (req.allowedModels === undefined && req.autoModelRouting === undefined) return undefined;
  return {
    ...(req.allowedModels === undefined ? {} : { names: req.allowedModels }),
    ...(req.autoModelRouting === undefined ? {} : { autoRouting: toWireAutoModelRouting(req.autoModelRouting) }),
  };
}

function toWireAutoModelRouting(
  change: NonNullable<UpdateTenantConfigurationRequest['autoModelRouting']>,
): TrueForgeApi.AutoModelRoutingConfigurationPatch {
  return {
    ...(change.enabled === undefined ? {} : { enabled: change.enabled }),
    ...(change.candidateModels === undefined ? {} : { candidateModels: change.candidateModels }),
  };
}

export function createConfigurationServer(client: TrueForge): ConfigurationServer {
  return {
    getConfiguration: async () => {
      const body = await client.settings.configuration.get();
      return toUiConfiguration(body.data.manifest);
    },
    updateConfiguration: async req => {
      const models = toWireModels(req);
      const body = await client.settings.configuration.update({
        manifest: {
          ...(req.webSearch === undefined ? {} : { webSearch: { enabled: req.webSearch.enabled } }),
          ...(req.memory === undefined ? {} : { memory: { enabled: req.memory.enabled } }),
          ...(models === undefined ? {} : { models }),
        },
      });
      return toUiConfiguration(body.data.manifest);
    },
  };
}
