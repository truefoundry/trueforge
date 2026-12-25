// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { CustomProviderDraft } from '@/containers/SettingsBuilder/CustomModelProviderForm.js';
import ModelSettings from '@/containers/SettingsBuilder/ModelSettings.js';
import { ServerProvider } from '@/server/ServerContext.js';
import type {
  AgentBuilderCapabilitiesResponse,
  ConfigurationServer,
  ModelCatalogServer,
  ModelProviderBase,
  UpdateModelProviderRequest,
  UpdateTenantConfigurationRequest,
} from '@/server/types.js';
import { createMockAgentUIServer, createMockCatalog } from '../../server/mockServer.js';
import { autoOn, builtInProvider, renderAutoSettings, toModelEntry, type TestModel } from './modelSettingsHarness.js';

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

  it('deletes just the model when others remain', async () => {
    const deleteModel = vi.fn(async () => {});
    renderAutoSettings({
      autoModelRouting: { status: 'not_supported' },
      configuration: { getConfiguration: async () => autoOn, updateConfiguration: vi.fn() },
      providers: [{ ...builtInProvider, models: [...builtInProvider.models, { id: 'gpt-5.4', name: 'gpt-5-4' }] }],
      deleteModel,
    });

    fireEvent.click(await screen.findByRole('button', { name: 'Remove gpt-5-4' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(deleteModel).toHaveBeenCalledWith({ providerId: 'openai', modelName: 'gpt-5-4' }));
  });

  it('hides the last model’s remove button when the host cannot delete providers', async () => {
    renderWithCatalog({});

    await screen.findByText('gpt-4-1');
    expect(screen.queryByRole('button', { name: 'Remove gpt-4-1' })).toBeNull();
  });
});

describe('ModelSettings Auto mode switch', () => {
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
      models: catalog.map(toModelEntry),
    };

    const withModels = (candidateModels: string[], enabled = true) => ({
      ...autoOn,
      autoModelRouting: { enabled, candidateModels },
    });

    const renderStandalone = ({
      autoModelRouting = { status: 'enabled' },
      configuration,
      providers = [stdProvider],
      deleteModel,
    }: {
      autoModelRouting?: AgentBuilderCapabilitiesResponse['data']['autoModelRouting'];
      configuration: ConfigurationServer;
      providers?: ModelProviderBase[];
      deleteModel?: ModelCatalogServer['deleteModel'];
    }) => renderAutoSettings({ autoModelRouting, manageProviders: true, providers, configuration, deleteModel });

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

    it('shows plain rows with the saved limits and trash while Auto is off, without listing models', async () => {
      const { getModels } = renderStandalone({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        providers: [
          {
            ...stdProvider,
            models: stdProvider.models.map(model =>
              model.id === 'haiku' ? { ...model, properties: { contextLength: 128000 } } : model,
            ),
          },
        ],
        configuration: { getConfiguration: async () => withModels(covering, false), updateConfiguration: vi.fn() },
      });

      expect(await screen.findByText('128K context')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove haiku' })).toBeInTheDocument();
      expect(screen.queryByText('Use in Auto')).toBeNull();
      expect(screen.queryByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeNull();
      expect(getModels).not.toHaveBeenCalled();
    });

    it('refetches providers but never lists models when saving with Auto on', async () => {
      const deleteModel = vi.fn(async () => {});
      const { getModels, listModelProviders } = renderStandalone({
        configuration: { getConfiguration: async () => withModels(covering), updateConfiguration: vi.fn() },
        deleteModel,
      });

      expect(await findAutoSwitch('acct/haiku')).toBeEnabled();
      const listCallsBeforeSave = listModelProviders.mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: 'Remove fable' }));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));

      await waitFor(() => expect(deleteModel).toHaveBeenCalled());
      await waitFor(() => expect(listModelProviders.mock.calls.length).toBeGreaterThan(listCallsBeforeSave));
      expect(getModels).not.toHaveBeenCalled();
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

    it('turns Auto on with fewer than three models once they cover every tier', async () => {
      const updateConfiguration = vi.fn(async (request: UpdateTenantConfigurationRequest) =>
        withModels(request.autoModelRouting?.candidateModels ?? []),
      );
      renderStandalone({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        configuration: { getConfiguration: async () => withModels([], false), updateConfiguration },
      });

      (await screen.findByRole('switch', { name: 'Auto model routing' })).click();
      for (const name of [haiku.name, opus.name]) {
        await waitFor(() => expect(screen.getByRole('switch', { name: `Use ${name} in Auto` })).toBeEnabled());
        fireEvent.click(screen.getByRole('switch', { name: `Use ${name} in Auto` }));
      }

      const turnOn = screen.getByRole('button', { name: 'Turn on Auto' });
      expect(turnOn).toBeEnabled();
      fireEvent.click(turnOn);

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({
          autoModelRouting: { enabled: true, candidateModels: [haiku.name, opus.name] },
        }),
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

    it('opens the TrueFoundry model screen when the catalog lists gateway accounts', async () => {
      renderAutoSettings({
        autoModelRouting: { status: 'not_supported' },
        manageProviders: true,
        catalog: [{ type: 'truefoundry', name: 'acct', models: [{ id: 'haiku', name: 'haiku' }] }],
        providers: [],
        configuration: { getConfiguration: async () => autoOn, updateConfiguration: vi.fn() },
      });

      expect(await screen.findByRole('button', { name: 'Add Models' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add Custom Provider' })).toBeNull();
    });

    it('does not open the standalone editor when the catalog fails to load', async () => {
      const server = createMockAgentUIServer({
        catalog: createMockCatalog({
          modelCatalog: {
            getModelProviderCatalog: async () => {
              throw new Error('Gateway catalog unavailable');
            },
            listModelProviders: async () => [builtInProvider],
            createModelProvider: vi.fn(),
            updateModelProvider: vi.fn(),
          },
        }),
      });

      render(
        <ServerProvider server={server}>
          <ModelSettings />
        </ServerProvider>,
      );

      expect(await screen.findByText('Gateway catalog unavailable')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add Custom Provider' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Add Models' })).toBeNull();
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
