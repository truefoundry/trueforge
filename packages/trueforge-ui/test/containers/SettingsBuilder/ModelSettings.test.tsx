// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { AUTO_ROUTING_TIERS, tierLabel } from '@/containers/SettingsBuilder/autoRoutingTiers.js';
import type { CustomProviderDraft } from '@/containers/SettingsBuilder/CustomModelProviderForm.js';
import ModelSettings from '@/containers/SettingsBuilder/ModelSettings.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type {
  AgentBuilderCapabilitiesResponse,
  AutoRoutingCategory,
  ConfigurationServer,
  DecisionModelCatalogServer,
  ModelProviderBase,
  ModelSelection,
  UpdateModelProviderRequest,
  UpdateTenantConfigurationRequest,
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

const customProvider: ModelProviderBase<CustomProviderDraft['models'][number]> = {
  id: 'local-llama',
  type: 'custom',
  name: 'local-llama',
  baseUrl: 'http://localhost:11434/v1',
  models: [
    {
      id: 'llama3.1:70b',
      name: 'llama-3-1-70b',
      properties: {
        contextLength: 64000,
        maxOutputTokens: 2048,
        reasoningEfforts: ['high'],
      },
    },
  ],
};

const builtInProvider: ModelProviderBase = {
  id: 'openai',
  type: 'openai',
  name: 'OpenAI',
  models: [{ id: 'gpt-4.1', name: 'gpt-4-1' }],
};

describe('ModelSettings custom provider editing', () => {
  it('opens the custom provider modal from Edit and updates the provider from the prefilled form', async () => {
    const updateModelProvider = vi.fn(async (request: UpdateModelProviderRequest) => ({
      ...customProvider,
      baseUrl: request.baseUrl,
      models: request.models,
    }));
    const server = createMockAgentUIServer({
      catalog: createMockCatalog({
        modelCatalog: {
          getModelProviderCatalog: async () => [
            {
              type: 'custom',
              name: 'custom',
              models: [],
              supportedReasoningEfforts: ['low', 'high'],
            },
          ],
          listModelProviders: async () => [customProvider, builtInProvider],
          createModelProvider: vi.fn(),
          updateModelProvider,
        },
      }),
    });

    render(
      <ServerProvider server={server}>
        <ModelSettings />
      </ServerProvider>,
    );

    const editButton = await screen.findByRole('button', { name: 'Edit local-llama' });
    expect(screen.getByRole('button', { name: 'Edit OpenAI' })).toBeInTheDocument();
    fireEvent.click(editButton);

    expect(screen.getByRole('heading', { name: 'Edit local-llama' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('local-llama')).toHaveValue('local-llama');
    expect(screen.getByPlaceholderText('local-llama')).toHaveAttribute('readonly');
    expect(screen.getByPlaceholderText('http://localhost:11434/v1')).toHaveValue('http://localhost:11434/v1');
    expect(screen.getByPlaceholderText('llama3.1:70b')).toHaveValue('llama3.1:70b');
    expect(screen.getByPlaceholderText('128000')).toHaveValue(64000);
    expect(screen.getByPlaceholderText('4096')).toHaveValue(2048);

    fireEvent.change(screen.getByPlaceholderText('http://localhost:11434/v1'), {
      target: { value: 'http://localhost:11434/v2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(updateModelProvider).toHaveBeenCalledTimes(1));
    expect(updateModelProvider).toHaveBeenCalledWith({
      id: 'local-llama',
      type: 'custom',
      name: 'local-llama',
      baseUrl: 'http://localhost:11434/v2',
      apiKey: '',
      models: customProvider.models,
    });
  });
});

describe('ModelSettings removal', () => {
  const renderWithCatalog = ({
    deleteModelProvider,
    updateModelProvider = vi.fn(),
  }: {
    deleteModelProvider?: (req: { id: string }) => Promise<void>;
    updateModelProvider?: (request: UpdateModelProviderRequest) => Promise<ModelProviderBase>;
  }) => {
    const server = createMockAgentUIServer({
      catalog: createMockCatalog({
        modelCatalog: {
          getModelProviderCatalog: async () => [],
          listModelProviders: async () => [builtInProvider],
          createModelProvider: vi.fn(),
          updateModelProvider,
          ...(deleteModelProvider ? { deleteModelProvider } : {}),
        },
      }),
    });

    render(
      <ServerProvider server={server}>
        <ModelSettings />
      </ServerProvider>,
    );

    return { updateModelProvider };
  };

  it('removes the provider when its last model is removed', async () => {
    const deleteModelProvider = vi.fn(async () => {});
    const { updateModelProvider } = renderWithCatalog({ deleteModelProvider });

    fireEvent.click(await screen.findByRole('button', { name: 'Remove gpt-4-1' }));

    expect(await screen.findByText('Remove provider?')).toBeInTheDocument();
    expect(
      screen.getByText('“gpt-4-1” is the only model left in OpenAI, so the whole provider will be removed.'),
    ).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(deleteModelProvider).toHaveBeenCalledWith({ id: 'openai' }));
    expect(updateModelProvider).not.toHaveBeenCalled();
  });

  it('hides the last model’s remove button when the host cannot delete providers', async () => {
    renderWithCatalog({});

    await screen.findByText('gpt-4-1');
    expect(screen.queryByRole('button', { name: 'Remove gpt-4-1' })).toBeNull();
  });
});

/** A model as `getModels` lists it: tiers when Auto can route to it, a reason when it can't, nothing when unreported. */
type TestModel = (
  { name: string; categories: AutoRoutingCategory[] } | { name: string; unsupportedReason: string } | { name: string }
) & { contextLength?: number; maxOutputTokens?: number };

function toModelSelection(model: TestModel): ModelSelection {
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

describe('ModelSettings Auto mode switch', () => {
  const autoOn = {
    webSearch: { enabled: true },
    memory: { enabled: true },
    autoModelRouting: { enabled: true, candidateModels: [] },
  };

  function renderAutoSettings({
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
      getModels: async () => models.map(toModelSelection),
    });
    render(
      <ServerProvider server={server}>
        <ModelSettings />
      </ServerProvider>,
    );
    return { getCapabilities, listModelProviders };
  }

  it.each([
    ['on', autoOn],
    ['off', { ...autoOn, autoModelRouting: { enabled: false, candidateModels: [] } }],
  ])('links to the Auto routing docs when the switch is %s', async (_state, configurationState) => {
    renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      configuration: { getConfiguration: async () => configurationState, updateConfiguration: vi.fn() },
    });

    const link = await screen.findByRole('link', { name: 'Learn more' });
    expect(link).toHaveAttribute('href', 'https://trueforge.dev/models#auto-model-routing');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('saves only the Auto mode switch and refreshes capabilities so the picker updates', async () => {
    const updateConfiguration = vi.fn(async () => ({
      ...autoOn,
      autoModelRouting: { enabled: false, candidateModels: [] },
    }));
    const { getCapabilities } = renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      configuration: { getConfiguration: async () => autoOn, updateConfiguration },
    });

    const toggle = await screen.findByRole('switch', { name: 'Auto model routing' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(getCapabilities).toHaveBeenCalled());
    const callsBeforeSave = getCapabilities.mock.calls.length;
    toggle.click();

    await waitFor(() => expect(updateConfiguration).toHaveBeenCalledWith({ autoModelRouting: { enabled: false } }));
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'false'),
    );
    expect(getCapabilities.mock.calls.length).toBeGreaterThan(callsBeforeSave);
  });

  it('flips the switch and hides the model list at once, before the save finishes', async () => {
    let finishSave: (value: typeof autoOn) => void = () => undefined;
    const updateConfiguration = vi.fn(
      () =>
        new Promise<typeof autoOn>(resolve => {
          finishSave = resolve;
        }),
    );
    renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      models: [{ name: 'acct/haiku', categories: ['basic', 'standard'] }],
      configuration: { getConfiguration: async () => autoOn, updateConfiguration },
    });

    const toggle = await screen.findByRole('switch', { name: 'Auto model routing' });
    await screen.findByRole('button', { name: 'Add Models' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    toggle.click();

    // The save has not returned, yet the switch already shows the new state and the list is hidden, without dimming.
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'false'),
    );
    expect(screen.queryByRole('button', { name: 'Add Models' })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveClass('disabled:opacity-100');
    // A loader reflects the in-flight save.
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();

    finishSave({ ...autoOn, autoModelRouting: { enabled: false, candidateModels: [] } });
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull());
    expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('button', { name: 'Add Models' })).toBeNull();
  });

  it('puts the switch back when the save fails', async () => {
    const updateConfiguration = vi.fn(() => Promise.reject(new Error('Save failed')));
    renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      models: [{ name: 'acct/haiku', categories: ['basic', 'standard'] }],
      configuration: { getConfiguration: async () => autoOn, updateConfiguration },
    });

    const toggle = await screen.findByRole('switch', { name: 'Auto model routing' });
    toggle.click();

    expect(await screen.findByText('Save failed')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: 'Add Models' })).toBeInTheDocument();
  });

  it('shows a skeleton in place of the switch while the setting loads', async () => {
    let resolveConfiguration: (value: typeof autoOn) => void = () => undefined;
    renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      configuration: {
        getConfiguration: () =>
          new Promise<typeof autoOn>(resolve => {
            resolveConfiguration = resolve;
          }),
        updateConfiguration: vi.fn(),
      },
    });

    expect(await screen.findByTestId('auto-mode-setting-skeleton')).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Auto model routing' })).toBeNull();

    resolveConfiguration(autoOn);
    expect(await screen.findByRole('switch', { name: 'Auto model routing' })).toBeInTheDocument();
    expect(screen.queryByTestId('auto-mode-setting-skeleton')).toBeNull();
  });

  it('shows only the switch when the platform owns the providers', async () => {
    const { listModelProviders } = renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      manageProviders: false,
      configuration: { getConfiguration: async () => autoOn, updateConfiguration: vi.fn() },
    });

    await screen.findByRole('switch', { name: 'Auto model routing' });
    expect(screen.queryByRole('button', { name: /Add Custom Provider/ })).toBeNull();
    expect(listModelProviders).not.toHaveBeenCalled();
  });

  it('still renders the decision model controls above Auto when the platform owns the providers', async () => {
    const decisionModelCatalog: DecisionModelCatalogServer = {
      getDecisionModelCatalog: async () => [],
      listDecisionModels: async () => [],
      createDecisionModel: vi.fn(),
      updateDecisionModel: vi.fn(),
      setDefaultDecisionModel: vi.fn(),
      deleteDecisionModel: vi.fn(),
    };
    renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      manageProviders: false,
      decisionModelCatalog,
      configuration: { getConfiguration: async () => autoOn, updateConfiguration: vi.fn() },
    });

    const decisionHeading = await screen.findByRole('heading', { name: 'Decision models' });
    const autoSwitch = screen.getByRole('switch', { name: 'Auto model routing' });
    // The decision model picker must stay on the page, since its default is what unlocks the Auto switch.
    expect(decisionHeading.compareDocumentPosition(autoSwitch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the switch available while the tenant has Auto turned off', async () => {
    renderAutoSettings({
      autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
      configuration: {
        getConfiguration: async () => ({ ...autoOn, autoModelRouting: { enabled: false, candidateModels: [] } }),
        updateConfiguration: vi.fn(),
      },
    });

    expect(await screen.findByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'false');
  });

  describe('model candidate list', () => {
    const haiku = { name: 'acct/haiku', categories: ['basic', 'standard'] } satisfies TestModel;
    const sonnet = { name: 'acct/sonnet', categories: ['standard', 'advanced'] } satisfies TestModel;
    const opus = { name: 'acct/opus', categories: ['advanced', 'frontier'] } satisfies TestModel;
    const gemini = { name: 'acct/gemini', categories: ['standard'] } satisfies TestModel;
    const grok = { name: 'acct/grok', categories: ['basic'] } satisfies TestModel;
    const fable = { name: 'acct/fable', unsupportedReason: 'This model does not support tool calling.' };
    const catalog: TestModel[] = [haiku, sonnet, opus, gemini, grok, fable];
    // Together these cover every tier.
    const covering = [haiku, sonnet, opus, gemini].map(model => model.name);

    const withModels = (candidateModels: string[]) => ({
      ...autoOn,
      autoModelRouting: { enabled: true, candidateModels },
    });
    // Echoes the saved list back so the outside rows reflect what the API was asked to save.
    const saveEchoing = () =>
      vi.fn(async (request: UpdateTenantConfigurationRequest) =>
        withModels(request.autoModelRouting?.candidateModels ?? []),
      );
    const renderPicker = ({
      saved = [],
      models = catalog,
      updateConfiguration = vi.fn(async () => withModels(saved)),
    }: {
      saved?: string[];
      models?: TestModel[];
      updateConfiguration?: ConfigurationServer['updateConfiguration'];
    } = {}) =>
      renderAutoSettings({
        autoModelRouting: { status: 'enabled' },
        models,
        configuration: { getConfiguration: async () => withModels(saved), updateConfiguration },
      });
    const openPicker = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Add Models' }));
      return screen.findByRole('listbox', { name: 'Models Auto can choose from' });
    };
    // Options are named by the model's own id; the full name is on the remove button and in saves.
    const option = (id: string) => screen.getByRole('option', { name: id });
    const rowOf = (name: string) => {
      const row = screen.getByRole('button', { name: `Remove ${name}` }).parentElement;
      if (row === null) throw new Error(`No row for ${name}`);
      return row;
    };
    const dialog = () => screen.getByRole('dialog', { name: 'Add models' });
    // The picker's Save commits the chosen list via the API; the validation line sits beside it in the footer.
    const save = () => within(dialog()).getByRole('button', { name: 'Save' });
    const modalStatus = () => within(dialog()).getByRole('status');

    it('draws each saved model against the tiers it covers', async () => {
      renderPicker({ saved: covering });

      await screen.findByRole('button', { name: 'Remove acct/haiku' });
      const row = rowOf('acct/haiku');
      expect(within(row).getByText('haiku')).toBeInTheDocument();
      expect(within(row).getByRole('img', { name: 'Covers Basic' })).toBeInTheDocument();
      expect(within(row).getByRole('img', { name: 'Covers Standard' })).toBeInTheDocument();
      expect(within(row).getByRole('img', { name: 'Does not cover Advanced' })).toBeInTheDocument();
      expect(within(row).getByRole('img', { name: 'Does not cover Frontier' })).toBeInTheDocument();

      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    });

    it('groups saved models under their provider in an accordion, open by default', async () => {
      renderPicker({ saved: covering });

      const trigger = await screen.findByRole('button', { name: /^acct/ });
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      for (const model of [haiku, sonnet, opus, gemini]) {
        expect(screen.getByRole('button', { name: `Remove ${model.name}` })).toBeInTheDocument();
      }

      // Collapsing the provider hides its model rows.
      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: 'Remove acct/haiku' })).toBeNull();
    });

    it('warns in the picker about a tier no selected model covers', async () => {
      renderPicker({ saved: [haiku, sonnet, gemini, grok].map(model => model.name) });

      await openPicker();
      expect(modalStatus()).toHaveTextContent('Frontier has no model. Add a model that covers it.');
      expect(save()).toBeDisabled();
    });

    it('starts empty with a prompt to add models', async () => {
      renderPicker();

      expect(await screen.findByText('Add the models Auto may route to.')).toBeInTheDocument();
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByRole('listbox')).toBeNull();

      // The empty-selection validation lives in the picker footer.
      await openPicker();
      expect(modalStatus()).toHaveTextContent('No models selected. Pick models that cover every tier to update.');
      expect(save()).toBeDisabled();
    });

    it('lists providers alphabetically in the left pane and orders a provider’s models supported-first', async () => {
      const unsupported = (name: string) => ({ name, unsupportedReason: 'No tools.' });
      const supported = (name: string) => ({ name, categories: ['basic'] satisfies AutoRoutingCategory[] });
      renderPicker({
        models: [
          unsupported('aaa/a2'),
          supported('ccc/c3'),
          unsupported('ccc/c1'),
          supported('bbb/b1'),
          unsupported('aaa/a1'),
          supported('ccc/c2'),
        ],
      });

      const list = await openPicker();
      // One tab per provider, alphabetical, with the first provider active by default.
      const tabs = screen.getAllByRole('tab');
      expect(tabs).toHaveLength(3);
      expect(tabs[0]).toHaveAccessibleName('aaa');
      expect(tabs[1]).toHaveAccessibleName('bbb');
      expect(tabs[2]).toHaveAccessibleName('ccc');
      expect(screen.getByRole('tab', { name: 'aaa' })).toHaveAttribute('aria-selected', 'true');
      expect(
        within(list)
          .getAllByRole('option')
          .map(item => item.getAttribute('aria-label')),
      ).toEqual(['a1', 'a2']);

      // Switching provider shows its models, supported ones first, then by id.
      fireEvent.click(screen.getByRole('tab', { name: 'ccc' }));
      expect(
        within(list)
          .getAllByRole('option')
          .map(item => item.getAttribute('aria-label')),
      ).toEqual(['c2', 'c3', 'c1']);
    });

    it('lists every model by provider with its tiers, and shows unsupported ones as not supported', async () => {
      renderPicker({ saved: covering });

      const list = await openPicker();
      expect(option('haiku')).toHaveAttribute('aria-selected', 'true');
      expect(option('grok')).toHaveAttribute('aria-selected', 'false');
      // Same tier grid as the card: a header per tier, then covered or uncovered cells on each row.
      for (const tier of AUTO_ROUTING_TIERS) {
        expect(within(list.parentElement ?? list).getByText(tierLabel(tier))).toBeInTheDocument();
      }
      expect(within(option('sonnet')).getByRole('img', { name: 'Covers Standard' })).toBeInTheDocument();
      expect(within(option('sonnet')).getByRole('img', { name: 'Does not cover Basic' })).toBeInTheDocument();
      expect(within(option('fable')).getByText('Not supported')).toBeInTheDocument();
      expect(option('fable')).toHaveAttribute('aria-disabled', 'true');
      expect(option('grok')).not.toHaveAttribute('aria-disabled');
      // The only provider shows as a single tab (with its selected-count badge), holding both its supported and
      // unsupported models.
      const tabs = screen.getAllByRole('tab');
      expect(tabs).toHaveLength(1);
      expect(tabs[0]).toHaveAccessibleName(/acct/);
      expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    });

    it('treats a model whose Auto routing support is not reported as unsupported', async () => {
      renderPicker({ models: [{ name: 'acct/legacy' }] });

      await openPicker();
      expect(option('legacy')).toHaveAttribute('aria-disabled', 'true');
      fireEvent.focus(option('legacy'));
      expect(await screen.findByRole('tooltip')).toHaveTextContent(
        'Auto routing support is not reported for this model.',
      );
    });

    it('shows the Add Models affordance without a heading of its own', async () => {
      renderPicker();

      await screen.findByRole('switch', { name: 'Auto model routing' });
      expect(await screen.findByRole('button', { name: 'Add Models' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Models Auto can choose from' })).toBeNull();
    });

    it('narrows the list with search', async () => {
      renderPicker();

      const list = await openPicker();
      fireEvent.change(within(dialog()).getByRole('searchbox', { name: 'Search models' }), {
        target: { value: 'son' },
      });
      expect(within(list).queryByRole('option', { name: 'haiku' })).toBeNull();
      expect(option('sonnet')).toBeInTheDocument();

      fireEvent.change(within(dialog()).getByRole('searchbox', { name: 'Search models' }), {
        target: { value: 'nothing' },
      });
      expect(within(dialog()).getByText('No models match.')).toBeInTheDocument();
    });

    it('saves the ticked models via the API only when the picker Save is pressed', async () => {
      const updateConfiguration = saveEchoing();
      renderPicker({ updateConfiguration });

      await openPicker();
      fireEvent.click(option('haiku'));

      // Nothing is saved while picking; haiku alone leaves Advanced and Frontier uncovered, so Save is held back.
      expect(updateConfiguration).not.toHaveBeenCalled();
      expect(save()).toBeDisabled();
      expect(screen.queryByRole('button', { name: 'Remove acct/haiku' })).toBeNull();

      fireEvent.click(option('opus'));
      expect(save()).toBeEnabled();
      fireEvent.click(save());

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({
          autoModelRouting: { candidateModels: ['acct/haiku', 'acct/opus'] },
        }),
      );
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(await screen.findByRole('button', { name: 'Remove acct/haiku' })).toBeInTheDocument();
    });

    it('saves the chosen full model names and refreshes capabilities', async () => {
      const updateConfiguration = vi.fn(async () => withModels(covering));
      const { getCapabilities } = renderPicker({ updateConfiguration });

      await waitFor(() => expect(getCapabilities).toHaveBeenCalled());
      const callsBeforeSave = getCapabilities.mock.calls.length;

      await openPicker();
      for (const model of [haiku, sonnet, opus, gemini]) fireEvent.click(option(model.name.replace('acct/', '')));
      fireEvent.click(save());

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({ autoModelRouting: { candidateModels: covering } }),
      );
      await waitFor(() => expect(getCapabilities.mock.calls.length).toBeGreaterThan(callsBeforeSave));
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(screen.getByRole('button', { name: 'Remove acct/sonnet' })).toBeInTheDocument();
    });

    it('allows Save with fewer than three models once they cover every tier', async () => {
      renderPicker();

      await openPicker();
      for (const id of ['haiku', 'opus']) fireEvent.click(option(id));
      expect(save()).toBeEnabled();
      expect(within(dialog()).queryByRole('status')).toBeNull();
    });

    it('holds Save back while a tier has no model, and says which', async () => {
      renderPicker({ saved: covering });

      await openPicker();
      // Unticking opus leaves Frontier uncovered.
      fireEvent.click(option('opus'));
      expect(modalStatus()).toHaveTextContent('Frontier has no model. Add a model that covers it.');
      expect(save()).toBeDisabled();

      // A Basic-only model does not fill the Frontier gap, so Save stays held back.
      fireEvent.click(option('grok'));
      expect(modalStatus()).toHaveTextContent('Frontier has no model');
      expect(save()).toBeDisabled();

      // Dropping grok again and putting opus back restores full coverage.
      fireEvent.click(option('grok'));
      fireEvent.click(option('opus'));
      expect(within(dialog()).queryByRole('status')).toBeNull();
      expect(save()).toBeEnabled();
    });

    it('names every tier that has no model', async () => {
      renderPicker({ saved: [gemini.name] });

      await openPicker();
      expect(modalStatus()).toHaveTextContent('Basic, Advanced, Frontier have no model. Add a model that covers them.');
    });

    it('does not select a model that does not support Auto routing, and says why on hover and focus', async () => {
      renderPicker();

      await openPicker();
      fireEvent.click(option('fable'));
      expect(option('fable')).toHaveAttribute('aria-selected', 'false');
      expect(screen.queryByRole('button', { name: 'Remove acct/fable' })).toBeNull();
      // Enter and Space activate a focused button through its click, so a blocked click covers the keyboard too.
      fireEvent.keyDown(option('fable'), { key: 'Enter' });
      expect(option('fable')).toHaveAttribute('aria-selected', 'false');

      const wrapper = option('fable').parentElement;
      expect(wrapper).not.toBeNull();
      fireEvent.mouseEnter(wrapper as HTMLElement);
      const tooltip = await screen.findByRole('tooltip');
      expect(tooltip).toHaveTextContent('Not available for auto routing');
      expect(tooltip).toHaveTextContent('This model does not support tool calling.');
      fireEvent.mouseLeave(wrapper as HTMLElement);
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());

      fireEvent.focus(option('fable'));
      expect(await screen.findByRole('tooltip')).toHaveTextContent('This model does not support tool calling.');
      fireEvent.blur(option('fable'));
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
    });

    it('stops at ten models and frees a slot when one is removed', async () => {
      const many = Array.from({ length: 12 }, (_, index) => ({
        name: `acct/model-${String(index).padStart(2, '0')}`,
        categories: ['basic', 'standard', 'advanced', 'frontier'] satisfies AutoRoutingCategory[],
      }));
      renderPicker({ models: many });

      await openPicker();
      for (const model of many.slice(0, 10)) fireEvent.click(option(model.name.replace('acct/', '')));

      expect(option('model-10')).toHaveAttribute('aria-disabled', 'true');
      expect(option('model-11')).toHaveAttribute('aria-disabled', 'true');
      expect(option('model-00')).not.toHaveAttribute('aria-disabled');
      expect(screen.getByText('10 of 10 selected')).toBeInTheDocument();
      fireEvent.focus(option('model-10'));
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Auto can use at most 10 models.');

      fireEvent.click(option('model-10'));
      expect(option('model-10')).toHaveAttribute('aria-selected', 'false');

      // Unticking a chosen model frees a slot in the draft.
      fireEvent.click(option('model-00'));
      expect(option('model-10')).not.toHaveAttribute('aria-disabled');
    });

    it('removes a saved model directly through its trash button when the rest stays valid', async () => {
      const updateConfiguration = saveEchoing();
      // grok is redundant (basic is also covered by haiku), so removing it keeps every tier covered.
      renderPicker({ saved: [...covering, grok.name], updateConfiguration });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove acct/grok' }));

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({
          autoModelRouting: { candidateModels: covering },
        }),
      );
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove acct/grok' })).toBeNull());
    });

    it('keeps a short list trimmable while the rest still covers every tier', async () => {
      const updateConfiguration = saveEchoing();
      // sonnet's tiers are also served by haiku and opus, so removing it leaves a valid two-model list.
      renderPicker({ saved: [haiku.name, sonnet.name, opus.name], updateConfiguration });

      const trash = await screen.findByRole('button', { name: 'Remove acct/haiku' });
      expect(trash).toBeDisabled();
      expect(trash).toHaveAttribute('title', expect.stringContaining('a model in every tier'));
      fireEvent.click(screen.getByRole('button', { name: 'Remove acct/sonnet' }));

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({
          autoModelRouting: { candidateModels: [haiku.name, opus.name] },
        }),
      );
    });

    it('holds a row trash that would uncover a tier but keeps a redundant one removable', async () => {
      renderPicker({ saved: covering });

      // haiku is the only basic model, so removing it would leave that tier uncovered.
      expect(await screen.findByRole('button', { name: 'Remove acct/haiku' })).toBeDisabled();
      // gemini's tiers are also served by the others, so it can still be removed.
      expect(screen.getByRole('button', { name: 'Remove acct/gemini' })).toBeEnabled();
    });

    it('flags a saved model the admin cannot see and holds the picker Save until it is removed', async () => {
      const updateConfiguration = saveEchoing();
      renderPicker({ saved: [...covering, 'acct/hidden'], updateConfiguration });

      const hiddenRow = await waitFor(() => rowOf('acct/hidden'));
      expect(within(hiddenRow).getByText('Not visible to you')).toBeInTheDocument();
      expect(within(rowOf('acct/haiku')).queryByText('Not visible to you')).toBeNull();

      // The picker can't untick a model it can't show, so its Save stays held on the flag.
      await openPicker();
      expect(save()).toBeDisabled();
      expect(modalStatus()).toHaveTextContent('Remove the flagged models to update.');

      // Removing the hidden model from the card leaves a valid list, so its trash saves directly.
      const cancel = new Event('cancel', { bubbles: true, cancelable: true });
      fireEvent(dialog(), cancel);
      fireEvent.click(screen.getByRole('button', { name: 'Remove acct/hidden' }));

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({ autoModelRouting: { candidateModels: covering } }),
      );
    });

    it('flags an unsupported saved model, and lets it be unticked in the picker', async () => {
      const updateConfiguration = saveEchoing();
      renderPicker({ saved: [...covering, fable.name], updateConfiguration });

      const fableRow = await waitFor(() => rowOf('acct/fable'));
      expect(within(fableRow).getByText(/Not available for auto routing/)).toBeInTheDocument();

      await openPicker();
      expect(option('fable')).toHaveAttribute('aria-selected', 'true');
      // Flagged, so Save is held until it is unticked.
      expect(save()).toBeDisabled();
      expect(modalStatus()).toHaveTextContent('Remove the flagged models to update.');
      fireEvent.click(option('fable'));
      expect(option('fable')).toHaveAttribute('aria-selected', 'false');
      expect(save()).toBeEnabled();
      fireEvent.click(save());

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({ autoModelRouting: { candidateModels: covering } }),
      );
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove acct/fable' })).toBeNull());
    });

    it('opens the picker inside a centered dialog', async () => {
      renderPicker();

      const list = await openPicker();
      expect(screen.getByRole('dialog', { name: 'Add models' })).toContainElement(list);
    });

    it('discards the draft and returns focus when the picker is closed on Escape', async () => {
      renderPicker();

      await openPicker();
      fireEvent.click(option('haiku'));
      const cancel = new Event('cancel', { bubbles: true, cancelable: true });
      fireEvent(screen.getByRole('dialog', { name: 'Add models' }), cancel);
      expect(screen.queryByRole('listbox')).toBeNull();
      // The tick was never applied, so the card gained no row.
      expect(screen.queryByRole('button', { name: 'Remove acct/haiku' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Add Models' })).toHaveFocus();
    });

    it('saves the draft and closes the picker when Save is pressed', async () => {
      const updateConfiguration = saveEchoing();
      renderPicker({ updateConfiguration });

      await openPicker();
      for (const id of ['haiku', 'sonnet', 'opus']) fireEvent.click(option(id));
      fireEvent.click(save());

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({
          autoModelRouting: { candidateModels: ['acct/haiku', 'acct/sonnet', 'acct/opus'] },
        }),
      );
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(await screen.findByRole('button', { name: 'Remove acct/haiku' })).toBeInTheDocument();
    });

    it('hides the list while the tenant has Auto turned off', async () => {
      renderAutoSettings({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        models: catalog,
        configuration: {
          getConfiguration: async () => ({ ...autoOn, autoModelRouting: { enabled: false, candidateModels: [] } }),
          updateConfiguration: vi.fn(),
        },
      });

      await screen.findByRole('switch', { name: 'Auto model routing' });
      expect(screen.queryByRole('button', { name: 'Add Models' })).toBeNull();
    });

    describe('turning Auto on', () => {
      const withAutoOff = (candidateModels: string[]) => ({
        ...autoOn,
        autoModelRouting: { enabled: false, candidateModels },
      });
      const renderOff = ({
        saved = [],
        updateConfiguration = vi.fn(async () => withModels(covering)),
      }: { saved?: string[]; updateConfiguration?: ConfigurationServer['updateConfiguration'] } = {}) =>
        renderAutoSettings({
          autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
          models: catalog,
          configuration: { getConfiguration: async () => withAutoOff(saved), updateConfiguration },
        });
      const autoSwitch = () => screen.findByRole('switch', { name: 'Auto model routing' });

      it('reveals the list on flip without opening the picker, then waits for a valid list', async () => {
        const updateConfiguration = vi.fn(async () => withModels(covering));
        renderOff({ updateConfiguration });

        (await autoSwitch()).click();

        // Flipping on turns the switch on and reveals Add Models, but does not open the picker or save anything.
        expect(await screen.findByRole('button', { name: 'Add Models' })).toBeInTheDocument();
        expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'true');
        expect(screen.queryByRole('dialog', { name: 'Add models' })).toBeNull();
        expect(updateConfiguration).not.toHaveBeenCalled();

        await openPicker();
        expect(save()).toBeDisabled();
        expect(modalStatus()).toHaveTextContent(
          'No models selected. Pick models that cover every tier to turn on Auto.',
        );

        for (const model of [haiku, opus]) fireEvent.click(option(model.name.replace('acct/', '')));
        expect(save()).toBeEnabled();
      });

      it('saves the switch together with the chosen list', async () => {
        const updateConfiguration = vi.fn(async () => withModels(covering));
        const { getCapabilities } = renderOff({ updateConfiguration });
        (await autoSwitch()).click();
        await openPicker();
        await waitFor(() => expect(getCapabilities).toHaveBeenCalled());
        const callsBeforeSave = getCapabilities.mock.calls.length;

        for (const model of [haiku, sonnet, opus, gemini]) fireEvent.click(option(model.name.replace('acct/', '')));
        fireEvent.click(save());

        await waitFor(() =>
          expect(updateConfiguration).toHaveBeenCalledWith({
            autoModelRouting: { enabled: true, candidateModels: covering },
          }),
        );
        await waitFor(() => expect(getCapabilities.mock.calls.length).toBeGreaterThan(callsBeforeSave));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add models' })).toBeNull());
        expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'true');
      });

      it('re-enables directly via the API when a list was kept from before', async () => {
        const updateConfiguration = vi.fn(async () => withModels(covering));
        renderOff({ saved: covering, updateConfiguration });

        (await autoSwitch()).click();

        // A saved list is reused, so the switch enables Auto straight away without opening the picker.
        await waitFor(() => expect(updateConfiguration).toHaveBeenCalledWith({ autoModelRouting: { enabled: true } }));
        await waitFor(() =>
          expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'true'),
        );
        expect(screen.queryByRole('dialog', { name: 'Add models' })).toBeNull();
      });

      it('turning the switch back off before saving cancels without a request', async () => {
        const updateConfiguration = vi.fn(async () => withModels(covering));
        renderOff({ updateConfiguration });
        (await autoSwitch()).click();
        await screen.findByRole('button', { name: 'Add Models' });

        screen.getByRole('switch', { name: 'Auto model routing' }).click();

        await waitFor(() =>
          expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'false'),
        );
        expect(screen.queryByRole('button', { name: 'Add Models' })).toBeNull();
        expect(updateConfiguration).not.toHaveBeenCalled();
      });

      it('dismissing the picker without saving reverts the pending turn-on', async () => {
        const updateConfiguration = vi.fn(async () => withModels(covering));
        renderOff({ updateConfiguration });
        (await autoSwitch()).click();
        await openPicker();

        const cancel = new Event('cancel', { bubbles: true, cancelable: true });
        fireEvent(screen.getByRole('dialog', { name: 'Add models' }), cancel);

        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add models' })).toBeNull());
        expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'false');
        expect(updateConfiguration).not.toHaveBeenCalled();
      });

      it('shows the error and keeps Auto turning-on when the save is refused', async () => {
        const updateConfiguration = vi.fn(() => Promise.reject(new Error('Models are not available')));
        renderOff({ updateConfiguration });
        (await autoSwitch()).click();
        await openPicker();
        for (const model of [haiku, sonnet, opus, gemini]) fireEvent.click(option(model.name.replace('acct/', '')));
        fireEvent.click(save());

        expect(await screen.findByText('Models are not available')).toBeInTheDocument();
        expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'true');
        // The picker closed on save; it can be reopened to retry.
        expect(screen.getByRole('button', { name: 'Add Models' })).toBeInTheDocument();
      });

      it('clears a refused save’s error when the turn-on is cancelled', async () => {
        const updateConfiguration = vi.fn(() => Promise.reject(new Error('Models are not available')));
        renderOff({ updateConfiguration });
        (await autoSwitch()).click();
        await openPicker();
        for (const model of [haiku, sonnet, opus, gemini]) fireEvent.click(option(model.name.replace('acct/', '')));
        fireEvent.click(save());
        await screen.findByText('Models are not available');

        screen.getByRole('switch', { name: 'Auto model routing' }).click();

        await waitFor(() => expect(screen.queryByText('Models are not available')).toBeNull());
      });
    });
  });

  it('shows no switch when the caller may not open the Auto settings', async () => {
    renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      manageProviders: true,
      autoSettingsEnabled: false,
      configuration: { getConfiguration: async () => autoOn, updateConfiguration: vi.fn() },
    });

    await screen.findByText('gpt-4-1');
    expect(screen.queryByRole('switch', { name: 'Auto model routing' })).toBeNull();
    expect(screen.queryByTestId('auto-mode-setting-skeleton')).toBeNull();
  });

  it('shows no switch when the server does not set up Auto mode', async () => {
    renderAutoSettings({
      autoModelRouting: { status: 'not_supported' },
      manageProviders: true,
      configuration: { getConfiguration: async () => autoOn, updateConfiguration: vi.fn() },
    });

    await screen.findByText('gpt-4-1');
    expect(screen.queryByRole('switch', { name: 'Auto model routing' })).toBeNull();
    expect(screen.queryByTestId('auto-mode-setting-skeleton')).toBeNull();
  });

  describe('standalone Auto routing', () => {
    const haiku = { name: 'acct/haiku', categories: ['basic', 'standard'] } satisfies TestModel;
    const sonnet = { name: 'acct/sonnet', categories: ['standard', 'advanced'] } satisfies TestModel;
    const opus = { name: 'acct/opus', categories: ['advanced', 'frontier'] } satisfies TestModel;
    const gemini = { name: 'acct/gemini', categories: ['standard'] } satisfies TestModel;
    const fable = {
      name: 'acct/fable',
      unsupportedReason: 'This model does not support tool calling.',
    } satisfies TestModel;
    const catalog: TestModel[] = [haiku, sonnet, opus, gemini, fable];
    // Together haiku, sonnet, opus and gemini cover every tier.
    const covering = [haiku, sonnet, opus, gemini].map(model => model.name);

    const stdProvider: ModelProviderBase = {
      id: 'acct',
      type: 'openai',
      name: 'acct',
      models: [
        { id: 'haiku', name: 'haiku' },
        { id: 'sonnet', name: 'sonnet' },
        { id: 'opus', name: 'opus' },
        { id: 'gemini', name: 'gemini' },
        { id: 'fable', name: 'fable' },
      ],
    };

    const withModels = (candidateModels: string[], enabled = true) => ({
      ...autoOn,
      autoModelRouting: { enabled, candidateModels },
    });

    const renderStandalone = ({
      autoModelRouting = { status: 'enabled' },
      configuration,
      models = catalog,
    }: {
      autoModelRouting?: AgentBuilderCapabilitiesResponse['data']['autoModelRouting'];
      configuration: ConfigurationServer;
      models?: TestModel[];
    }) =>
      renderAutoSettings({ autoModelRouting, manageProviders: true, models, providers: [stdProvider], configuration });

    const findAutoSwitch = (fqn: string) => screen.findByRole('switch', { name: `Use ${fqn} in Auto` });

    it('shows no Auto header or columns when routing is not supported', async () => {
      renderStandalone({
        autoModelRouting: { status: 'not_supported' },
        configuration: { getConfiguration: async () => withModels(covering), updateConfiguration: vi.fn() },
      });

      await screen.findByRole('button', { name: 'Edit acct' });
      expect(screen.queryByRole('switch', { name: 'Auto model routing' })).toBeNull();
      expect(screen.queryByText('Use in Auto')).toBeNull();
      expect(screen.queryByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeNull();
    });

    it('shows plain rows with a sublabel and trash while Auto is off', async () => {
      renderStandalone({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        models: [{ name: 'acct/haiku', categories: ['basic'], contextLength: 128000 }],
        configuration: { getConfiguration: async () => withModels(covering, false), updateConfiguration: vi.fn() },
      });

      expect(await screen.findByText('128K context')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove haiku' })).toBeInTheDocument();
      expect(screen.queryByText('Use in Auto')).toBeNull();
      expect(screen.queryByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeNull();
    });

    it('saves the candidate list immediately when a Use-in-Auto toggle flips', async () => {
      const updateConfiguration = vi.fn(async (request: UpdateTenantConfigurationRequest) =>
        withModels(request.autoModelRouting?.candidateModels ?? []),
      );
      renderStandalone({ configuration: { getConfiguration: async () => withModels(covering), updateConfiguration } });

      const toggle = await findAutoSwitch('acct/gemini');
      expect(toggle).toHaveAttribute('aria-checked', 'true');
      toggle.click();

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({
          autoModelRouting: { candidateModels: ['acct/haiku', 'acct/sonnet', 'acct/opus'] },
        }),
      );
    });

    it('reverts the toggle and shows the error when the save is refused', async () => {
      const updateConfiguration = vi.fn(() => Promise.reject(new Error('Models are not available')));
      renderStandalone({ configuration: { getConfiguration: async () => withModels(covering), updateConfiguration } });

      (await findAutoSwitch('acct/gemini')).click();

      expect(await screen.findByText('Models are not available')).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('switch', { name: 'Use acct/gemini in Auto' })).toHaveAttribute('aria-checked', 'true'),
      );
    });

    it('disables the toggle for an unsupported model and shows its reason', async () => {
      renderStandalone({
        configuration: { getConfiguration: async () => withModels(covering), updateConfiguration: vi.fn() },
      });

      expect(await findAutoSwitch('acct/fable')).toBeDisabled();
      expect(screen.getByText('This model does not support tool calling.')).toBeInTheDocument();
    });

    it('builds the first list as a draft and turns Auto on with it', async () => {
      const updateConfiguration = vi.fn(async (request: UpdateTenantConfigurationRequest) =>
        withModels(request.autoModelRouting?.candidateModels ?? []),
      );
      renderStandalone({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        configuration: { getConfiguration: async () => withModels([], false), updateConfiguration },
      });

      const headerSwitch = await screen.findByRole('switch', { name: 'Auto model routing' });
      expect(headerSwitch).toHaveAttribute('aria-checked', 'false');
      headerSwitch.click();

      const turnOn = await screen.findByRole('button', { name: 'Turn on Auto' });
      expect(turnOn).toBeDisabled();
      expect(screen.getByRole('status')).toHaveTextContent(
        'No models selected. Pick models that cover every tier to turn on Auto.',
      );
      expect(updateConfiguration).not.toHaveBeenCalled();

      // A partial list is still held back (here a tier is left uncovered).
      (await findAutoSwitch('acct/haiku')).click();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Turn on Auto' })).toBeDisabled());

      (await findAutoSwitch('acct/sonnet')).click();
      (await findAutoSwitch('acct/opus')).click();
      (await findAutoSwitch('acct/gemini')).click();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Turn on Auto' })).toBeEnabled());

      fireEvent.click(screen.getByRole('button', { name: 'Turn on Auto' }));
      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({
          autoModelRouting: { enabled: true, candidateModels: covering },
        }),
      );
      // The save turns Auto on, settling the switch.
      await waitFor(() =>
        expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'true'),
      );
    });

    it('discards the draft when the switch is flipped back off', async () => {
      const updateConfiguration = vi.fn(async () => withModels([]));
      renderStandalone({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        configuration: { getConfiguration: async () => withModels([], false), updateConfiguration },
      });

      const headerSwitch = await screen.findByRole('switch', { name: 'Auto model routing' });
      headerSwitch.click();
      (await findAutoSwitch('acct/haiku')).click();

      screen.getByRole('switch', { name: 'Auto model routing' }).click();

      await waitFor(() =>
        expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'false'),
      );
      expect(screen.queryByRole('button', { name: 'Turn on Auto' })).toBeNull();
      expect(updateConfiguration).not.toHaveBeenCalled();
    });

    it('re-enables directly via the API when a list was kept from before', async () => {
      const updateConfiguration = vi.fn(async () => withModels(covering));
      renderStandalone({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        configuration: { getConfiguration: async () => withModels(covering, false), updateConfiguration },
      });

      (await screen.findByRole('switch', { name: 'Auto model routing' })).click();

      await waitFor(() => expect(updateConfiguration).toHaveBeenCalledWith({ autoModelRouting: { enabled: true } }));
      await waitFor(() =>
        expect(screen.getByRole('switch', { name: 'Auto model routing' })).toHaveAttribute('aria-checked', 'true'),
      );
    });

    it('opens a seeded draft when a direct re-enable is refused', async () => {
      const updateConfiguration = vi.fn(() => Promise.reject(new Error('Models are not available')));
      renderStandalone({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        configuration: { getConfiguration: async () => withModels(covering, false), updateConfiguration },
      });

      (await screen.findByRole('switch', { name: 'Auto model routing' })).click();

      await waitFor(() => expect(updateConfiguration).toHaveBeenCalledWith({ autoModelRouting: { enabled: true } }));
      // The refusal drops into draft mode seeded with the saved list, every model ticked.
      await screen.findByRole('button', { name: 'Turn on Auto' });
      for (const name of covering) {
        expect(await findAutoSwitch(name)).toHaveAttribute('aria-checked', 'true');
      }
      expect(screen.getByText('Models are not available')).toBeInTheDocument();
    });

    it('blocks removing a model that Auto still uses', async () => {
      renderStandalone({
        configuration: { getConfiguration: async () => withModels(covering), updateConfiguration: vi.fn() },
      });

      // haiku is in the saved Auto list, so its trash is held back; fable isn't, so it stays removable.
      expect(await screen.findByRole('button', { name: 'Remove haiku' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Remove fable' })).toBeEnabled();
    });
  });
});
