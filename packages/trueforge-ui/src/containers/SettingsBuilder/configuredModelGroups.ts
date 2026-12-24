import { contextSublabel } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { normalizeModelSearchText } from '../../atoms/draft/modelSearch.js';
import type {
  AutoRoutingCategory,
  ModelEntry,
  ModelProviderBase,
  ModelProviderCatalogEntry,
} from '../../server/types.js';
import type { ConfiguredProviderGroup } from './ConfiguredModelProviders.js';
import type { ConfiguredModelRow } from './ConfiguredModelRows.js';

export const UNAVAILABLE_IN_TRUEFOUNDRY = 'Unavailable in TrueFoundry';

/** The models Auto routes among are named `account/model`; the same key the candidate list and PATCH use. */
export function fullModelName({ provider, model }: { provider: ModelProviderBase; model: ModelEntry }): string {
  return `${provider.name}/${model.name}`;
}

/** Models Auto can look up by full name. One the platform dropped is left out, since Auto cannot route to it. */
export function availableModelsByFullName(providers: readonly ModelProviderBase[]): Map<string, ModelEntry> {
  return new Map(
    providers.flatMap(provider =>
      provider.models
        .filter(model => model.available !== false)
        .map((model): [string, ModelEntry] => [fullModelName({ provider, model }), model]),
    ),
  );
}

function autoFields(model: ModelEntry): {
  categories: readonly AutoRoutingCategory[];
  unsupportedReason: string | undefined;
} {
  const routing = model.properties?.autoRouting;
  if (routing?.supported === true) return { categories: routing.categories, unsupportedReason: undefined };
  return {
    categories: [],
    unsupportedReason: routing?.unsupportedReason ?? 'Auto routing is not available for this model.',
  };
}

function limitsSublabel(model: ModelEntry): string | null {
  const limits = model.properties;
  return contextSublabel({
    ...(limits?.contextLength === undefined ? {} : { contextLength: limits.contextLength }),
    ...(limits?.maxOutputTokens === undefined ? {} : { maxOutputTokens: limits.maxOutputTokens }),
  });
}

/** A model of a configured provider (standalone mode). */
export function toProviderModelRow({
  provider,
  model,
  removable,
}: {
  provider: ModelProviderBase;
  model: ModelEntry;
  removable: boolean;
}): ConfiguredModelRow {
  const { categories, unsupportedReason } = autoFields(model);
  return {
    key: model.id,
    fullName: fullModelName({ provider, model }),
    label: model.name,
    sublabel: limitsSublabel(model),
    categories,
    ...(unsupportedReason === undefined ? {} : { unsupportedReason }),
    removable,
  };
}

/** A selected TrueFoundry model; one the gateway dropped stays listed so the admin can still remove it. */
function toTenantModelRow({
  provider,
  model,
  removable,
}: {
  provider: ModelProviderBase;
  model: ModelEntry;
  removable: boolean;
}): ConfiguredModelRow {
  const unavailable = model.available === false;
  const { categories, unsupportedReason } = unavailable
    ? { categories: [], unsupportedReason: undefined }
    : autoFields(model);
  return {
    key: fullModelName({ provider, model }),
    fullName: fullModelName({ provider, model }),
    label: model.name,
    sublabel: limitsSublabel(model),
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
  query,
  removable = true,
}: {
  providers: readonly ModelProviderBase[];
  query: string;
  /** False when the rows are the unrestricted gateway catalog, which is not an allow-list to prune. */
  removable?: boolean;
}): ConfiguredProviderGroup[] {
  const needle = normalizeModelSearchText(query);
  const groups: ConfiguredProviderGroup[] = [];

  for (const provider of providers) {
    const rows: ConfiguredModelRow[] = [];
    for (const model of provider.models) {
      // The full name contains the account and model names, so it covers searches for either.
      const matches =
        normalizeModelSearchText(fullModelName({ provider, model })).includes(needle) ||
        normalizeModelSearchText(model.id).includes(needle);
      if (!matches) continue;
      rows.push(toTenantModelRow({ provider, model, removable }));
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
