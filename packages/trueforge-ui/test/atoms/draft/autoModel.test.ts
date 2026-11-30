import { describe, expect, it } from 'vitest';

import {
  autoCandidateNames,
  autoSelectionProblem,
  removedAutoCandidates,
  syncedAutoModel,
  tierRangeLabel,
} from '@/atoms/draft/autoModel.js';
import type { AutoRoutingCategory, ModelSelection } from '@/server/types.js';

function model({
  name,
  enabled,
  supported = true,
  categories = ['answer'],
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

  it('tops a too-short list up from the workspace models', () => {
    expect(
      syncedAutoModel({ model: { type: 'auto', candidateModels: ['a/one', 'a/two', 'gone/model'] }, models }),
    ).toEqual({ type: 'auto', candidateModels: ['a/one', 'a/two', 'a/three', 'a/four'] });
  });

  it('adds the workspace model that covers a tier the remaining candidates miss', () => {
    const tiered = [
      model({ name: 'b/one', enabled: true, categories: ['answer', 'execute'] }),
      model({ name: 'b/two', enabled: true, categories: ['answer'] }),
      model({ name: 'b/three', enabled: true, categories: ['answer'] }),
      model({ name: 'b/four', enabled: true, categories: ['answer'] }),
      model({ name: 'b/five', enabled: true, categories: ['analyze', 'frontier'] }),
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
    model({ name: 'b/one', enabled: true, categories: ['answer', 'execute'] }),
    model({ name: 'b/two', enabled: true, categories: ['analyze'] }),
    model({ name: 'b/three', enabled: true, categories: ['frontier'] }),
    model({ name: 'b/four', enabled: true, categories: ['answer'] }),
    model({ name: 'b/five', enabled: true, categories: ['answer'] }),
  ];

  it('accepts a list that is available, long enough and covers every tier', () => {
    expect(
      autoSelectionProblem({ candidateModels: ['b/one', 'b/two', 'b/three', 'b/four'], models: tiered }),
    ).toBeNull();
  });

  it('asks to untick candidates the workspace no longer offers', () => {
    expect(
      autoSelectionProblem({ candidateModels: ['b/one', 'b/two', 'b/three', 'b/four', 'gone/x'], models: tiered }),
    ).toBe('untick 1 unavailable model');
  });

  it('asks for more models when below the minimum', () => {
    expect(autoSelectionProblem({ candidateModels: ['b/one', 'b/two', 'b/three'], models: tiered })).toBe(
      'pick at least 4',
    );
  });

  it('names the tiers no chosen model handles', () => {
    expect(autoSelectionProblem({ candidateModels: ['b/one', 'b/two', 'b/four', 'b/five'], models: tiered })).toBe(
      'add a model that handles Frontier',
    );
  });
});

describe('tierRangeLabel', () => {
  it.each([
    [['answer', 'execute', 'analyze', 'frontier'], 'All tiers'],
    [['execute', 'analyze', 'frontier'], 'Execute – Frontier'],
    [['answer', 'execute'], 'Answer – Execute'],
    [['frontier'], 'Frontier only'],
    [['answer', 'analyze'], 'Answer, Analyze'],
    [[], ''],
  ] as const)('describes %j as "%s"', (categories, label) => {
    expect(tierRangeLabel(categories)).toBe(label);
  });
});
