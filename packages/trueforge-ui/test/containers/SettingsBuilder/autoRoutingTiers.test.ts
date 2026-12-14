import { describe, expect, it } from 'vitest';

import {
  AUTO_ROUTING_TIERS,
  tierCoverageCounts,
  tierLabel,
  uncoveredTiers,
} from '@/containers/SettingsBuilder/autoRoutingTiers.js';

describe('autoRoutingTiers', () => {
  it('orders the tiers from simplest to most complex under the names the settings page shows', () => {
    expect(AUTO_ROUTING_TIERS.map(tierLabel)).toEqual(['Basic', 'Standard', 'Advanced', 'Frontier']);
  });

  describe('coverage counts', () => {
    it('counts the models serving each tier and names the tiers nobody serves', () => {
      const counts = tierCoverageCounts([['basic', 'standard'], ['standard', 'advanced'], ['standard']]);
      expect(counts).toEqual([1, 3, 1, 0]);
      expect(uncoveredTiers(counts)).toEqual(['frontier']);
    });

    it('reports every tier as uncovered when nothing is selected', () => {
      expect(tierCoverageCounts([])).toEqual([0, 0, 0, 0]);
      expect(uncoveredTiers([0, 0, 0, 0])).toEqual(['basic', 'standard', 'advanced', 'frontier']);
    });
  });
});
