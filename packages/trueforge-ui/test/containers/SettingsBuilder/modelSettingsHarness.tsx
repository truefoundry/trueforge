import { render } from '@testing-library/react';
import { vi } from 'vitest';

import ModelSettings from '@/containers/SettingsBuilder/ModelSettings.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type {
  AgentBuilderCapabilitiesResponse,
  AutoRoutingCategory,
  ConfigurationServer,
  DecisionModelCatalogServer,
  GetModelsOptions,
  ModelProviderBase,
  ModelSelection,
} from '@/server/types.js';

import { createMockAgentUIServer, createMockCatalog, tenantSessionSharing } from '../../server/mockServer.js';
import { allSettingsSections } from '../../server/settingsCapabilityFixture.js';

export const builtInProvider: ModelProviderBase = {
  id: 'openai',
  type: 'openai',
  name: 'OpenAI',
  models: [{ id: 'gpt-4.1', name: 'gpt-4-1' }],
};

/** A model as `getModels` lists it: tiers when Auto can route to it, a reason when it can't, nothing when unreported. */
export type TestModel = (
  { name: string; categories: AutoRoutingCategory[] } | { name: string; unsupportedReason: string } | { name: string }
) & { contextLength?: number; maxOutputTokens?: number };

export function toModelSelection(model: TestModel): ModelSelection {
  const [account = 'acct', id = model.name] = model.name.split('/');
  const autoRouting =
    'categories' in model
      ? { supported: true as const, enabled: false, categories: model.categories }
      : 'unsupportedReason' in model
        ? { supported: false as const, unsupportedReason: model.unsupportedReason }
        : undefined;
  return {
    id,
    name: model.name,
    provider: { name: account },
    properties: {
      ...(autoRouting === undefined ? {} : { autoRouting }),
      ...(model.contextLength === undefined ? {} : { contextLength: model.contextLength }),
      ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens }),
    },
  };
}

export const autoOn = {
  webSearch: { enabled: true },
  memory: { enabled: true },
  allowedModels: [],
  autoModelRouting: { enabled: true, candidateModels: [] },
};

export function renderAutoSettings({
  autoModelRouting,
  manageProviders = false,
  autoSettingsEnabled = true,
  configuration,
  models = [],
  providers = [builtInProvider],
  decisionModelCatalog,
}: {
  autoModelRouting: AgentBuilderCapabilitiesResponse['data']['autoModelRouting'];
  manageProviders?: boolean;
  /** False when the caller may not open the Auto settings section (for example, not a tenant admin). */
  autoSettingsEnabled?: boolean;
  configuration: ConfigurationServer;
  models?: TestModel[];
  /** Configured providers the standalone list renders; ignored when `manageProviders` is false. */
  providers?: ModelProviderBase[];
  /** When set, the host exposes a decision-model port so its controls render. */
  decisionModelCatalog?: DecisionModelCatalogServer;
}) {
  const listModelProviders = vi.fn(async () => providers);
  const getModels = vi.fn(async (_options?: GetModelsOptions) => models.map(toModelSelection));
  const getCapabilities = vi.fn(async () => ({
    data: {
      sandbox: { enabled: true },
      skill: { enabled: true },
      sessionSharing: tenantSessionSharing,
      settings: {
        ...allSettingsSections(true),
        modelProviders: { enabled: true, manageProviders },
        autoModelRouting: { enabled: autoSettingsEnabled, manageProviders: autoSettingsEnabled },
      },
      autoModelRouting,
    },
  }));
  const server = createMockAgentUIServer({
    catalog: createMockCatalog({
      modelCatalog: {
        getModelProviderCatalog: async () => [],
        listModelProviders,
        createModelProvider: vi.fn(),
        updateModelProvider: vi.fn(),
      },
      ...(decisionModelCatalog === undefined ? {} : { decisionModelCatalog }),
    }),
    configuration,
    getCapabilities,
    getModels,
  });
  render(
    <ServerProvider server={server}>
      <ModelSettings />
    </ServerProvider>,
  );
  return { getCapabilities, getModels, listModelProviders };
}
