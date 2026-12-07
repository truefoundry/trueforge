// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import ModelSettings from '@/containers/SettingsBuilder/ModelSettings.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type {
  DecisionModelBase,
  DecisionModelCatalogServer,
  ModelProviderBase,
  SaveDecisionModelRequest,
  TenantConfiguration,
} from '@/server/types.js';
import { createMockAgentUIServer, createMockCatalog, tenantSessionSharing } from '../../server/mockServer.js';
import { allSettingsSections } from '../../server/settingsCapabilityFixture.js';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});

const preset = { modelId: 'jev-1', baseUrl: 'https://jev.example/v1' };
const stored: DecisionModelBase = { modelId: 'jev-1', baseUrl: 'https://jev.example/v1' };

const builtInProvider: ModelProviderBase = {
  id: 'openai',
  type: 'openai',
  name: 'OpenAI',
  models: [{ id: 'gpt-4.1', name: 'gpt-4-1' }],
};

const autoOff: TenantConfiguration = {
  webSearch: { enabled: true },
  memory: { enabled: true },
  autoModelRouting: { enabled: false, candidateModels: [] },
};
const autoOn: TenantConfiguration = { ...autoOff, autoModelRouting: { enabled: true, candidateModels: [] } };

function renderSettings({
  decisionModel,
  configuration = autoOff,
  decisionModelsEnabled = true,
  saved = stored,
  save,
}: {
  decisionModel: DecisionModelBase | null;
  configuration?: TenantConfiguration;
  decisionModelsEnabled?: boolean;
  saved?: DecisionModelBase;
  save?: DecisionModelCatalogServer['createOrUpdateDecisionModel'];
}) {
  const createOrUpdateDecisionModel = vi.fn(save ?? (async (_req: SaveDecisionModelRequest) => saved));
  const decisionModelCatalog: DecisionModelCatalogServer = {
    getDecisionModelCatalog: async () => [preset],
    getDecisionModel: vi.fn(async () => decisionModel),
    createOrUpdateDecisionModel,
  };
  const getCapabilities = vi.fn(async () => ({
    data: {
      sandbox: { enabled: true },
      skill: { enabled: true },
      sessionSharing: tenantSessionSharing,
      settings: {
        ...allSettingsSections(true),
        decisionModels: { enabled: decisionModelsEnabled, manageProviders: decisionModelsEnabled },
      },
      autoModelRouting: { status: 'disabled' as const, reason: 'Auto mode needs a decision model.' },
    },
  }));
  const server = createMockAgentUIServer({
    catalog: createMockCatalog({
      modelCatalog: {
        getModelProviderCatalog: async () => [],
        listModelProviders: async () => [builtInProvider],
        createModelProvider: vi.fn(),
        updateModelProvider: vi.fn(),
      },
      decisionModelCatalog,
    }),
    configuration: { getConfiguration: async () => configuration, updateConfiguration: vi.fn() },
    getCapabilities,
    getModels: async () => [],
  });
  render(
    <ServerProvider server={server}>
      <ModelSettings />
    </ServerProvider>,
  );
  return { createOrUpdateDecisionModel, getCapabilities };
}

/** The provider form also has an API key field, so the decision model form is scoped by its dialog. */
const decisionModelForm = (title: string) => within(screen.getByRole('dialog', { name: title }));

describe('ModelSettings decision model', () => {
  it('shows the model providers, then the decision model, then Auto model routing', async () => {
    renderSettings({ decisionModel: null });

    const provider = await screen.findByRole('button', { name: 'Edit OpenAI' });
    const decisionHeading = await screen.findByRole('heading', { name: 'Decision model' });
    const autoSwitch = await screen.findByRole('switch', { name: 'Auto model routing' });

    expect(provider.compareDocumentPosition(decisionHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(decisionHeading.compareDocumentPosition(autoSwitch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Auto routing' })).toBeNull();
  });

  it('offers the presets and holds the Auto switch until a decision model is set up', async () => {
    renderSettings({ decisionModel: null });

    expect(await screen.findByRole('button', { name: 'Configure jev-1' })).toBeInTheDocument();
    const toggle = await screen.findByRole('switch', { name: 'Auto model routing' });
    expect(toggle).toBeDisabled();
    expect(screen.getByText('Set up a decision model above to turn on Auto.')).toBeInTheDocument();
  });

  it('saves a preset with the typed key, then shows it connected and frees the switch', async () => {
    const { createOrUpdateDecisionModel, getCapabilities } = renderSettings({ decisionModel: null });
    await waitFor(() => expect(getCapabilities).toHaveBeenCalled());
    const callsBeforeSave = getCapabilities.mock.calls.length;

    fireEvent.click(await screen.findByRole('button', { name: 'Configure jev-1' }));
    const form = decisionModelForm('Configure decision model');
    expect(form.getByLabelText('Model')).toHaveValue('jev-1');
    expect(form.getByLabelText('Base URL')).toHaveValue('https://jev.example/v1');
    expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(form.getByLabelText('API key'), { target: { value: ' sk-new ' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(createOrUpdateDecisionModel).toHaveBeenCalledWith({
        modelId: 'jev-1',
        baseUrl: 'https://jev.example/v1',
        apiKey: 'sk-new',
      }),
    );
    expect(await screen.findByRole('button', { name: 'Edit jev-1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'jev-1', level: 5 })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Configure jev-1' })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Auto model routing' })).toBeEnabled();
    expect(getCapabilities.mock.calls.length).toBeGreaterThan(callsBeforeSave);
  });

  it('keeps the stored key when editing without typing one', async () => {
    const { createOrUpdateDecisionModel } = renderSettings({ decisionModel: stored });

    fireEvent.click(await screen.findByRole('button', { name: 'Edit jev-1' }));
    const form = decisionModelForm('Edit decision model');
    expect(form.getByLabelText('Base URL')).toHaveValue('https://jev.example/v1');
    fireEvent.change(form.getByLabelText('Base URL'), { target: { value: 'https://jev.example/v2' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(createOrUpdateDecisionModel).toHaveBeenCalledWith({
        modelId: 'jev-1',
        baseUrl: 'https://jev.example/v2',
      }),
    );
  });

  it('keeps the form open and shows why a save failed', async () => {
    renderSettings({ decisionModel: null, save: () => Promise.reject(new Error('API key is required')) });

    fireEvent.click(await screen.findByRole('button', { name: 'Configure jev-1' }));
    const form = decisionModelForm('Configure decision model');
    fireEvent.change(form.getByLabelText('API key'), { target: { value: 'bad' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));

    expect(await form.findByText('API key is required')).toBeInTheDocument();
  });

  it('leaves the switch free to turn off an Auto that is already on', async () => {
    renderSettings({ decisionModel: null, configuration: autoOn });

    expect(await screen.findByRole('switch', { name: 'Auto model routing' })).toBeEnabled();
  });

  it('shows no decision model and does not hold the switch when the caller cannot manage it', async () => {
    const { createOrUpdateDecisionModel } = renderSettings({ decisionModel: null, decisionModelsEnabled: false });

    expect(await screen.findByRole('switch', { name: 'Auto model routing' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Configure jev-1' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Decision model' })).toBeNull();
    expect(createOrUpdateDecisionModel).not.toHaveBeenCalled();
  });
});
