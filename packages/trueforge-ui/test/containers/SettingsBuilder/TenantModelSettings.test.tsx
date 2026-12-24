// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type {
  AgentBuilderCapabilitiesResponse,
  ConfigurationServer,
  DecisionModelCatalogServer,
  ModelEntry,
  ModelProviderBase,
  UpdateTenantConfigurationRequest,
} from '@/server/types.js';

import {
  catalogFromModels,
  providersFromSelection,
  renderAutoSettings,
  type TestModel,
} from './modelSettingsHarness.js';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});

const haiku = { name: 'acct/haiku', categories: ['basic', 'standard'] } satisfies TestModel;
const sonnet = { name: 'acct/sonnet', categories: ['standard', 'advanced'] } satisfies TestModel;
const opus = { name: 'acct/opus', categories: ['advanced', 'frontier'] } satisfies TestModel;
const gemini = { name: 'acct/gemini', categories: ['standard'] } satisfies TestModel;
const fable = { name: 'acct/fable', unsupportedReason: 'This model does not support tool calling.' };
const other = { name: 'other/mini', categories: ['basic'] } satisfies TestModel;
const gone = { name: 'acct/gone', available: false } satisfies TestModel;
const platform: TestModel[] = [haiku, sonnet, opus, gemini, fable, other];
const covering = [haiku, sonnet, opus, gemini].map(model => model.name);

const configuration = ({
  candidates = [],
  enabled = true,
}: {
  candidates?: string[];
  enabled?: boolean;
} = {}) => ({
  webSearch: { enabled: true },
  memory: { enabled: true },
  autoModelRouting: { enabled, candidateModels: candidates },
});

const echoing = ({ candidates = [], enabled = true }: { candidates?: string[]; enabled?: boolean } = {}) =>
  vi.fn(async (request: UpdateTenantConfigurationRequest) =>
    configuration({
      candidates: request.autoModelRouting?.candidateModels ?? candidates,
      enabled: request.autoModelRouting?.enabled ?? enabled,
    }),
  );

type Config = ReturnType<typeof configuration>;

function renderTenant({
  selected,
  config = configuration({ enabled: false }),
  updateConfiguration = echoing({ enabled: false }),
  autoModelRouting = { status: 'enabled' },
  models = platform,
  decisionModelCatalog,
  failWrite,
}: {
  selected: string[];
  config?: Config;
  updateConfiguration?: ConfigurationServer['updateConfiguration'];
  autoModelRouting?: AgentBuilderCapabilitiesResponse['data']['autoModelRouting'];
  models?: TestModel[];
  decisionModelCatalog?: DecisionModelCatalogServer;
  failWrite?: Error;
}) {
  const catalogModels = [...models, ...(selected.some(name => name.endsWith('/gone')) ? [gone] : [])];
  let rows = providersFromSelection({ selected, catalog: catalogModels });
  const catalog = catalogFromModels(catalogModels);

  const persist = (next: ModelProviderBase[]) => {
    rows = next;
  };

  const replaceModelProviders = vi.fn(
    async ({ providers }: { providers: { type: string; name: string; apiKey: string; models: ModelEntry[] }[] }) => {
      if (failWrite) throw failWrite;
      persist(providers.map(({ type, name, models: saved }) => ({ id: name, type, name, models: saved })));
      return rows;
    },
  );
  const deleteModel = vi.fn(async ({ providerId, modelName }: { providerId: string; modelName: string }) => {
    if (failWrite) throw failWrite;
    persist(
      rows.map(row =>
        row.id === providerId ? { ...row, models: row.models.filter(model => model.name !== modelName) } : row,
      ),
    );
  });
  const deleteModelProvider = vi.fn(async ({ id }: { id: string }) => {
    if (failWrite) throw failWrite;
    persist(rows.filter(row => row.id !== id));
  });

  const rendered = renderAutoSettings({
    autoModelRouting,
    manageProviders: true,
    catalog,
    providers: rows,
    replaceModelProviders,
    deleteModel,
    deleteModelProvider,
    ...(decisionModelCatalog === undefined ? {} : { decisionModelCatalog }),
    configuration: { getConfiguration: async () => config, updateConfiguration },
  });

  // After a write the list query refetches; point the mock at the mutated rows.
  rendered.listModelProviders.mockImplementation(async () => rows);

  return { ...rendered, replaceModelProviders, deleteModel, deleteModelProvider, updateConfiguration };
}

const autoSwitch = () => screen.findByRole('switch', { name: 'Auto model routing' });

describe('TenantModelSettings (TrueFoundry mode)', () => {
  it('lists the selected models grouped by gateway account', async () => {
    const { getModels, listModelProviders } = renderTenant({ selected: ['acct/haiku', 'other/mini'] });

    expect(await screen.findByRole('button', { name: 'Remove haiku' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove mini' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove sonnet' })).toBeNull();
    expect(screen.getByText('acct')).toBeInTheDocument();
    expect(screen.getByText('other')).toBeInTheDocument();
    expect(getModels).not.toHaveBeenCalled();
    expect(listModelProviders).toHaveBeenCalled();
  });

  it('shows a skeleton while the settings load', async () => {
    let resolveList: (value: ModelProviderBase[]) => void = () => undefined;
    renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      catalog: catalogFromModels(platform),
      listModelProviders: () =>
        new Promise<ModelProviderBase[]>(resolve => {
          resolveList = resolve;
        }),
      configuration: { getConfiguration: async () => configuration({ enabled: false }), updateConfiguration: vi.fn() },
    });

    expect(await screen.findByTestId('tenant-models-skeleton')).toBeInTheDocument();
    resolveList(providersFromSelection({ selected: ['acct/haiku'], catalog: platform }));
    expect(await screen.findByRole('button', { name: 'Remove haiku' })).toBeInTheDocument();
    expect(screen.queryByTestId('tenant-models-skeleton')).toBeNull();
  });

  describe('while the gateway catalog is still loading', () => {
    /** Holds the catalog request open until `resolveCatalog` or `rejectCatalog` is called. */
    function renderWithSlowCatalog(input: Parameters<typeof renderTenant>[0]) {
      let resolveCatalog: () => void = () => undefined;
      let rejectCatalog: (error: Error) => void = () => undefined;
      const rendered = renderTenant(input);
      rendered.getModelProviderCatalog.mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            resolveCatalog = () => resolve(catalogFromModels(platform));
            rejectCatalog = reject;
          }),
      );
      return {
        ...rendered,
        resolveCatalog: () => resolveCatalog(),
        rejectCatalog: (error: Error) => rejectCatalog(error),
      };
    }

    it('shows the saved models and holds Add Models until the catalog arrives', async () => {
      const { resolveCatalog } = renderWithSlowCatalog({ selected: ['acct/haiku'], config: configuration() });

      expect(await screen.findByRole('button', { name: 'Remove haiku' })).toBeEnabled();
      expect(await screen.findByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeEnabled();
      const addModels = screen.getByRole('button', { name: 'Add Models' });
      expect(addModels).toBeDisabled();
      expect(addModels).toHaveAttribute('aria-busy', 'true');

      resolveCatalog();
      await waitFor(() => expect(addModels).toBeEnabled());
      fireEvent.click(addModels);
      expect(await screen.findByRole('option', { name: 'haiku' })).toHaveAttribute('aria-selected', 'true');
    });

    it('removes a saved model without waiting for the catalog', async () => {
      const { deleteModel } = renderWithSlowCatalog({ selected: ['acct/haiku', 'acct/sonnet'] });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Remove Model' }));

      await waitFor(() => expect(deleteModel).toHaveBeenCalledWith({ providerId: 'acct', modelName: 'haiku' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove haiku' })).toBeNull());
      expect(screen.getByRole('button', { name: 'Remove sonnet' })).toBeInTheDocument();
    });

    it('waits for the catalog after the last saved model is removed', async () => {
      const { resolveCatalog } = renderWithSlowCatalog({ selected: ['acct/haiku'] });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Remove Model' }));

      expect(await screen.findByTestId('tenant-models-skeleton')).toBeInTheDocument();
      resolveCatalog();
      expect(await screen.findByText(/Every TrueFoundry model is available/)).toBeInTheDocument();
    });

    it('keeps the saved models and the picker closed when the catalog fails', async () => {
      const { rejectCatalog } = renderWithSlowCatalog({ selected: ['acct/haiku'] });
      await screen.findByRole('button', { name: 'Remove haiku' });

      rejectCatalog(new Error('Gateway catalog unavailable'));

      expect(await screen.findByText('Gateway catalog unavailable')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove haiku' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add Models' })).toBeDisabled();
    });
  });

  it.each([
    { outcome: 'is empty', loadCatalog: async () => [] },
    {
      outcome: 'fails',
      loadCatalog: async () => {
        throw new Error('Gateway catalog unavailable');
      },
    },
  ])('keeps loading until the saved models arrive when the catalog $outcome first', async ({ loadCatalog }) => {
    let resolveList: (value: ModelProviderBase[]) => void = () => undefined;
    const { getModelProviderCatalog } = renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      listModelProviders: () =>
        new Promise<ModelProviderBase[]>(resolve => {
          resolveList = resolve;
        }),
      configuration: { getConfiguration: async () => configuration({ enabled: false }), updateConfiguration: vi.fn() },
    });
    getModelProviderCatalog.mockImplementation(loadCatalog);

    await waitFor(() => expect(getModelProviderCatalog).toHaveBeenCalled());
    // Let the settled catalog render before checking that it did not decide the page.
    await act(() => new Promise(resolve => setTimeout(resolve, 50)));
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Custom Provider' })).toBeNull();
    expect(screen.queryByText('Gateway catalog unavailable')).toBeNull();

    resolveList(providersFromSelection({ selected: ['acct/haiku'], catalog: platform }));
    expect(await screen.findByRole('button', { name: 'Remove haiku' })).toBeInTheDocument();
  });

  it('prompts to add models when nothing is selected', async () => {
    renderTenant({ selected: [] });

    expect(
      await screen.findByText('Every TrueFoundry model is available. Click Add Models to choose a subset.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Models' })).toBeEnabled();
  });

  it('lets Auto turn on from every gateway model when nothing is selected', async () => {
    const updateConfiguration = echoing({ enabled: false });
    renderTenant({
      selected: [],
      autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
      config: configuration({ enabled: false }),
      updateConfiguration,
    });

    expect(await autoSwitch()).toBeEnabled();
    expect(screen.queryByText('Add models to the allow-list before turning on Auto.')).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeNull();

    (await autoSwitch()).click();

    expect(await screen.findByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeEnabled();
    expect(screen.getByRole('switch', { name: 'Use other/mini in Auto' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Remove haiku' })).toBeNull();

    for (const name of covering) fireEvent.click(screen.getByRole('switch', { name: `Use ${name} in Auto` }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn on Auto' }));

    await waitFor(() =>
      expect(updateConfiguration).toHaveBeenCalledWith({
        autoModelRouting: { enabled: true, candidateModels: covering },
      }),
    );
  });

  it('keeps a model load error visible when Auto also failed', async () => {
    renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      catalog: catalogFromModels(platform),
      listModelProviders: async () => {
        throw new Error('Could not load the saved models');
      },
      configuration: {
        getConfiguration: async () => {
          throw new Error('Could not load Auto settings');
        },
        updateConfiguration: vi.fn(),
      },
    });

    expect(await screen.findByText('Could not load Auto settings')).toBeInTheDocument();
    expect(await screen.findByText('Could not load the saved models')).toBeInTheDocument();
  });

  it('narrows the list with search and says when nothing matches', async () => {
    renderTenant({ selected: ['acct/haiku', 'acct/sonnet'] });
    await screen.findByRole('button', { name: 'Remove haiku' });

    const search = screen.getByPlaceholderText('Search models');
    fireEvent.change(search, { target: { value: 'son' } });
    expect(screen.queryByRole('button', { name: 'Remove haiku' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove sonnet' })).toBeInTheDocument();

    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(await screen.findByText('No models match “zzz”.')).toBeInTheDocument();
  });

  it('flags a saved model the platform no longer lists, locks its Auto switch, and still lets it be removed', async () => {
    renderTenant({
      selected: ['acct/haiku', 'acct/gone'],
      config: configuration({ candidates: [] }),
    });

    expect(await screen.findByText('Unavailable in TrueFoundry')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Use acct/gone in Auto' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Remove gone' })).toBeEnabled();
  });

  describe('Add Models', () => {
    const openPicker = async () => {
      const addModels = await screen.findByRole('button', { name: 'Add Models' });
      await waitFor(() => expect(addModels).toBeEnabled());
      fireEvent.click(addModels);
      return screen.findByRole('listbox', { name: 'Models TrueForge can use' });
    };
    const dialog = () => screen.getByRole('dialog', { name: 'Add models' });
    const save = () => within(dialog()).getByRole('button', { name: 'Save' });
    const option = (id: string) => screen.getByRole('option', { name: id });

    it('lists every gateway model and holds Save until the selection changes', async () => {
      renderTenant({ selected: ['acct/haiku'] });
      await openPicker();

      expect(option('haiku')).toHaveAttribute('aria-selected', 'true');
      expect(option('sonnet')).toHaveAttribute('aria-selected', 'false');
      expect(within(dialog()).getByText('1 selected')).toBeInTheDocument();
      expect(save()).toBeDisabled();

      fireEvent.click(option('sonnet'));
      expect(save()).toBeEnabled();
      fireEvent.click(option('sonnet'));
      expect(save()).toBeDisabled();
    });

    it('saves the complete list in one call, closes the picker and refreshes capabilities', async () => {
      const { getCapabilities, listModelProviders, replaceModelProviders } = renderTenant({ selected: ['acct/haiku'] });
      await openPicker();
      const listCallsBeforeSave = listModelProviders.mock.calls.length;
      await waitFor(() => expect(getCapabilities).toHaveBeenCalled());
      const callsBeforeSave = getCapabilities.mock.calls.length;

      fireEvent.click(option('sonnet'));
      fireEvent.click(save());

      await waitFor(() => expect(replaceModelProviders).toHaveBeenCalled());
      expect(
        replaceModelProviders.mock.calls[0]?.[0].providers.flatMap(row => row.models.map(model => model.name)).sort(),
      ).toEqual(['haiku', 'sonnet']);
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add models' })).toBeNull());
      expect(await screen.findByRole('button', { name: 'Remove sonnet' })).toBeInTheDocument();
      await waitFor(() => expect(getCapabilities.mock.calls.length).toBeGreaterThan(callsBeforeSave));
      // The save returns the list, so the slow gateway-backed read is not repeated.
      expect(listModelProviders).toHaveBeenCalledTimes(listCallsBeforeSave);
    });

    it('saves every account in one call when models from a second account are added', async () => {
      const { replaceModelProviders } = renderTenant({ selected: ['acct/haiku'] });
      await openPicker();

      fireEvent.click(screen.getByRole('tab', { name: /other/ }));
      fireEvent.click(option('mini'));
      fireEvent.click(save());

      await waitFor(() => expect(replaceModelProviders).toHaveBeenCalledTimes(1));
      expect(replaceModelProviders.mock.calls[0]?.[0]).toMatchObject({
        providers: [
          { type: 'truefoundry', name: 'acct', models: [{ name: 'haiku' }] },
          { type: 'truefoundry', name: 'other', models: [{ name: 'mini' }] },
        ],
      });
      expect(await screen.findByRole('button', { name: 'Remove mini' })).toBeInTheDocument();
    });

    it('asks before saving an empty selection that would make every gateway model available', async () => {
      const { replaceModelProviders, deleteModelProvider } = renderTenant({ selected: ['acct/haiku'] });
      await openPicker();

      fireEvent.click(option('haiku'));
      fireEvent.click(save());

      expect(await screen.findByText('Remove the model allow-list?')).toBeInTheDocument();
      expect(screen.getByText(/every TrueFoundry model becomes available again/)).toBeInTheDocument();
      expect(replaceModelProviders).not.toHaveBeenCalled();
      expect(deleteModelProvider).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByText('Remove the model allow-list?')).toBeNull());
      expect(deleteModelProvider).not.toHaveBeenCalled();

      fireEvent.click(save());
      fireEvent.click(await screen.findByRole('button', { name: 'Clear allow-list' }));

      await waitFor(() => expect(deleteModelProvider).toHaveBeenCalledWith({ id: 'acct' }));
    });

    it('asks before saving when every saved model is unavailable', async () => {
      const { deleteModelProvider } = renderTenant({ selected: ['acct/gone'] });
      await openPicker();

      expect(within(dialog()).getByText('0 selected')).toBeInTheDocument();
      expect(save()).toBeEnabled();
      fireEvent.click(save());

      expect(await screen.findByText('Remove the model allow-list?')).toBeInTheDocument();
      expect(deleteModelProvider).not.toHaveBeenCalled();
    });

    it('warns and drops a saved model the platform no longer lists on save', async () => {
      const { replaceModelProviders } = renderTenant({ selected: ['acct/gone'] });
      await openPicker();

      expect(within(dialog()).getByText('1 unavailable model will be removed on save.')).toBeInTheDocument();
      fireEvent.click(option('haiku'));
      fireEvent.click(save());

      await waitFor(() => expect(replaceModelProviders).toHaveBeenCalled());
      expect(
        replaceModelProviders.mock.calls[0]?.[0].providers.flatMap(row => row.models.map(model => model.name)),
      ).toEqual(['haiku']);
    });

    it('shows the refusal in the footer and keeps the picker open', async () => {
      renderTenant({
        selected: ['acct/haiku'],
        failWrite: new Error('Model acct/gone is not accessible'),
      });
      await openPicker();

      fireEvent.click(option('sonnet'));
      fireEvent.click(save());

      expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Model acct/gone is not accessible');
      expect(save()).toBeEnabled();
    });

    it('discards the draft when the picker is closed without saving', async () => {
      const { replaceModelProviders } = renderTenant({ selected: ['acct/haiku'] });
      await openPicker();

      fireEvent.click(option('sonnet'));
      fireEvent.keyDown(dialog(), { key: 'Escape' });
      fireEvent.keyUp(dialog(), { key: 'Escape' });
      dialog().dispatchEvent(new Event('cancel', { cancelable: true }));

      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(replaceModelProviders).not.toHaveBeenCalled();
      await openPicker();
      expect(option('sonnet')).toHaveAttribute('aria-selected', 'false');
    });
  });

  describe('removing a model', () => {
    const confirm = () =>
      within(screen.getByRole('dialog', { name: 'Remove model from TrueForge?' })).getByRole('button', {
        name: 'Remove Model',
      });

    it('asks first, then deletes just that model without listing providers again', async () => {
      const { deleteModel, listModelProviders, replaceModelProviders } = renderTenant({
        selected: ['acct/haiku', 'acct/sonnet'],
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      const listCallsBeforeDelete = listModelProviders.mock.calls.length;
      expect(await screen.findByText('Remove model from TrueForge?')).toBeInTheDocument();
      expect(screen.getByText(/will no longer be available in TrueForge/)).toBeInTheDocument();
      expect(deleteModel).not.toHaveBeenCalled();

      fireEvent.click(confirm());

      await waitFor(() => expect(deleteModel).toHaveBeenCalled());
      expect(deleteModel).toHaveBeenCalledWith({ providerId: 'acct', modelName: 'haiku' });
      expect(replaceModelProviders).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove haiku' })).toBeNull());
      expect(screen.getByRole('button', { name: 'Remove sonnet' })).toBeInTheDocument();
      expect(listModelProviders).toHaveBeenCalledTimes(listCallsBeforeDelete);
    });

    it('deletes the account row when its last model is removed', async () => {
      const { deleteModelProvider, listModelProviders } = renderTenant({ selected: ['acct/haiku'] });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      const listCallsBeforeDelete = listModelProviders.mock.calls.length;
      expect(await screen.findByText(/every TrueFoundry model becomes available again/)).toBeInTheDocument();
      fireEvent.click(confirm());

      await waitFor(() => expect(deleteModelProvider).toHaveBeenCalledWith({ id: 'acct' }));
      expect(await screen.findByText(/Every TrueFoundry model is available/)).toBeInTheDocument();
      expect(listModelProviders).toHaveBeenCalledTimes(listCallsBeforeDelete);
    });

    it('reloads the gateway catalog when clearing the selection makes the page list it', async () => {
      const { getModelProviderCatalog } = renderTenant({ selected: ['acct/haiku'], config: configuration() });
      const removeHaiku = await screen.findByRole('button', { name: 'Remove haiku' });
      expect(getModelProviderCatalog).toHaveBeenCalledTimes(1);
      getModelProviderCatalog.mockResolvedValue(
        catalogFromModels([...platform, { name: 'acct/fresh', categories: ['basic'] }]),
      );

      fireEvent.click(removeHaiku);
      fireEvent.click(confirm());

      expect(await screen.findByRole('switch', { name: 'Use acct/fresh in Auto' })).toBeEnabled();
      expect(getModelProviderCatalog).toHaveBeenCalledTimes(2);
    });

    it('keeps listing the last good catalog when that reload fails', async () => {
      const { getModelProviderCatalog } = renderTenant({ selected: ['acct/haiku'], config: configuration() });
      const removeHaiku = await screen.findByRole('button', { name: 'Remove haiku' });
      getModelProviderCatalog.mockRejectedValue(new Error('Gateway catalog unavailable'));

      fireEvent.click(removeHaiku);
      fireEvent.click(confirm());

      expect(await screen.findByText('Gateway catalog unavailable')).toBeInTheDocument();
      expect(await screen.findByRole('switch', { name: 'Use acct/sonnet in Auto' })).toBeEnabled();
    });

    it('leaves the gateway catalog cached when models stay selected', async () => {
      const { deleteModel, getModelProviderCatalog } = renderTenant({ selected: ['acct/haiku', 'acct/sonnet'] });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      fireEvent.click(confirm());

      await waitFor(() => expect(deleteModel).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove haiku' })).toBeNull());
      expect(getModelProviderCatalog).toHaveBeenCalledTimes(1);
    });

    it('says the last selected model leaves Auto but stays available', async () => {
      renderTenant({ selected: ['acct/haiku'], config: configuration({ candidates: ['acct/haiku'] }) });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));

      expect(
        await screen.findByText(
          /every TrueFoundry model becomes available again\. It is also removed from Auto Routing/,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/will no longer be available/)).toBeNull();
    });

    it('warns that a model Auto uses leaves Auto too, and shows the server’s refusal', async () => {
      renderTenant({
        selected: covering,
        config: configuration({ candidates: covering }),
        failWrite: new Error('Auto routing needs a model in every tier after this change'),
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      expect(await screen.findByText(/is used by Auto Routing/)).toBeInTheDocument();

      fireEvent.click(confirm());

      expect(await screen.findByText('Auto routing needs a model in every tier after this change')).toBeInTheDocument();
      expect(screen.getByText("Can't remove model from TrueForge")).toBeInTheDocument();
    });

    it('closes the dialog without saving on Cancel', async () => {
      const { deleteModel } = renderTenant({ selected: ['acct/haiku', 'acct/sonnet'] });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByText('Remove model from TrueForge?')).toBeNull());
      expect(deleteModel).not.toHaveBeenCalled();
    });
  });

  describe('Auto routing on the same rows', () => {
    it('holds Use-in-Auto while the allow-list save is in flight', async () => {
      const updateConfiguration = echoing();
      const { deleteModel, getModels } = renderTenant({
        selected: covering,
        config: configuration({ candidates: covering }),
        updateConfiguration,
      });

      let release: () => void = () => undefined;
      deleteModel.mockImplementation(
        () =>
          new Promise<void>(resolve => {
            release = resolve;
          }),
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Remove gemini' }));
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Remove model from TrueForge?' })).getByRole('button', {
          name: 'Remove Model',
        }),
      );

      await waitFor(() => expect(deleteModel).toHaveBeenCalled());
      expect(screen.getByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeDisabled();
      fireEvent.click(screen.getByRole('switch', { name: 'Use acct/haiku in Auto' }));
      expect(updateConfiguration).not.toHaveBeenCalled();

      release();
      await waitFor(() => expect(screen.getByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeEnabled());
      expect(getModels).not.toHaveBeenCalled();
    });

    it('saves the candidate list when a Use-in-Auto switch flips', async () => {
      const updateConfiguration = echoing();
      renderTenant({
        selected: [...covering, 'acct/fable'],
        config: configuration({ candidates: covering }),
        updateConfiguration,
      });

      fireEvent.click(await screen.findByRole('switch', { name: 'Use acct/gemini in Auto' }));

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({
          autoModelRouting: { candidateModels: ['acct/haiku', 'acct/sonnet', 'acct/opus'] },
        }),
      );
    });

    it('disables the switch for a model Auto cannot route to and shows its reason', async () => {
      renderTenant({
        selected: [...covering, 'acct/fable'],
        config: configuration({ candidates: covering }),
      });

      expect(await screen.findByRole('switch', { name: 'Use acct/fable in Auto' })).toBeDisabled();
      expect(screen.getByText('This model does not support tool calling.')).toBeInTheDocument();
    });

    it('shows no Auto controls while the tenant has Auto switched off', async () => {
      renderTenant({
        selected: covering,
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        config: configuration({ enabled: false }),
      });

      expect(await autoSwitch()).toHaveAttribute('aria-checked', 'false');
      expect(screen.queryByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Turn on Auto' })).toBeNull();
    });

    it('builds the first list as a draft and turns Auto on with it', async () => {
      const updateConfiguration = echoing({ enabled: false });
      renderTenant({
        selected: covering,
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        config: configuration({ enabled: false }),
        updateConfiguration,
      });

      (await autoSwitch()).click();

      expect(await screen.findByText('0 of 10 selected')).toBeInTheDocument();
      const turnOn = screen.getByRole('button', { name: 'Turn on Auto' });
      expect(turnOn).toBeDisabled();
      expect(updateConfiguration).not.toHaveBeenCalled();

      for (const name of covering) fireEvent.click(screen.getByRole('switch', { name: `Use ${name} in Auto` }));
      expect(screen.getByText('4 of 10 selected')).toBeInTheDocument();
      expect(turnOn).toBeEnabled();
      fireEvent.click(turnOn);

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({
          autoModelRouting: { enabled: true, candidateModels: covering },
        }),
      );
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Turn on Auto' })).toBeNull());
    });

    it('discards the draft when the switch is flipped back off', async () => {
      const updateConfiguration = echoing({ enabled: false });
      renderTenant({
        selected: covering,
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        config: configuration({ enabled: false }),
        updateConfiguration,
      });

      (await autoSwitch()).click();
      fireEvent.click(await screen.findByRole('switch', { name: 'Use acct/haiku in Auto' }));
      screen.getByRole('switch', { name: 'Auto model routing' }).click();

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Turn on Auto' })).toBeNull());
      expect(updateConfiguration).not.toHaveBeenCalled();
    });

    it('keeps the decision model controls on the page, below the models', async () => {
      const decisionModelCatalog: DecisionModelCatalogServer = {
        getDecisionModelCatalog: async () => [],
        listDecisionModels: async () => [],
        createDecisionModel: vi.fn(),
        updateDecisionModel: vi.fn(),
        setDefaultDecisionModel: vi.fn(),
        deleteDecisionModel: vi.fn(),
      };
      renderTenant({
        selected: covering,
        config: configuration({ candidates: covering }),
        decisionModelCatalog,
      });

      const decisionHeading = await screen.findByRole('heading', { name: 'Decision models' });
      const toggle = screen.getByRole('switch', { name: 'Auto model routing' });
      expect(toggle.compareDocumentPosition(decisionHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });
});
