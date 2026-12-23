/**
 * Maps trueforge-ui model-settings calls onto Harness
 *
 * UI: flat `apiKey` / model `id`. Harness: `auth.apiKey` / `modelId`.
 * Provider `id` in the UI is the Harness resource `name`.
 */
import type { TrueForge } from '@truefoundry/trueforge-sdk';
import { TrueForgeApi } from '@truefoundry/trueforge-sdk';
import type {
  CreateModelProviderRequest,
  ModelCatalogServer,
  ModelEntry,
  ModelProviderBase,
  ModelProviderCatalogEntry,
  UpdateModelProviderRequest,
} from '../../../server/types.js';

/** Custom-form rows omit properties and canonicalModel; catalog rows round-trip them. */
export type UiModelEntry = ModelEntry & {
  properties?: TrueForgeApi.ModelPropertiesInput;
  canonicalModel?: string;
};

export type UiModelProvider = ModelProviderBase<UiModelEntry>;
export type UiModelProviderCatalogEntry = ModelProviderCatalogEntry<UiModelEntry>;

export function toUiModelEntry(model: TrueForgeApi.ConfiguredModelOutput | TrueForgeApi.CatalogModel): UiModelEntry {
  return {
    id: model.modelId,
    name: model.name,
    ...(model.canonicalModel === undefined ? {} : { canonicalModel: model.canonicalModel }),
    ...('unavailable' in model && model.unavailable === true ? { available: false } : {}),
    properties: model.properties,
  };
}

export function toHarnessModelEntry(model: UiModelEntry): TrueForgeApi.ConfiguredModelInput {
  // `available` is derived from `unavailable` on read; the write schema rejects unknown fields.
  return {
    modelId: model.id,
    name: model.name,
    ...(model.canonicalModel === undefined ? {} : { canonicalModel: model.canonicalModel }),
    properties: model.properties ?? {},
  };
}

export function toUiModelProvider(provider: TrueForgeApi.ConfiguredModelProvider): UiModelProvider {
  const { name, manifest } = provider;
  return {
    id: name,
    type: manifest.type,
    name,
    ...(manifest.baseUrl === undefined ? {} : { baseUrl: manifest.baseUrl }),
    models: manifest.models.map(toUiModelEntry),
  };
}

export function toUiCatalogModelProviderEntry(
  provider: TrueForgeApi.CatalogModelProvider,
): UiModelProviderCatalogEntry {
  if (provider.type === 'custom') {
    return {
      type: provider.type,
      name: provider.type,
      supportedReasoningEfforts: provider.supportedReasoningEfforts,
      models: [],
    };
  }
  if (provider.type === 'truefoundry') {
    return {
      type: provider.type,
      name: provider.name,
      models: provider.models.map(toUiModelEntry),
    };
  }
  return {
    type: provider.type,
    name: provider.type,
    ...(provider.logo === undefined ? {} : { logo: provider.logo }),
    models: provider.models.map(toUiModelEntry),
  };
}

const PROVIDER_TYPES: readonly string[] = [...Object.values(TrueForgeApi.CatalogWellKnownModelProviderType), 'custom'];

function isProviderType(type: string): type is Exclude<TrueForgeApi.ModelProviderManifestInput['type'], 'truefoundry'> {
  return PROVIDER_TYPES.includes(type);
}

export function toHarnessModelProvider(req: {
  type: string;
  name: string;
  apiKey: string;
  baseUrl?: string;
  models: UiModelEntry[];
}): TrueForgeApi.ModelProviderManifestInput {
  const models = req.models.map(toHarnessModelEntry);
  if (req.type === 'truefoundry') {
    return { type: 'truefoundry', name: req.name, models: models.map(({ name }) => ({ name })) };
  }
  if (!isProviderType(req.type)) {
    throw new Error(`Unsupported model provider type: ${req.type}`);
  }
  const baseUrl = req.baseUrl?.trim() === '' ? undefined : req.baseUrl;
  // Only `custom` is named by its caller; the API names the rest after their type.
  if (req.type === 'custom') {
    if (baseUrl === undefined) {
      throw new Error(`Model providers of type "${req.type}" require a base URL`);
    }
    // Blank form field is ""; custom must omit auth on the wire (empty string is rejected).
    return {
      type: req.type,
      name: req.name,
      models,
      baseUrl,
      ...(req.apiKey === '' ? {} : { auth: { apiKey: req.apiKey } }),
    };
  }
  const auth = { apiKey: req.apiKey };
  if (baseUrl !== undefined) {
    return { type: req.type, auth, models, baseUrl };
  }
  return { type: req.type, auth, models };
}

/** A listed provider as the API takes it back. A TrueFoundry one is only a selection of model names. */
function toUnchangedProvider(
  manifest: TrueForgeApi.ModelProviderManifestOutput,
): TrueForgeApi.ModelProviderManifestInput {
  return manifest.type === 'truefoundry'
    ? { type: manifest.type, name: manifest.name, models: manifest.models.map(({ name }) => ({ name })) }
    : manifest;
}

/** Settings model-catalog port for `createTrueForgeServer`. */
export function createModelProviderCatalog(
  client: TrueForge,
): ModelCatalogServer<
  UiModelEntry,
  UiModelProvider,
  UiModelProviderCatalogEntry,
  CreateModelProviderRequest<UiModelEntry>,
  UpdateModelProviderRequest<UiModelEntry>
> {
  /** A provider with no stored key to fall back on; only custom and TrueFoundry ones may omit it. */
  function toNewProvider(req: CreateModelProviderRequest<UiModelEntry>): TrueForgeApi.ModelProviderManifestInput {
    const apiKey = req.apiKey.trim();
    if (apiKey === '' && req.type !== 'custom' && req.type !== 'truefoundry') {
      throw new Error('API key is required');
    }
    return toHarnessModelProvider({ ...req, apiKey });
  }

  return {
    getModelProviderCatalog: async () => {
      const body = await client.catalogs.modelProviders.list();
      return body.data.map(toUiCatalogModelProviderEntry);
    },
    listModelProviders: async () => {
      const body = await client.settings.modelProviders.list();
      return body.data.map(toUiModelProvider);
    },
    createModelProvider: async req => {
      const body = await client.settings.modelProviders.create({ manifest: toNewProvider(req) });
      return toUiModelProvider(body.data);
    },
    updateModelProvider: async req => {
      // The API saves the complete list, so send the other providers back as they were listed.
      const listed = await client.settings.modelProviders.list();
      const existing = listed.data.find(provider => provider.name === req.id);
      if (existing === undefined) {
        throw new Error(`Model provider "${req.id}" not found`);
      }
      // A blank key keeps the stored one: its redacted value tells the API to leave it alone.
      const storedKey = 'auth' in existing.manifest ? existing.manifest.auth?.apiKey : undefined;
      const apiKey = req.apiKey.trim() || (storedKey ?? '');
      const edited = toHarnessModelProvider({ ...req, name: req.id, apiKey });
      const body = await client.settings.modelProviders.createOrUpdate({
        manifest: listed.data.map(provider =>
          provider === existing ? edited : toUnchangedProvider(provider.manifest),
        ),
      });
      const saved = body.data.find(provider => provider.name === req.id);
      if (saved === undefined) {
        throw new Error(`Model provider "${req.id}" was not saved`);
      }
      return toUiModelProvider(saved);
    },
    replaceModelProviders: async ({ providers }) => {
      const body = await client.settings.modelProviders.createOrUpdate({ manifest: providers.map(toNewProvider) });
      return body.data.map(toUiModelProvider);
    },
    deleteModelProvider: async ({ id }) => {
      await client.settings.modelProviders.delete(id);
    },
    deleteModel: async ({ providerId, modelName }) => {
      await client.settings.modelProviders.deleteModel(providerId, modelName);
    },
  };
}
