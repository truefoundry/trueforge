import { contextSublabel, displayModelLabel } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { modelMatchesQuery, normalizeModelSearchText } from '../../atoms/draft/modelSearch.js';
import type { AutoRoutingCategory, ModelEntry, ModelProviderBase, ModelSelection } from '../../server/types.js';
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

function limitsSublabel(selection: ModelSelection | undefined): string | null {
  return contextSublabel({
    ...(selection?.properties.contextLength === undefined ? {} : { contextLength: selection.properties.contextLength }),
    ...(selection?.properties.maxOutputTokens === undefined
      ? {}
      : { maxOutputTokens: selection.properties.maxOutputTokens }),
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
    sublabel: limitsSublabel(selection),
    categories,
    ...(unsupportedReason === undefined ? {} : { unsupportedReason }),
    removable,
  };
}

/** An allowed TrueFoundry model; one the platform no longer lists is flagged rather than dropped so it can be removed. */
function toTenantModelRow({
  name,
  selection,
  modelsLoading,
}: {
  name: string;
  selection: ModelSelection | undefined;
  modelsLoading: boolean;
}): ConfiguredModelRow {
  const missing = selection === undefined && !modelsLoading;
  const { categories, unsupportedReason } = missing
    ? { categories: [], unsupportedReason: undefined }
    : autoFields({ selection, modelsLoading });
  return {
    key: name,
    fullName: name,
    label: selection?.id ?? displayModelLabel(name),
    sublabel: limitsSublabel(selection),
    categories,
    ...(unsupportedReason === undefined ? {} : { unsupportedReason }),
    ...(missing ? { unavailableReason: UNAVAILABLE_IN_TRUEFOUNDRY } : {}),
    removable: true,
  };
}

/** Provider display name of a saved name the listing no longer has: its account prefix. */
function accountOf(name: string): string {
  const slash = name.indexOf('/');
  return slash > 0 ? name.slice(0, slash) : 'Other';
}

/** The tenant's allowed models grouped by provider, in first-seen order, narrowed by the search text. */
export function toTenantProviderGroups({
  allowedModels,
  models,
  modelsLoading,
  query,
}: {
  allowedModels: readonly string[];
  models: readonly ModelSelection[];
  modelsLoading: boolean;
  query: string;
}): ConfiguredProviderGroup[] {
  const byName = new Map(models.map(model => [model.name, model]));
  const needle = normalizeModelSearchText(query);
  const groups = new Map<string, ConfiguredProviderGroup & { rows: ConfiguredModelRow[] }>();

  for (const name of allowedModels) {
    const selection = byName.get(name);
    const matches =
      needle === '' ||
      (selection === undefined
        ? normalizeModelSearchText(name).includes(needle)
        : modelMatchesQuery({ model: selection, needle }));
    if (!matches) continue;
    const providerName = selection?.provider.name.trim() || accountOf(name);
    const row = toTenantModelRow({ name, selection, modelsLoading });
    const existing = groups.get(providerName);
    if (existing === undefined) {
      groups.set(providerName, {
        key: providerName,
        name: providerName,
        logo: selection?.provider.logo,
        rows: [row],
      });
    } else {
      existing.rows.push(row);
      existing.logo ??= selection?.provider.logo;
    }
  }
  return [...groups.values()];
}
