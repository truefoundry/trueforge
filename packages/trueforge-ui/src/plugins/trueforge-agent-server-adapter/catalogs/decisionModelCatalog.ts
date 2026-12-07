/**
 * Maps trueforge-ui decision-model calls onto Harness `/api/v1/settings/decision-models`
 * (one model per tenant, upsert only) and `/api/v1/catalogs/decision-models`.
 */
import type { TrueForge } from '@truefoundry/trueforge-sdk';
import { TrueForgeApi } from '@truefoundry/trueforge-sdk';
import type {
  DecisionModelBase,
  DecisionModelCatalogEntry,
  DecisionModelCatalogServer,
} from '../../../server/types.js';

export function toUiCatalogEntry(entry: TrueForgeApi.CatalogDecisionModel): DecisionModelCatalogEntry {
  return {
    modelId: entry.modelId,
    baseUrl: entry.baseUrl,
    ...(entry.logo === undefined ? {} : { logo: entry.logo }),
  };
}

export function toUiDecisionModel(manifest: TrueForgeApi.DecisionModelManifest): DecisionModelBase {
  return { modelId: manifest.modelId, baseUrl: manifest.baseUrl };
}

export function toHarnessManifest({
  modelId,
  baseUrl,
  apiKey,
}: {
  modelId: string;
  baseUrl: string;
  apiKey: string;
}): TrueForgeApi.DecisionModelManifest {
  return { modelId, baseUrl, auth: { apiKey } };
}

/** Settings decision-model port for `createTrueForgeServer`. */
export function createDecisionModelCatalog(client: TrueForge): DecisionModelCatalogServer {
  async function getStored(): Promise<TrueForgeApi.DecisionModelManifest | null> {
    try {
      const body = await client.settings.decisionModels.get();
      return body.data;
    } catch (err) {
      if (err instanceof TrueForgeApi.NotFoundError) {
        return null;
      }
      throw err;
    }
  }

  return {
    getDecisionModelCatalog: async () => {
      const body = await client.catalogs.decisionModels.list();
      return body.data.map(toUiCatalogEntry);
    },
    getDecisionModel: async () => {
      const stored = await getStored();
      return stored === null ? null : toUiDecisionModel(stored);
    },
    createOrUpdateDecisionModel: async req => {
      const typedKey = req.apiKey?.trim();
      // The server keeps the stored key when it receives the redacted value it returned on GET.
      const apiKey = typedKey !== undefined && typedKey !== '' ? typedKey : (await getStored())?.auth.apiKey;
      if (apiKey === undefined) {
        throw new Error('An API key is required to set up the decision model.');
      }
      const body = await client.settings.decisionModels.createOrUpdate(
        toHarnessManifest({ modelId: req.modelId, baseUrl: req.baseUrl, apiKey }),
      );
      return toUiDecisionModel(body.data);
    },
  };
}
