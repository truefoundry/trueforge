import { render } from '@testing-library/react';
import { vi } from 'vitest';

import ModelSettings from '@/containers/SettingsBuilder/ModelSettings.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type {
  AgentBuilderCapabilitiesResponse,
  AutoRoutingCategory,
  ConfigurationServer,
  DecisionModelCatalogServer,
  ModelCatalogServer,
  ModelEntry,
  ModelProviderBase,
  ModelProviderCatalogEntry,
} from '@/server/types.js';

import { createMockAgentUIServer, createMockCatalog, tenantSessionSharing } from '../../server/mockServer.js';
import { allSettingsSections } from '../../server/settingsCapabilityFixture.js';

export const builtInProvider: ModelProviderBase = {
  id: 'openai',
  type: 'openai',
  name: 'OpenAI',
  models: [{ id: 'gpt-4.1', name: 'gpt-4-1' }],
};

/** A model as providers list it: tiers when Auto can route to it, a reason when it can't, nothing when unreported. */
export type TestModel = (
  { name: string; categories: AutoRoutingCategory[] } | { name: string; unsupportedReason: string } | { name: string }
) & { contextLength?: number; maxOutputTokens?: number; available?: boolean };

/** A provider or catalog row for an `account/model` test model. */
export function toModelEntry(model: TestModel): ModelEntry {
  const name = modelNameOf(model.name);
  const autoRouting =
    'categories' in model
      ? { supported: true as const, categories: model.categories }
      : 'unsupportedReason' in model
        ? { supported: false as const, unsupportedReason: model.unsupportedReason }
        : undefined;
  return {
    id: name,
    name,
    ...(model.available === false ? { available: false } : {}),
    properties: {
      ...(autoRouting === undefined ? {} : { autoRouting }),
      ...(model.contextLength === undefined ? {} : { contextLength: model.contextLength }),
      ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens }),
    },
  };
}

function accountOf(fullName: string): string {
  const slash = fullName.indexOf('/');
  return slash > 0 ? fullName.slice(0, slash) : fullName;
}

function modelNameOf(fullName: string): string {
  const slash = fullName.indexOf('/');
  return slash > 0 ? fullName.slice(slash + 1) : fullName;
}

/** Gateway catalog accounts built from `account/model` test models. */
export function catalogFromModels(models: readonly TestModel[]): ModelProviderCatalogEntry[] {
  const accounts = new Map<string, ModelEntry[]>();
  for (const model of models) {
    if (model.available === false) continue;
    const account = accountOf(model.name);
    const list = accounts.get(account) ?? [];
    list.push(toModelEntry(model));
    accounts.set(account, list);
  }
  return [...accounts.entries()].map(([name, accountModels]) => ({
    type: 'truefoundry',
    name,
    models: accountModels,
  }));
}

/** Stored TrueFoundry selection rows for the given `account/model` names. */
export function providersFromSelection({
  selected,
  catalog,
}: {
  selected: readonly string[];
  catalog: readonly TestModel[];
}): ModelProviderBase[] {
  const byAccount = new Map<string, ModelEntry[]>();
  for (const fullName of selected) {
    const account = accountOf(fullName);
    const listed = catalog.find(model => model.name === fullName);
    const list = byAccount.get(account) ?? [];
    list.push(toModelEntry(listed ?? { name: fullName }));
    byAccount.set(account, list);
  }
  return [...byAccount.entries()].map(([name, models]) => ({
    id: name,
    type: 'truefoundry',
    name,
    models,
  }));
}

export const autoOn = {
  webSearch: { enabled: true },
  memory: { enabled: true },
  autoModelRouting: { enabled: true, candidateModels: [] },
};

export function renderAutoSettings({
  autoModelRouting,
  manageProviders = true,
  autoSettingsEnabled = true,
  configuration,
  providers = [builtInProvider],
  catalog,
  decisionModelCatalog,
  deleteModelProvider,
  replaceModelProviders,
  deleteModel,
  listModelProviders: listModelProvidersOverride,
}: {
  autoModelRouting: AgentBuilderCapabilitiesResponse['data']['autoModelRouting'];
  manageProviders?: boolean;
  /** False when the caller may not open the Auto settings section (for example, not a tenant admin). */
  autoSettingsEnabled?: boolean;
  configuration: ConfigurationServer;
  /** Configured providers the standalone list renders. */
  providers?: ModelProviderBase[];
  /** Catalog entries; TrueFoundry tests pass gateway accounts so ModelSettings opens the tenant screen. */
  catalog?: ModelProviderCatalogEntry[];
  /** When set, the host exposes a decision-model port so its controls render. */
  decisionModelCatalog?: DecisionModelCatalogServer;
  deleteModelProvider?: ModelCatalogServer['deleteModelProvider'];
  replaceModelProviders?: ModelCatalogServer['replaceModelProviders'];
  deleteModel?: ModelCatalogServer['deleteModel'];
  listModelProviders?: () => Promise<ModelProviderBase[]>;
}) {
  const getModelProviderCatalog = vi.fn(async () => catalog ?? []);
  const listModelProviders = vi.fn(listModelProvidersOverride ?? (async () => providers));
  // The Models page reads tiers from its provider rows, so tests assert this is never called.
  const getModels = vi.fn(async () => []);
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
        getModelProviderCatalog,
        listModelProviders,
        createModelProvider: vi.fn(),
        updateModelProvider: vi.fn(),
        ...(deleteModelProvider === undefined ? {} : { deleteModelProvider }),
        ...(replaceModelProviders === undefined ? {} : { replaceModelProviders }),
        ...(deleteModel === undefined ? {} : { deleteModel }),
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
  return { getCapabilities, getModelProviderCatalog, getModels, listModelProviders };
}
