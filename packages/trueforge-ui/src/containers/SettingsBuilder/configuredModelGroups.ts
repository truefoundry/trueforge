import { contextSublabel } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { modelMatchesQuery, normalizeModelSearchText } from '../../atoms/draft/modelSearch.js';
import type {
  AutoRoutingCategory,
  ModelEntry,
  ModelProviderBase,
  ModelProviderCatalogEntry,
  ModelSelection,
} from '../../server/types.js';
import type { ConfiguredProviderGroup } from './ConfiguredModelProviders.js';
import type { ConfiguredModelRow } from './ConfiguredModelRows.js';

export const UNAVAILABLE_IN_TRUEFOUNDRY = 'Unavailable in TrueFoundry';

/** The models Auto routes among are named `account/model`; the same key the candidate list and PATCH use. */
export function fullModelName({ provider, model }: { provider: ModelProviderBase; model: ModelEntry }): string {
  return `${provider.name}/${model.name}`;
}

function autoFields({ selection, modelsLoading }: { selection: ModelSelection | undefined; modelsLoading: boolean }): {
  categories: readonly AutoRoutingCategory[];
  unsupportedReason: string | undefined;
} {
  const routing = selection?.properties.autoRouting;
  const supported = routing?.supported === true;
  return {
    categories: supported ? routing.categories : [],
    // While the listing loads tiers are unknown, so nothing is flagged as unsupported yet.
    unsupportedReason: modelsLoading
      ? undefined
      : routing?.supported === false
        ? routing.unsupportedReason
        : supported
          ? undefined
          : 'Auto routing is not available for this model.',
  };
}

/** Prefers the resolved listing; when it is not loaded (Auto off), falls back to the limits saved on the provider. */
function limitsSublabel({
  selection,
  model,
}: {
  selection: ModelSelection | undefined;
  model: ModelEntry;
}): string | null {
  const limits = selection?.properties ?? model.properties;
  return contextSublabel({
    ...(limits?.contextLength === undefined ? {} : { contextLength: limits.contextLength }),
    ...(limits?.maxOutputTokens === undefined ? {} : { maxOutputTokens: limits.maxOutputTokens }),
  });
}

/** A model of a configured provider (standalone mode), resolved against the model listing for tiers and limits. */
export function toProviderModelRow({
  provider,
  model,
  selection,
  modelsLoading,
  removable,
}: {
  provider: ModelProviderBase;
  model: ModelEntry;
  selection: ModelSelection | undefined;
  modelsLoading: boolean;
  removable: boolean;
}): ConfiguredModelRow {
  const { categories, unsupportedReason } = autoFields({ selection, modelsLoading });
  return {
    key: model.id,
    fullName: fullModelName({ provider, model }),
    label: model.name,
    sublabel: limitsSublabel({ selection, model }),
    categories,
    ...(unsupportedReason === undefined ? {} : { unsupportedReason }),
    removable,
  };
}

/** A selected TrueFoundry model; one the gateway dropped stays listed so the admin can still remove it. */
function toTenantModelRow({
  provider,
  model,
  selection,
  modelsLoading,
  removable,
}: {
  provider: ModelProviderBase;
  model: ModelEntry;
  selection: ModelSelection | undefined;
  modelsLoading: boolean;
  removable: boolean;
}): ConfiguredModelRow {
  const unavailable = model.available === false;
  const { categories, unsupportedReason } = unavailable
    ? { categories: [], unsupportedReason: undefined }
    : autoFields({ selection, modelsLoading });
  return {
    key: fullModelName({ provider, model }),
    fullName: fullModelName({ provider, model }),
    label: model.name,
    sublabel: limitsSublabel({ selection, model }),
    categories,
    ...(unsupportedReason === undefined ? {} : { unsupportedReason }),
    ...(unavailable ? { unavailableReason: UNAVAILABLE_IN_TRUEFOUNDRY } : {}),
    removable,
  };
}

/** Gateway accounts listed as provider rows when nothing is stored and every model is reachable. */
export function providersFromGatewayAccounts(accounts: readonly ModelProviderCatalogEntry[]): ModelProviderBase[] {
  return accounts.map(account => ({
    id: account.name,
    type: account.type,
    name: account.name,
    models: account.models,
  }));
}

/** The tenant's selected TrueFoundry models grouped by gateway account, narrowed by the search text. */
export function toTenantProviderGroups({
  providers,
  models,
  modelsLoading,
  query,
  removable = true,
}: {
  providers: readonly ModelProviderBase[];
  models: readonly ModelSelection[];
  modelsLoading: boolean;
  query: string;
  /** False when the rows are the unrestricted gateway catalog, which is not an allow-list to prune. */
  removable?: boolean;
}): ConfiguredProviderGroup[] {
  const byName = new Map(models.map(model => [model.name, model]));
  const needle = normalizeModelSearchText(query);
  const groups: ConfiguredProviderGroup[] = [];

  for (const provider of providers) {
    const rows: ConfiguredModelRow[] = [];
    for (const model of provider.models) {
      const fullName = fullModelName({ provider, model });
      const selection = byName.get(fullName);
      const matches =
        needle === '' ||
        normalizeModelSearchText(provider.name).includes(needle) ||
        (selection === undefined
          ? normalizeModelSearchText(fullName).includes(needle) || normalizeModelSearchText(model.name).includes(needle)
          : modelMatchesQuery({ model: selection, needle }));
      if (!matches) continue;
      rows.push(toTenantModelRow({ provider, model, selection, modelsLoading, removable }));
    }
    if (rows.length === 0) continue;
    groups.push({
      key: provider.id,
      name: provider.name,
      rows,
    });
  }
  return groups;
}
