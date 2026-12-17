// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type {
  AgentBuilderCapabilitiesResponse,
  ConfigurationServer,
  DecisionModelCatalogServer,
  UpdateTenantConfigurationRequest,
} from '@/server/types.js';

import { renderAutoSettings, type TestModel } from './modelSettingsHarness.js';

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
const platform: TestModel[] = [haiku, sonnet, opus, gemini, fable, other];
// Together these cover every Auto tier.
const covering = [haiku, sonnet, opus, gemini].map(model => model.name);

const configuration = ({
  allowed,
  candidates = [],
  enabled = true,
}: {
  allowed: string[];
  candidates?: string[];
  enabled?: boolean;
}) => ({
  webSearch: { enabled: true },
  memory: { enabled: true },
  allowedModels: allowed,
  autoModelRouting: { enabled, candidateModels: candidates },
});

/** Echoes a saved allowed list back, as the server does after a PATCH. */
const echoing = ({ candidates = [], enabled = true }: { candidates?: string[]; enabled?: boolean } = {}) =>
  vi.fn(async (request: UpdateTenantConfigurationRequest) =>
    configuration({
      allowed: request.allowedModels ?? [],
      candidates: request.autoModelRouting?.candidateModels ?? candidates,
      enabled: request.autoModelRouting?.enabled ?? enabled,
    }),
  );

type Config = ReturnType<typeof configuration>;

function renderTenant({
  config,
  updateConfiguration = echoing(),
  autoModelRouting = { status: 'enabled' },
  models = platform,
  decisionModelCatalog,
}: {
  config: Config;
  updateConfiguration?: ConfigurationServer['updateConfiguration'];
  autoModelRouting?: AgentBuilderCapabilitiesResponse['data']['autoModelRouting'];
  models?: TestModel[];
  decisionModelCatalog?: DecisionModelCatalogServer;
}) {
  return renderAutoSettings({
    autoModelRouting,
    models,
    manageProviders: false,
    ...(decisionModelCatalog === undefined ? {} : { decisionModelCatalog }),
    configuration: { getConfiguration: async () => config, updateConfiguration },
  });
}

const autoSwitch = () => screen.findByRole('switch', { name: 'Auto model routing' });

describe('TenantModelSettings (TrueFoundry mode)', () => {
  it('lists the allowed models grouped by provider and asks for the models the allowed list excludes', async () => {
    const { getModels, listModelProviders } = renderTenant({
      config: configuration({ allowed: ['acct/haiku', 'other/mini'], enabled: false }),
    });

    expect(await screen.findByRole('button', { name: 'Remove haiku' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove mini' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove sonnet' })).toBeNull();
    expect(screen.getByText('acct')).toBeInTheDocument();
    expect(screen.getByText('other')).toBeInTheDocument();
    expect(getModels).toHaveBeenCalledWith({ includeDisallowed: true });
    // The platform owns the providers, so no provider list is read.
    expect(listModelProviders).not.toHaveBeenCalled();
  });

  it('shows a skeleton while the settings load', async () => {
    let resolveConfiguration: (value: Config) => void = () => undefined;
    renderAutoSettings({
      autoModelRouting: { status: 'enabled' },
      models: platform,
      configuration: {
        getConfiguration: () =>
          new Promise<Config>(resolve => {
            resolveConfiguration = resolve;
          }),
        updateConfiguration: vi.fn(),
      },
    });

    expect(await screen.findByTestId('tenant-models-skeleton')).toBeInTheDocument();
    resolveConfiguration(configuration({ allowed: ['acct/haiku'], enabled: false }));
    expect(await screen.findByRole('button', { name: 'Remove haiku' })).toBeInTheDocument();
    expect(screen.queryByTestId('tenant-models-skeleton')).toBeNull();
  });

  it('prompts to add models when the allowed list is empty', async () => {
    renderTenant({ config: configuration({ allowed: [], enabled: false }) });

    expect(
      await screen.findByText('Every TrueFoundry model is available. Click Add Models to choose a subset.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Models' })).toBeEnabled();
  });

  it('locks the Auto switch while the allowed list is empty, since Auto has no models to choose from', async () => {
    renderTenant({ config: configuration({ allowed: [], enabled: false }) });

    expect(await screen.findByText('Add models to the allow-list before turning on Auto.')).toBeInTheDocument();
    expect(await autoSwitch()).toBeDisabled();
  });

  it('narrows the list with search and says when nothing matches', async () => {
    renderTenant({ config: configuration({ allowed: ['acct/haiku', 'acct/sonnet'], enabled: false }) });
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
      config: configuration({ allowed: ['acct/haiku', 'acct/gone'], candidates: [] }),
    });

    expect(await screen.findByText('Unavailable in TrueFoundry')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Use acct/gone in Auto' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Remove gone' })).toBeEnabled();
  });

  describe('Add Models', () => {
    const openPicker = async () => {
      const addModels = await screen.findByRole('button', { name: 'Add Models' });
      // The button is held while the settings load.
      await waitFor(() => expect(addModels).toBeEnabled());
      fireEvent.click(addModels);
      return screen.findByRole('listbox', { name: 'Models TrueForge can use' });
    };
    const dialog = () => screen.getByRole('dialog', { name: 'Add models' });
    const save = () => within(dialog()).getByRole('button', { name: 'Save' });
    const option = (id: string) => screen.getByRole('option', { name: id });

    it('lists every reachable model and holds Save until the selection changes', async () => {
      renderTenant({ config: configuration({ allowed: ['acct/haiku'], enabled: false }) });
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

    it('saves the whole chosen list, closes the picker and refreshes capabilities', async () => {
      const updateConfiguration = echoing({ enabled: false });
      const { getCapabilities } = renderTenant({
        config: configuration({ allowed: ['acct/haiku'], enabled: false }),
        updateConfiguration,
      });
      await openPicker();
      await waitFor(() => expect(getCapabilities).toHaveBeenCalled());
      const callsBeforeSave = getCapabilities.mock.calls.length;

      fireEvent.click(option('sonnet'));
      fireEvent.click(save());

      await waitFor(() =>
        expect(updateConfiguration).toHaveBeenCalledWith({ allowedModels: ['acct/haiku', 'acct/sonnet'] }),
      );
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add models' })).toBeNull());
      expect(await screen.findByRole('button', { name: 'Remove sonnet' })).toBeInTheDocument();
      await waitFor(() => expect(getCapabilities.mock.calls.length).toBeGreaterThan(callsBeforeSave));
    });

    it('warns and drops a saved model the platform no longer lists on save', async () => {
      const updateConfiguration = echoing({ enabled: false });
      renderTenant({
        config: configuration({ allowed: ['acct/gone'], enabled: false }),
        updateConfiguration,
      });
      await openPicker();

      expect(within(dialog()).getByText('1 unavailable model will be removed on save.')).toBeInTheDocument();
      fireEvent.click(option('haiku'));
      fireEvent.click(save());

      await waitFor(() => expect(updateConfiguration).toHaveBeenCalledWith({ allowedModels: ['acct/haiku'] }));
    });

    it('shows the refusal in the footer and keeps the picker open', async () => {
      const updateConfiguration = vi.fn(() => Promise.reject(new Error('Model acct/gone is not accessible')));
      renderTenant({
        config: configuration({ allowed: ['acct/haiku'], enabled: false }),
        updateConfiguration,
      });
      await openPicker();

      fireEvent.click(option('sonnet'));
      fireEvent.click(save());

      expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Model acct/gone is not accessible');
      expect(save()).toBeEnabled();
    });

    it('discards the draft when the picker is closed without saving', async () => {
      const updateConfiguration = echoing({ enabled: false });
      renderTenant({
        config: configuration({ allowed: ['acct/haiku'], enabled: false }),
        updateConfiguration,
      });
      await openPicker();

      fireEvent.click(option('sonnet'));
      fireEvent.keyDown(dialog(), { key: 'Escape' });
      fireEvent.keyUp(dialog(), { key: 'Escape' });
      dialog().dispatchEvent(new Event('cancel', { cancelable: true }));

      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(updateConfiguration).not.toHaveBeenCalled();
      await openPicker();
      expect(option('sonnet')).toHaveAttribute('aria-selected', 'false');
    });
  });

  describe('removing a model', () => {
    const confirm = () =>
      within(screen.getByRole('dialog', { name: 'Remove model from TrueForge?' })).getByRole('button', {
        name: 'Remove Model',
      });

    it('asks first, then saves the list without the model', async () => {
      const updateConfiguration = echoing({ enabled: false });
      renderTenant({
        config: configuration({ allowed: ['acct/haiku', 'acct/sonnet'], enabled: false }),
        updateConfiguration,
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      expect(await screen.findByText('Remove model from TrueForge?')).toBeInTheDocument();
      expect(screen.getByText(/will no longer be available in TrueForge/)).toBeInTheDocument();
      expect(updateConfiguration).not.toHaveBeenCalled();

      fireEvent.click(confirm());

      await waitFor(() => expect(updateConfiguration).toHaveBeenCalledWith({ allowedModels: ['acct/sonnet'] }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove haiku' })).toBeNull());
    });

    it('warns that removing the last model makes every TrueFoundry model available again', async () => {
      renderTenant({ config: configuration({ allowed: ['acct/haiku'], enabled: false }) });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));

      expect(await screen.findByText(/every TrueFoundry model becomes available again/)).toBeInTheDocument();
    });

    it('warns that a model Auto uses leaves Auto too, and shows the server’s refusal', async () => {
      const updateConfiguration = vi.fn(() =>
        Promise.reject(new Error('Auto routing needs at least 3 models after this change')),
      );
      renderTenant({
        config: configuration({ allowed: covering, candidates: covering }),
        updateConfiguration,
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      expect(await screen.findByText(/is used by Auto Routing/)).toBeInTheDocument();

      fireEvent.click(confirm());

      expect(await screen.findByText('Auto routing needs at least 3 models after this change')).toBeInTheDocument();
      expect(screen.getByText("Can't remove model from TrueForge")).toBeInTheDocument();
      expect(updateConfiguration).toHaveBeenCalledWith({
        allowedModels: ['acct/sonnet', 'acct/opus', 'acct/gemini'],
      });
    });

    it('closes the dialog without saving on Cancel', async () => {
      const updateConfiguration = echoing({ enabled: false });
      renderTenant({
        config: configuration({ allowed: ['acct/haiku', 'acct/sonnet'], enabled: false }),
        updateConfiguration,
      });

      fireEvent.click(await screen.findByRole('button', { name: 'Remove haiku' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByText('Remove model from TrueForge?')).toBeNull());
      expect(updateConfiguration).not.toHaveBeenCalled();
    });
  });

  describe('Auto routing on the same rows', () => {
    it('saves the candidate list when a Use-in-Auto switch flips', async () => {
      const updateConfiguration = echoing();
      renderTenant({
        config: configuration({ allowed: [...covering, 'acct/fable'], candidates: covering }),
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
        config: configuration({ allowed: [...covering, 'acct/fable'], candidates: covering }),
      });

      expect(await screen.findByRole('switch', { name: 'Use acct/fable in Auto' })).toBeDisabled();
      expect(screen.getByText('This model does not support tool calling.')).toBeInTheDocument();
    });

    it('shows no Auto controls while the tenant has Auto switched off', async () => {
      renderTenant({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        config: configuration({ allowed: covering, enabled: false }),
      });

      expect(await autoSwitch()).toHaveAttribute('aria-checked', 'false');
      expect(screen.queryByRole('switch', { name: 'Use acct/haiku in Auto' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Turn on Auto' })).toBeNull();
    });

    it('builds the first list as a draft and turns Auto on with it', async () => {
      const updateConfiguration = echoing({ enabled: false });
      renderTenant({
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        config: configuration({ allowed: covering, enabled: false }),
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
        autoModelRouting: { status: 'disabled', reason: 'Auto mode is turned off for this tenant.' },
        config: configuration({ allowed: covering, enabled: false }),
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
        config: configuration({ allowed: covering, candidates: covering }),
        decisionModelCatalog,
      });

      const decisionHeading = await screen.findByRole('heading', { name: 'Decision models' });
      const toggle = screen.getByRole('switch', { name: 'Auto model routing' });
      // The decision model's default is what unlocks the Auto switch, so it stays reachable in this mode.
      expect(toggle.compareDocumentPosition(decisionHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
  });
});
