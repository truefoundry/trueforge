import {
  AUTO_ROUTING_TIERS,
  tierCoverageCounts,
  tierLabel,
  uncoveredTiers,
} from '../../containers/SettingsBuilder/autoRoutingTiers.js';
import type {
  AgentBuilderCapabilitiesResponse,
  AutoModel,
  AutoRoutingCategory,
  Model,
  ModelSelection,
} from '../../server/types.js';

/** Key of the Auto row in model lists and selections. It is not a model name: the spec says `type: 'auto'`. */
export const AUTO_MODEL = 'auto';

export const AUTO_MODEL_LABEL = 'Auto';

export const AUTO_MODEL_UNAVAILABLE_HINT = 'Auto mode is not available for now';

export const AUTO_MODEL_TOOLTIP_TITLE = 'Auto';

export const AUTO_MODEL_TOOLTIP_LINES = [
  'Selects the most capable model for each task.',
  'Auto is an intelligent model router that balances intelligence and cost.',
] as const;

/** Selects Auto; the empty list leaves the choice to the tenant's Auto models. */
export const AUTO_MODEL_PATCH: AutoModel = { type: 'auto', candidateModels: [] };

/** The server's limits on the models Auto may route among, for agents and the tenant's Auto settings alike. */
export const MIN_AUTO_CANDIDATE_MODELS = 4;
export const MAX_AUTO_CANDIDATE_MODELS = 10;

/** True when Auto can route to the model and an admin enabled it in settings; only these can be candidates. */
export function isAutoCandidate(model: ModelSelection): boolean {
  const routing = model.properties.autoRouting;
  return routing?.supported === true && routing.enabled;
}

/**
 * Which task tiers a model serves, in words: "All tiers", "Execute – Frontier", "Frontier only". Tiers run from
 * simplest to hardest, so a stretch reads as a range; a gap in the list is spelled out instead.
 */
export function tierRangeLabel(categories: readonly AutoRoutingCategory[]): string {
  const served = AUTO_ROUTING_TIERS.filter(tier => categories.includes(tier));
  const [first] = served;
  const last = served.at(-1);
  if (first === undefined || last === undefined) return '';
  if (served.length === AUTO_ROUTING_TIERS.length) return 'All tiers';
  if (first === last) return `${tierLabel(first)} only`;
  const isStretch = AUTO_ROUTING_TIERS.indexOf(last) - AUTO_ROUTING_TIERS.indexOf(first) + 1 === served.length;
  return isStretch ? `${tierLabel(first)} – ${tierLabel(last)}` : served.map(tierLabel).join(', ');
}

/** The tiers a model serves; none when Auto cannot route to it. */
export function autoRoutingCategories(model: ModelSelection): AutoRoutingCategory[] {
  const routing = model.properties.autoRouting;
  return routing?.supported === true ? routing.categories : [];
}

/** The models an Auto spec routes among: its own list, or the workspace's Auto models when it names none. */
export function autoCandidateNames({
  model,
  models,
}: {
  model: AutoModel;
  models: readonly ModelSelection[];
}): string[] {
  if (model.candidateModels.length > 0) return model.candidateModels;
  return models.filter(isAutoCandidate).map(item => item.name);
}

/**
 * Saved candidates the workspace no longer offers to Auto, e.g. after an admin disabled a model in settings,
 * removed a provider or a model stopped supporting Auto routing. An empty workspace list means the catalog has not loaded (or failed), so
 * nothing is reported as removed.
 */
export function removedAutoCandidates({
  candidateModels,
  models,
}: {
  candidateModels: readonly string[];
  models: readonly ModelSelection[];
}): string[] {
  if (models.length === 0) return [];
  const listed = new Set(models.filter(isAutoCandidate).map(item => item.name));
  return candidateModels.filter(name => !listed.has(name));
}

/**
 * Drops the candidates the workspace no longer offers, then adds workspace Auto models until the list is valid again:
 * first for uncovered tiers, then up to the minimum count. A list that is already valid only loses the removed names.
 */
export function syncedAutoModel({ model, models }: { model: AutoModel; models: readonly ModelSelection[] }): AutoModel {
  const removed = new Set(removedAutoCandidates({ candidateModels: model.candidateModels, models }));
  const chosen = model.candidateModels.filter(name => !removed.has(name));
  const pool = models.filter(item => isAutoCandidate(item) && !chosen.includes(item.name));
  const uncoveredBy = (names: readonly string[]) =>
    uncoveredTiers(tierCoverageCounts(models.filter(item => names.includes(item.name)).map(autoRoutingCategories)));

  while (chosen.length < MAX_AUTO_CANDIDATE_MODELS) {
    const uncovered = uncoveredBy(chosen);
    const forTier = pool.find(item => autoRoutingCategories(item).some(tier => uncovered.includes(tier)));
    const next = forTier ?? (chosen.length < MIN_AUTO_CANDIDATE_MODELS ? pool[0] : undefined);
    if (next === undefined) break;
    chosen.push(next.name);
    pool.splice(pool.indexOf(next), 1);
  }
  return { type: 'auto', candidateModels: chosen };
}

/**
 * What stops a candidate list from being saved, or null when the server would accept it: every name is offered to
 * Auto, there are enough of them, and together they serve every routing tier.
 */
export function autoSelectionProblem({
  candidateModels,
  models,
}: {
  candidateModels: readonly string[];
  models: readonly ModelSelection[];
}): string | null {
  const removed = removedAutoCandidates({ candidateModels, models }).length;
  // The server rejects candidates that settings no longer enable, so they must go first.
  if (removed > 0) return `untick ${String(removed)} unavailable ${removed === 1 ? 'model' : 'models'}`;
  if (candidateModels.length < MIN_AUTO_CANDIDATE_MODELS) return `pick at least ${String(MIN_AUTO_CANDIDATE_MODELS)}`;
  const chosen = models.filter(model => isAutoCandidate(model) && candidateModels.includes(model.name));
  const uncovered = uncoveredTiers(tierCoverageCounts(chosen.map(autoRoutingCategories)));
  if (uncovered.length > 0) {
    return `add a model that handles ${new Intl.ListFormat('en').format(uncovered.map(tierLabel))}`;
  }
  return null;
}

/** The key a model has in model lists: its name, or `AUTO_MODEL` for Auto. */
export function modelSelectionKey(model: Model): string {
  return model.type === 'auto' ? AUTO_MODEL : model.name;
}

/** Auto stays selected while capabilities load, and is dropped once they say it can't be picked. */
export function keepsAutoModel(capabilities: AgentBuilderCapabilitiesResponse['data'] | null): boolean {
  return capabilities == null || capabilities.auto.status === 'enabled';
}
