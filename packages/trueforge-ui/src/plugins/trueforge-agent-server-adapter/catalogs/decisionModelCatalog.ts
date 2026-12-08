/**
 * Maps trueforge-ui decision-model calls onto Harness `/api/v1/settings/decision-models`
 * (one model per tenant, upsert only) and `/api/v1/catalogs/decision-models`.
 */
import type { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';
import type {
  DecisionModelBase,
  DecisionModelCatalogEntry,
  DecisionModelCatalogServer,
  DecisionModelType,
} from '../../../server/types.js';

export function toUiCatalogEntry(provider: TrueForgeApi.CatalogDecisionModelProvider): DecisionModelCatalogEntry {
  if (provider.type === 'custom') {
    return { type: provider.type, name: provider.type, models: [] };
  }
  return {
    type: provider.type,
    name: provider.type,
    ...(provider.logo === undefined ? {} : { logo: provider.logo }),
    models: provider.models.map(model => ({ modelId: model.modelId })),
  };
}

export function toUiDecisionModel(decisionModel: TrueForgeApi.ConfiguredDecisionModel): DecisionModelBase {
  const { name, isDefault, manifest } = decisionModel;
  return {
    name,
    type: manifest.type,
    modelId: manifest.modelId,
    ...(manifest.baseUrl === undefined ? {} : { baseUrl: manifest.baseUrl }),
    isDefault,
  };
}

export function toHarnessManifest({
  name,
  type,
  modelId,
  baseUrl,
  apiKey,
}: {
  name: string;
  type: DecisionModelType;
  modelId: string;
  baseUrl?: string | undefined;
  apiKey: string;
}): TrueForgeApi.DecisionModelManifest {
  const auth = { apiKey };
  if (type === 'custom') {
    if (baseUrl === undefined || baseUrl === '') {
      throw new Error('A base URL is required for a custom decision model.');
    }
    return { name, type, modelId, baseUrl, auth };
  }
  // A blank base URL keeps OpenAI's default endpoint.
  return { name, type, modelId, auth, ...(baseUrl === undefined || baseUrl === '' ? {} : { baseUrl }) };
}

/** Settings decision-model port for `createTrueForgeServer`. */
export function createDecisionModelCatalog(client: TrueForge): DecisionModelCatalogServer {
  return {
    getDecisionModelCatalog: async () => {
      const body = await client.catalogs.decisionModels.list();
      return body.data.map(toUiCatalogEntry);
    },
    listDecisionModels: async () => {
      const body = await client.settings.decisionModels.list();
      return body.data.map(toUiDecisionModel);
    },
    createDecisionModel: async req => {
      const body = await client.settings.decisionModels.create({
        manifest: toHarnessManifest({ ...req, apiKey: req.apiKey.trim() }),
      });
      return toUiDecisionModel(body.data);
    },
    updateDecisionModel: async req => {
      const typedKey = req.apiKey?.trim();
      // The server keeps the stored key when it receives the redacted value it returned on list.
      const apiKey =
        typedKey !== undefined && typedKey !== ''
          ? typedKey
          : (await client.settings.decisionModels.list()).data.find(item => item.name === req.name)?.manifest.auth
              .apiKey;
      if (apiKey === undefined) {
        throw new Error('An API key is required to set up the decision model.');
      }
      const body = await client.settings.decisionModels.createOrUpdate({
        manifest: toHarnessManifest({ ...req, apiKey }),
      });
      return toUiDecisionModel(body.data);
    },
    setDefaultDecisionModel: async ({ name }) => {
      const body = await client.settings.decisionModels.update(name, { isDefault: true });
      return toUiDecisionModel(body.data);
    },
    deleteDecisionModel: async ({ name }) => {
      const { data } = await client.settings.decisionModels.list();
      if (data.find(item => item.name === name)?.isDefault === true) {
        if (data.length > 1) {
          throw new Error('Make another decision model the default before removing this one.');
        }
        // The server refuses to delete a row that still holds the default flag.
        await client.settings.decisionModels.update(name, { isDefault: false });
      }
      await client.settings.decisionModels.delete(name);
    },
  };
}
