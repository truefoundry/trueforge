import { describe, expect, it } from 'vitest';

import {
  autoCandidateNames,
  autoSelectionProblem,
  removedAutoCandidates,
  syncedAutoModel,
} from '@/atoms/draft/autoModel.js';
import type { AutoRoutingCategory, ModelSelection } from '@/server/types.js';

function model({
  name,
  enabled,
  supported = true,
  categories = ['basic'],
}: {
  name: string;
  enabled: boolean;
  supported?: boolean;
  categories?: AutoRoutingCategory[];
}) {
  const selection: ModelSelection = {
    id: name,
    name,
    provider: { name: 'Account' },
    properties: {
      autoRouting: supported
        ? { supported: true, enabled, categories }
        : { supported: false, unsupportedReason: 'Not mapped.' },
    },
  };
  return selection;
}

const models = [
  model({ name: 'a/one', enabled: true }),
  model({ name: 'a/two', enabled: true }),
  model({ name: 'a/three', enabled: true }),
  model({ name: 'a/four', enabled: true }),
  model({ name: 'a/five', enabled: false }),
  model({ name: 'a/six', enabled: true, supported: false }),
];

describe('autoCandidateNames', () => {
  it('uses the spec candidates when it names any', () => {
    expect(autoCandidateNames({ model: { type: 'auto', candidateModels: ['a/five'] }, models })).toEqual(['a/five']);
  });

  it('falls back to the supported models in the workspace Auto list', () => {
    expect(autoCandidateNames({ model: { type: 'auto', candidateModels: [] }, models })).toEqual([
      'a/one',
      'a/two',
      'a/three',
      'a/four',
    ]);
  });
});

describe('removedAutoCandidates', () => {
  it('returns the saved names the workspace no longer lists', () => {
    expect(removedAutoCandidates({ candidateModels: ['a/one', 'gone/model'], models })).toEqual(['gone/model']);
  });

  it('reports a saved model that settings do not enable for Auto', () => {
    expect(removedAutoCandidates({ candidateModels: ['a/one', 'a/five'], models })).toEqual(['a/five']);
  });

  it('reports a saved model that no longer supports Auto', () => {
    expect(removedAutoCandidates({ candidateModels: ['a/one', 'a/six'], models })).toEqual(['a/six']);
  });

  it('reports nothing while the workspace list is empty', () => {
    expect(removedAutoCandidates({ candidateModels: ['a/one'], models: [] })).toEqual([]);
  });
});

describe('syncedAutoModel', () => {
  it('drops the removed candidates', () => {
    const candidateModels = ['a/one', 'a/two', 'a/three', 'a/four'];

    expect(
      syncedAutoModel({
        model: { type: 'auto', candidateModels: [...candidateModels, 'a/five', 'gone/model'] },
        models,
      }),
    ).toEqual({
      type: 'auto',
      candidateModels,
    });
  });

  it('does not pad a short list with models that cover no missing tier', () => {
    expect(syncedAutoModel({ model: { type: 'auto', candidateModels: ['a/one', 'gone/model'] }, models })).toEqual({
      type: 'auto',
      candidateModels: ['a/one'],
    });
  });

  it('adds the workspace model that covers a tier the remaining candidates miss', () => {
    const tiered = [
      model({ name: 'b/one', enabled: true, categories: ['basic', 'standard'] }),
      model({ name: 'b/two', enabled: true, categories: ['basic'] }),
      model({ name: 'b/three', enabled: true, categories: ['basic'] }),
      model({ name: 'b/four', enabled: true, categories: ['basic'] }),
      model({ name: 'b/five', enabled: true, categories: ['advanced', 'frontier'] }),
    ];

    expect(
      syncedAutoModel({
        model: { type: 'auto', candidateModels: ['b/one', 'b/two', 'b/three', 'b/four', 'gone/x'] },
        models: tiered,
      }),
    ).toEqual({ type: 'auto', candidateModels: ['b/one', 'b/two', 'b/three', 'b/four', 'b/five'] });
  });
});

describe('autoSelectionProblem', () => {
  const tiered = [
    model({ name: 'b/one', enabled: true, categories: ['basic', 'standard'] }),
    model({ name: 'b/two', enabled: true, categories: ['advanced'] }),
    model({ name: 'b/three', enabled: true, categories: ['frontier'] }),
    model({ name: 'b/four', enabled: true, categories: ['basic'] }),
    model({ name: 'b/five', enabled: true, categories: ['basic'] }),
  ];

  it('accepts a list that is available and covers every tier', () => {
    expect(
      autoSelectionProblem({ candidateModels: ['b/one', 'b/two', 'b/three', 'b/four'], models: tiered }),
    ).toBeNull();
  });

  it('accepts a single model that covers every tier', () => {
    const allTiers = [
      model({ name: 'c/all', enabled: true, categories: ['basic', 'standard', 'advanced', 'frontier'] }),
    ];

    expect(autoSelectionProblem({ candidateModels: ['c/all'], models: allTiers })).toBeNull();
  });

  it('asks to untick candidates the workspace no longer offers', () => {
    expect(
      autoSelectionProblem({ candidateModels: ['b/one', 'b/two', 'b/three', 'b/four', 'gone/x'], models: tiered }),
    ).toBe('untick 1 unavailable model');
  });

  it('asks for the tiers a short list misses', () => {
    expect(autoSelectionProblem({ candidateModels: ['b/one', 'b/two'], models: tiered })).toBe(
      'add a model that handles Frontier',
    );
  });

  it('names the tiers no chosen model handles', () => {
    expect(autoSelectionProblem({ candidateModels: ['b/one', 'b/two', 'b/four', 'b/five'], models: tiered })).toBe(
      'add a model that handles Frontier',
    );
  });
});
