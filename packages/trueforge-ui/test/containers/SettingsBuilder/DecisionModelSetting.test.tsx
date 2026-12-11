// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import ModelSettings from '@/containers/SettingsBuilder/ModelSettings.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type {
  CreateDecisionModelRequest,
  DecisionModelBase,
  DecisionModelCatalogEntry,
  DecisionModelCatalogServer,
  ModelProviderBase,
  TenantConfiguration,
  UpdateDecisionModelRequest,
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

const preset: DecisionModelCatalogEntry = { type: 'openai', name: 'openai', models: [{ modelId: 'jev-1' }] };
const customPreset: DecisionModelCatalogEntry = { type: 'custom', name: 'custom', models: [] };
const stored: DecisionModelBase = {
  name: 'jev-1',
  type: 'openai',
  modelId: 'jev-1',
  baseUrl: 'https://api.openai.com/v1',
  isDefault: true,
};
const storedCustom: DecisionModelBase = {
  name: 'jev-custom',
  type: 'custom',
  modelId: 'jev-1',
  baseUrl: 'https://jev.example/v1',
  isDefault: true,
};
const secondary: DecisionModelBase = { name: 'backup', type: 'openai', modelId: 'jev-2', isDefault: false };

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
  models = [],
  configuration = autoOff,
  decisionModelsEnabled = true,
  failCreate,
}: {
  models?: DecisionModelBase[];
  configuration?: TenantConfiguration;
  decisionModelsEnabled?: boolean;
  failCreate?: Error;
}) {
  // The fake keeps the list so a refetch after a change shows it.
  let rows = [...models];
  const createDecisionModel = vi.fn(async (req: CreateDecisionModelRequest) => {
    if (failCreate) throw failCreate;
    const { apiKey: _apiKey, ...rest } = req;
    const created: DecisionModelBase = { ...rest, isDefault: rows.length === 0 };
    rows = [...rows, created];
    return created;
  });
  const updateDecisionModel = vi.fn(async (req: UpdateDecisionModelRequest) => {
    const { apiKey: _apiKey, ...rest } = req;
    const current = rows.find(row => row.name === req.name);
    const updated: DecisionModelBase = { ...rest, isDefault: current?.isDefault ?? false };
    rows = rows.map(row => (row.name === req.name ? updated : row));
    return updated;
  });
  const setDefaultDecisionModel = vi.fn(async ({ name }: { name: string }) => {
    rows = rows.map(row => ({ ...row, isDefault: row.name === name }));
    const next = rows.find(row => row.name === name);
    if (next === undefined) throw new Error('not found');
    return next;
  });
  const deleteDecisionModel = vi.fn(async ({ name }: { name: string }) => {
    rows = rows.filter(row => row.name !== name);
  });
  const decisionModelCatalog: DecisionModelCatalogServer = {
    getDecisionModelCatalog: async () => [preset, customPreset],
    listDecisionModels: vi.fn(async () => rows),
    createDecisionModel,
    updateDecisionModel,
    setDefaultDecisionModel,
    deleteDecisionModel,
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
  return {
    createDecisionModel,
    updateDecisionModel,
    setDefaultDecisionModel,
    deleteDecisionModel,
    getCapabilities,
  };
}

/** The provider form also has an API key field, so the decision model form is scoped by its dialog. */
const decisionModelForm = (title: string) => within(screen.getByRole('dialog', { name: title }));

describe('ModelSettings decision models', () => {
  it('shows the model providers, then the decision models, then Auto model routing', async () => {
    renderSettings({});

    const provider = await screen.findByRole('button', { name: 'Edit OpenAI' });
    const decisionHeading = await screen.findByRole('heading', { name: 'Decision models' });
    const autoSwitch = await screen.findByRole('switch', { name: 'Allow auto model routing' });

    expect(provider.compareDocumentPosition(decisionHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(decisionHeading.compareDocumentPosition(autoSwitch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Auto routing' })).toBeNull();
  });

  it('offers the presets and holds the Auto switch until a default decision model exists', async () => {
    renderSettings({});

    expect(await screen.findByRole('button', { name: 'Configure openai' })).toBeInTheDocument();
    const toggle = await screen.findByRole('switch', { name: 'Allow auto model routing' });
    expect(toggle).toBeDisabled();
    expect(screen.getByText('Set up a decision model above to turn on Auto.')).toBeInTheDocument();
  });

  it('creates a preset with a suggested name and the typed key, then frees the switch', async () => {
    const { createDecisionModel, getCapabilities } = renderSettings({});
    await waitFor(() => expect(getCapabilities).toHaveBeenCalled());
    const callsBeforeSave = getCapabilities.mock.calls.length;

    fireEvent.click(await screen.findByRole('button', { name: 'Configure openai' }));
    const form = decisionModelForm('Configure decision model');
    expect(form.getByLabelText('Name')).toHaveValue('jev-1');
    expect(form.getByLabelText('Model')).toHaveValue('jev-1');
    expect(form.queryByLabelText('Base URL')).toBeNull();
    fireEvent.click(form.getByText('Advanced · custom endpoint'));
    expect(form.getByLabelText('Base URL')).toHaveValue('');
    expect(form.getByLabelText('Base URL')).not.toBeRequired();
    expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(form.getByLabelText('API key'), { target: { value: ' sk-new ' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(createDecisionModel).toHaveBeenCalledWith({
        name: 'jev-1',
        type: 'openai',
        modelId: 'jev-1',
        apiKey: 'sk-new',
      }),
    );
    expect(await screen.findByRole('button', { name: 'Edit jev-1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'jev-1', level: 5 })).toBeInTheDocument();
    expect(screen.getByText('Default')).toBeInTheDocument();
    // Presets stay available so another decision model can be added.
    expect(screen.getByRole('button', { name: 'Configure openai' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Allow auto model routing' })).toBeEnabled();
    expect(getCapabilities.mock.calls.length).toBeGreaterThan(callsBeforeSave);
  });

  it('suggests a name that does not collide with a configured one', async () => {
    renderSettings({ models: [stored] });

    fireEvent.click(await screen.findByRole('button', { name: 'Configure openai' }));

    expect(decisionModelForm('Configure decision model').getByLabelText('Name')).toHaveValue('jev-1-2');
  });

  it('blocks a name the server would reject', async () => {
    renderSettings({});

    fireEvent.click(await screen.findByRole('button', { name: 'Configure openai' }));
    const form = decisionModelForm('Configure decision model');
    fireEvent.change(form.getByLabelText('API key'), { target: { value: 'sk-new' } });
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'tfy-ai/model.v1' } });

    const save = form.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    expect(form.getByText(/Use 2–64 lowercase letters, numbers or hyphens/)).toBeInTheDocument();
    fireEvent.mouseEnter(tooltipTrigger(save));
    expect(await screen.findByText(/The name is not valid/)).toBeInTheDocument();
  });

  it('says why Save is disabled when the API key is missing', async () => {
    renderSettings({});

    fireEvent.click(await screen.findByRole('button', { name: 'Configure openai' }));
    const save = decisionModelForm('Configure decision model').getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    fireEvent.mouseEnter(tooltipTrigger(save));

    expect(await screen.findByText('Enter the API key.')).toBeInTheDocument();
  });

  it('lists several models, marking the default and offering Make default on the others', async () => {
    renderSettings({ models: [stored, secondary] });

    expect(await screen.findByRole('button', { name: 'Edit jev-1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit backup' })).toBeInTheDocument();
    expect(screen.getAllByText('Default')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Make jev-1 the default' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Make backup the default' })).toBeInTheDocument();
    // Remove is offered on every row, but the default's is disabled.
    expect(screen.getByRole('button', { name: 'Remove jev-1' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove backup' })).toBeEnabled();
  });

  it('makes another model the default and refreshes capabilities', async () => {
    const { setDefaultDecisionModel, getCapabilities } = renderSettings({ models: [stored, secondary] });
    await waitFor(() => expect(getCapabilities).toHaveBeenCalled());
    const callsBefore = getCapabilities.mock.calls.length;

    fireEvent.click(await screen.findByRole('button', { name: 'Make backup the default' }));

    await waitFor(() => expect(setDefaultDecisionModel).toHaveBeenCalledWith({ name: 'backup' }));
    expect(await screen.findByRole('button', { name: 'Make jev-1 the default' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make backup the default' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove backup' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove jev-1' })).toBeEnabled();
    expect(getCapabilities.mock.calls.length).toBeGreaterThan(callsBefore);
  });

  it('removes a non-default model after confirming', async () => {
    const { deleteDecisionModel } = renderSettings({ models: [stored, secondary] });

    fireEvent.click(await screen.findByRole('button', { name: 'Remove backup' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Remove decision model?' })).getByRole('button', { name: 'Remove' }),
    );

    await waitFor(() => expect(deleteDecisionModel).toHaveBeenCalledWith({ name: 'backup' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit backup' })).toBeNull());
    expect(screen.getByRole('button', { name: 'Edit jev-1' })).toBeInTheDocument();
  });

  function tooltipTrigger(button: HTMLElement): HTMLElement {
    const trigger = button.parentElement;
    if (trigger === null) throw new Error('Expected the disabled button to sit inside a tooltip trigger.');
    return trigger;
  }

  it('explains why the default cannot be removed on hover', async () => {
    renderSettings({ models: [stored, secondary] });

    const remove = await screen.findByRole('button', { name: 'Remove jev-1' });
    expect(remove).toBeDisabled();
    fireEvent.mouseEnter(tooltipTrigger(remove));

    expect(await screen.findByText(/Set another default first/)).toBeInTheDocument();
  });

  it('keeps the only decision model from being removed and says to add another first', async () => {
    renderSettings({ models: [stored] });

    const remove = await screen.findByRole('button', { name: 'Remove jev-1' });
    expect(remove).toBeDisabled();
    fireEvent.mouseEnter(tooltipTrigger(remove));

    expect(await screen.findByText(/Add and set another default first/)).toBeInTheDocument();
  });

  it('keeps the stored key when editing without typing one, and locks the name', async () => {
    const { updateDecisionModel } = renderSettings({ models: [stored] });

    fireEvent.click(await screen.findByRole('button', { name: 'Edit jev-1' }));
    const form = decisionModelForm('Edit decision model');
    expect(form.getByLabelText('Name')).toHaveAttribute('readonly');
    fireEvent.click(form.getByText('Advanced · custom endpoint'));
    expect(form.getByLabelText('Base URL')).toHaveValue('https://api.openai.com/v1');
    fireEvent.change(form.getByLabelText('Base URL'), { target: { value: 'https://proxy.example/v1' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(updateDecisionModel).toHaveBeenCalledWith({
        name: 'jev-1',
        type: 'openai',
        modelId: 'jev-1',
        baseUrl: 'https://proxy.example/v1',
      }),
    );
  });

  it('offers a custom row that requires a base URL and creates as custom', async () => {
    const { createDecisionModel } = renderSettings({});

    fireEvent.click(await screen.findByRole('button', { name: 'Configure custom' }));
    const form = decisionModelForm('Configure decision model');
    expect(form.getByLabelText('Base URL')).toBeRequired();
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'jev-custom' } });
    fireEvent.change(form.getByLabelText('Model'), { target: { value: 'jev-1' } });
    fireEvent.change(form.getByLabelText('API key'), { target: { value: 'sk-new' } });
    expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(form.getByLabelText('Base URL'), { target: { value: 'https://jev.example/v1' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(createDecisionModel).toHaveBeenCalledWith({
        name: 'jev-custom',
        type: 'custom',
        modelId: 'jev-1',
        baseUrl: 'https://jev.example/v1',
        apiKey: 'sk-new',
      }),
    );
  });

  it('edits a configured custom model as custom', async () => {
    const { updateDecisionModel } = renderSettings({ models: [storedCustom] });

    fireEvent.click(await screen.findByRole('button', { name: 'Edit jev-custom' }));
    const form = decisionModelForm('Edit decision model');
    expect(form.getByLabelText('Base URL')).toHaveValue('https://jev.example/v1');
    fireEvent.change(form.getByLabelText('Model'), { target: { value: 'jev-2' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(updateDecisionModel).toHaveBeenCalledWith({
        name: 'jev-custom',
        type: 'custom',
        modelId: 'jev-2',
        baseUrl: 'https://jev.example/v1',
      }),
    );
  });

  it('keeps the form open and shows why a save failed', async () => {
    renderSettings({ failCreate: new Error('API key is required') });

    fireEvent.click(await screen.findByRole('button', { name: 'Configure openai' }));
    const form = decisionModelForm('Configure decision model');
    fireEvent.change(form.getByLabelText('API key'), { target: { value: 'bad' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));

    expect(await form.findByText('API key is required')).toBeInTheDocument();
  });

  it('leaves the switch free to turn off an Auto that is already on', async () => {
    renderSettings({ configuration: autoOn });

    expect(await screen.findByRole('switch', { name: 'Allow auto model routing' })).toBeEnabled();
  });

  it('shows no decision models and does not hold the switch when the caller cannot manage them', async () => {
    const { createDecisionModel } = renderSettings({ decisionModelsEnabled: false });

    expect(await screen.findByRole('switch', { name: 'Allow auto model routing' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Configure openai' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Decision models' })).toBeNull();
    expect(createDecisionModel).not.toHaveBeenCalled();
  });
});
