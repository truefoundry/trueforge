import { TrueForgeApi } from '@truefoundry/trueforge-sdk';

import type { AutoRoutingCategory } from '../../server/types.js';

/** The SDK enum lists categories simplest first; the picker draws its columns in that order. */
export const AUTO_ROUTING_TIERS: readonly AutoRoutingCategory[] = Object.values(TrueForgeApi.AutoRoutingCategory);

/** The platform defines no separate display name, so the category value is the name. */
export function tierLabel(category: AutoRoutingCategory): string {
  return category.charAt(0).toUpperCase() + category.slice(1);
}

/** How many of the given models serve each tier, in tier order. */
export function tierCoverageCounts(models: readonly (readonly AutoRoutingCategory[])[]): number[] {
  return AUTO_ROUTING_TIERS.map(tier => models.filter(categories => categories.includes(tier)).length);
}

/** The tiers no model serves, in tier order. */
export function uncoveredTiers(counts: readonly number[]): AutoRoutingCategory[] {
  return AUTO_ROUTING_TIERS.filter((_, index) => counts[index] === 0);
}

export function formatTierList(tiers: readonly AutoRoutingCategory[]): string {
  return tiers.map(tierLabel).join(', ');
}

/** True when the selection is ready to save: none flagged and every tier covered, which an empty list never is. */
export function canSaveSelection({
  gaps,
  hasProblem,
}: {
  gaps: readonly AutoRoutingCategory[];
  hasProblem: boolean;
}): boolean {
  return !hasProblem && gaps.length === 0;
}

/** The validation line shown beside Save: what blocks it, or empty when the selection is ready to save. */
export function describeSelection({
  selectedCount,
  gaps,
  hasProblem,
  action,
}: {
  selectedCount: number;
  gaps: readonly AutoRoutingCategory[];
  hasProblem: boolean;
  /** What Save does, named in the hints about what blocks it. */
  action: string;
}): { text: string; warning: boolean } {
  if (selectedCount === 0) {
    return { text: `No models selected. Pick models that cover every tier to ${action}.`, warning: false };
  }
  if (gaps.length > 0) {
    const many = gaps.length > 1;
    return {
      text: `${formatTierList(gaps)} ${many ? 'have' : 'has'} no model. Add a model that covers ${many ? 'them' : 'it'}.`,
      warning: true,
    };
  }
  if (hasProblem) return { text: `Remove the flagged models to ${action}.`, warning: false };
  return { text: '', warning: false };
}
