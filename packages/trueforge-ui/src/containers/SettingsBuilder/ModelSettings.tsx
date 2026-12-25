'use client';

import { useCallback, useMemo, useRef, useState } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { Button } from '@/atoms/primitives/Button.js';
import ConfirmDeleteDialog from '@/atoms/primitives/ConfirmDeleteDialog.js';
import SearchInput from '@/atoms/primitives/SearchInput.js';
import AutoModelRoutingBanner from '@/containers/SettingsBuilder/AutoModelRoutingBanner.js';
import AutoTurnOnBar from '@/containers/SettingsBuilder/AutoTurnOnBar.js';
import { availableModelsByFullName, toProviderModelRow } from '@/containers/SettingsBuilder/configuredModelGroups.js';
import ConfiguredModelProviders, {
  type ConfiguredProviderGroup,
} from '@/containers/SettingsBuilder/ConfiguredModelProviders.js';
import type { ConfiguredModelRow } from '@/containers/SettingsBuilder/ConfiguredModelRows.js';
import ConfigureModelProviderForm, {
  type ModelProviderKeyDraft,
} from '@/containers/SettingsBuilder/ConfigureModelProviderForm.js';
import CustomModelProviderForm, {
  type CustomProviderDraft,
} from '@/containers/SettingsBuilder/CustomModelProviderForm.js';
import DecisionModelSetting from '@/containers/SettingsBuilder/DecisionModelSetting.js';
import { buildCreateModelProviderRequest } from '@/containers/SettingsBuilder/modelProviderRequest.js';
import {
  AvailableModelsToAdd,
  StandaloneProviderActions,
} from '@/containers/SettingsBuilder/StandaloneProviderParts.js';
import TenantModelSettings from '@/containers/SettingsBuilder/TenantModelSettings.js';
import { useAutoModelRouting } from '@/containers/SettingsBuilder/useAutoModelRouting.js';
import { useAutoSelection } from '@/containers/SettingsBuilder/useAutoSelection.js';
import { useDecisionModelServer } from '@/containers/SettingsBuilder/useDecisionModel.js';
import {
  useModelProviderCatalogQuery,
  useModelProvidersQuery,
} from '@/containers/SettingsBuilder/useModelProviderQueries.js';
import { useToasterOptional } from '@/containers/ToasterContainer.js';
import { Icon } from '@/icons/Icon.js';
import { useServerQueryClient } from '@/server/queryClient.js';
import { queryKeys } from '@/server/queryKeys.js';
import { isSettingsSectionEnabled } from '@/server/serverChrome.js';
import {
  useCatalogServer,
  useOptionalRefreshServerCapabilities,
  useServerCapabilities,
  useServerCapabilitiesSettled,
} from '@/server/ServerContext.js';
import type { ModelEntry, ModelProviderBase, ModelProviderCatalogEntry } from '@/server/types.js';
import { getErrorMessage } from '@/utils/getErrorMessage.js';

/** A provider drops every model it declares; a single model leaves the rest of the provider intact. */
type PendingRemoval =
  { kind: 'provider'; provider: ModelProviderBase } | { kind: 'model'; provider: ModelProviderBase; model: ModelEntry };

/** A provider must keep at least one model, so dropping the last one removes the provider itself. */
function removesLastModel(pending: PendingRemoval): boolean {
  return pending.kind === 'model' && pending.provider.models.length === 1;
}

function removalDescription(pending: PendingRemoval): string {
  if (pending.kind === 'provider') {
    return `“${pending.provider.name}” and all of its models will no longer be available to your agents.`;
  }
  if (removesLastModel(pending)) {
    return `“${pending.model.name}” is the only model left in ${pending.provider.name}, so the whole provider will be removed.`;
  }
  return `“${pending.model.name}” will no longer be available to your agents. The rest of ${pending.provider.name} stays configured.`;
}

function catalogBaseUrl(provider: ModelProviderCatalogEntry): string {
  if ('baseUrl' in provider && typeof provider.baseUrl === 'string') {
    return provider.baseUrl;
  }
  return '';
}

const NO_PROVIDERS: ModelProviderBase[] = [];
const NO_CATALOG: ModelProviderCatalogEntry[] = [];

const ModelSettings = () => {
  const { modelCatalog } = useCatalogServer();
  const capabilities = useServerCapabilities();
  const capabilitiesSettled = useServerCapabilitiesSettled();
  const refreshCapabilities = useOptionalRefreshServerCapabilities();
  const queryClient = useServerQueryClient();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const auto = useAutoModelRouting();
  const decisionModelServer = useDecisionModelServer();

  // Unsettled capabilities withhold the provider calls until the caller's role is known.
  const canManageProviders = capabilitiesSettled && capabilities?.settings?.modelProviders?.manageProviders !== false;
  // The switch writes tenant config, so it follows the caller's settings section like the provider controls.
  const showAutoMode =
    capabilities != null &&
    capabilities.autoModelRouting.status !== 'not_supported' &&
    isSettingsSectionEnabled({ settings: capabilities.settings, section: 'autoModelRouting' });

  // Only TrueFoundry mode has gateway accounts, in its picker catalog and in its saved providers.
  const catalogQuery = useModelProviderCatalogQuery({ enabled: canManageProviders });
  const providersQuery = useModelProvidersQuery({ enabled: canManageProviders });
  const configured = providersQuery.data ?? NO_PROVIDERS;
  const modelsByFullName = useMemo(() => availableModelsByFullName(configured), [configured]);
  const catalog = catalogQuery.data ?? NO_CATALOG;
  const loading = canManageProviders && providersQuery.isPending;
  // Without a loaded list every catalog provider would look unconfigured; a failed refetch keeps the last good list.
  const providersReady = providersQuery.data !== undefined;
  // Gateway catalogs list only accounts, so an empty refetch still means TrueFoundry mode. Standalone catalogs always
  // list the built-in providers, so mode cannot flip from the contents of a later fetch.
  const trueFoundryRef = useRef(false);
  if (catalogQuery.data?.some(entry => entry.type === 'truefoundry') === true) {
    trueFoundryRef.current = true;
  } else if (catalogQuery.data?.some(entry => entry.type !== 'truefoundry') === true) {
    trueFoundryRef.current = false;
  } else if (configured.some(provider => provider.type === 'truefoundry')) {
    // The gateway catalog can take seconds longer than the saved models, so they open the tenant page without it.
    trueFoundryRef.current = true;
  }
  const trueFoundryMode = trueFoundryRef.current;

  // Standalone Auto columns are shown only once the capability is on and the switch is on (or being turned on).
  const { columns: autoColumns, turnOn } = useAutoSelection({ auto, modelsByFullName, active: showAutoMode });

  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [editingCatalogType, setEditingCatalogType] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [customProviderOpen, setCustomProviderOpen] = useState(false);
  const [customProviderToEdit, setCustomProviderToEdit] = useState<ModelProviderBase | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<PendingRemoval | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const normalizedQuery = query.trim().toLowerCase();

  const configuredTypes = useMemo(() => new Set(configured.map(provider => provider.type)), [configured]);

  const matchingConfigured = useMemo(
    () =>
      configured.filter(
        provider =>
          provider.name?.toLowerCase().includes(normalizedQuery) ||
          provider.models.some(
            model =>
              model.name.toLowerCase().includes(normalizedQuery) || model.id.toLowerCase().includes(normalizedQuery),
          ),
      ),
    [configured, normalizedQuery],
  );

  const matchingAvailable = useMemo(
    () =>
      catalog.filter(
        provider =>
          provider.type !== 'custom' &&
          !configuredTypes.has(provider.type) &&
          (provider.name.toLowerCase().includes(normalizedQuery) ||
            provider.models.some(
              model =>
                model.name.toLowerCase().includes(normalizedQuery) || model.id.toLowerCase().includes(normalizedQuery),
            )),
      ),
    [catalog, configuredTypes, normalizedQuery],
  );

  const supportedReasoningEfforts = useMemo(() => {
    return catalog.find(provider => provider.type === 'custom')?.supportedReasoningEfforts;
  }, [catalog]);

  // Gateway accounts all share the `truefoundry` type, so they are told apart by name.
  const catalogModelsFor = useCallback(
    (provider: ModelProviderBase): ModelEntry[] =>
      catalog.find(
        entry => entry.type === provider.type && (provider.type !== 'truefoundry' || entry.name === provider.name),
      )?.models ?? [],
    [catalog],
  );

  const closeKeyEditor = () => {
    setEditingProviderId(null);
    setEditingCatalogType(null);
    setKeyError(null);
  };

  const handleEditProvider = (provider: ModelProviderBase) => {
    if (provider.type === 'custom') {
      closeKeyEditor();
      setFormError(null);
      setCustomProviderToEdit(provider);
      setCustomProviderOpen(true);
    } else {
      setKeyError(null);
      setEditingCatalogType(null);
      setEditingProviderId(provider.id);
    }
  };

  const runMutation = async (fn: () => Promise<void>, onError?: (error: unknown) => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      // Nothing here reads the model listing, so it is only marked stale for pickers to refetch on mount.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelProviders() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.catalog.models(), refetchType: 'none' }),
      ]);
      refreshCapabilities?.();
      closeKeyEditor();
    } catch (err) {
      if (onError) {
        onError(err);
      } else if (toaster == null) {
        setError(getErrorMessage(err, 'Request failed'));
      } else {
        toaster.showError(err);
      }
      throw err;
    } finally {
      setBusy(false);
    }
  };

  // The key/endpoint modal owns the draft and awaits these handlers: on failure runMutation
  // re-throws so the modal stays open and shows `keyError`; on success it closes the editor.
  const handleCreateFromCatalog = async (entry: ModelProviderCatalogEntry, draft: ModelProviderKeyDraft) => {
    setKeyError(null);
    await runMutation(
      async () => {
        await modelCatalog.createModelProvider(buildCreateModelProviderRequest({ entry, draft }));
      },
      err => setKeyError(getErrorMessage(err, 'Request failed')),
    );
    track(AnalyticsEvents.Settings.MODEL_PROVIDER_SAVED, { provider_name: entry.name, mode: 'create' });
  };

  const handleReplaceKey = async (provider: ModelProviderBase, draft: ModelProviderKeyDraft) => {
    setKeyError(null);
    await runMutation(
      async () => {
        await modelCatalog.updateModelProvider({
          id: provider.id,
          type: provider.type,
          name: provider.name,
          ...(draft.baseUrl ? { baseUrl: draft.baseUrl } : {}),
          // Empty key means "keep the existing one" for hosts that support it.
          apiKey: draft.apiKey,
          models: provider.models,
        });
      },
      err => setKeyError(getErrorMessage(err, 'Request failed')),
    );
    toaster?.showSuccess({ title: `${provider.name} updated` });
    track(AnalyticsEvents.Settings.MODEL_PROVIDER_SAVED, { provider_name: provider.name, mode: 'update' });
  };

  const closeRemoveDialog = () => {
    if (busy) return;
    setPendingRemoval(null);
    setRemoveError(null);
  };

  const updateModels = (
    { provider, models }: { provider: ModelProviderBase; models: ModelEntry[] },
    onError?: (error: unknown) => void,
  ) =>
    runMutation(async () => {
      // apiKey required on update; empty means "keep existing" for hosts that support it.
      await modelCatalog.updateModelProvider({
        id: provider.id,
        type: provider.type,
        name: provider.name,
        ...(provider.baseUrl ? { baseUrl: provider.baseUrl } : {}),
        apiKey: '',
        models,
      });
    }, onError);

  const handleConfirmRemoval = (pending: PendingRemoval) => {
    setRemoveError(null);
    const reportError = (err: unknown) => setRemoveError(getErrorMessage(err, 'Request failed'));

    let removal: Promise<void> | undefined;
    if (pending.kind === 'model' && !removesLastModel(pending)) {
      const { provider, model } = pending;
      const deleteModel = modelCatalog.deleteModel;
      removal =
        deleteModel === undefined
          ? updateModels({ provider, models: provider.models.filter(item => item.id !== model.id) }, reportError)
          : runMutation(() => deleteModel({ providerId: provider.id, modelName: model.name }), reportError);
    } else {
      const deleteModelProvider = modelCatalog.deleteModelProvider;
      if (deleteModelProvider !== undefined) {
        removal = runMutation(async () => {
          await deleteModelProvider({ id: pending.provider.id });
          track(AnalyticsEvents.Settings.MODEL_PROVIDER_DELETED, { provider_name: pending.provider.name });
        }, reportError);
      }
    }

    // Rejections keep the dialog open so it can show why the removal was refused.
    void removal?.then(() => setPendingRemoval(null)).catch(() => {});
  };

  const handleAddCustomProvider = async (draft: CustomProviderDraft) => {
    setFormError(null);
    await runMutation(
      async () => {
        await modelCatalog.createModelProvider({
          type: 'custom',
          name: draft.name,
          baseUrl: draft.baseUrl,
          apiKey: draft.apiKey,
          models: draft.models,
        });
      },
      err => setFormError(getErrorMessage(err, 'Request failed')),
    );
    setTimeout(() => {
      toaster?.showSuccess({ title: `${draft.name} added` });
      track(AnalyticsEvents.Settings.MODEL_PROVIDER_SAVED, { provider_name: draft.name, mode: 'create' });
    }, 0);
  };

  const handleUpdateCustomProvider = async (draft: CustomProviderDraft) => {
    if (!customProviderToEdit) return;

    const provider = customProviderToEdit;
    setFormError(null);
    await runMutation(
      async () => {
        await modelCatalog.updateModelProvider({
          id: provider.id,
          type: provider.type,
          name: provider.name,
          baseUrl: draft.baseUrl,
          apiKey: draft.apiKey,
          models: draft.models,
        });
      },
      err => setFormError(getErrorMessage(err, 'Request failed')),
    );
    setTimeout(() => {
      toaster?.showSuccess({
        title: 'Model provider updated',
        description: `${provider.name} was updated successfully.`,
      });
      track(AnalyticsEvents.Settings.MODEL_PROVIDER_SAVED, { provider_name: provider.name, mode: 'update' });
    }, 0);
  };

  const customProviderInitialValues = customProviderToEdit
    ? {
        name: customProviderToEdit.name,
        baseUrl: customProviderToEdit.baseUrl ?? '',
        models: customProviderToEdit.models,
      }
    : undefined;

  // The key/endpoint editor is a single centered modal driven by which entry is being edited.
  const editingProvider =
    editingProviderId != null ? (configured.find(item => item.id === editingProviderId) ?? null) : null;
  const editingCatalogEntry =
    editingCatalogType != null ? (catalog.find(item => item.type === editingCatalogType) ?? null) : null;
  const keyModalOpen = editingProvider != null || editingCatalogEntry != null;

  // An empty or failed catalog does not tell the mode, so wait for the saved providers too. Otherwise the standalone
  // editor or the catalog error would show until they arrive and switch the page.
  const modeUndecided = !trueFoundryMode && catalog.length === 0;
  if (canManageProviders && modeUndecided && (catalogQuery.isPending || providersQuery.isPending)) {
    return (
      <>
        <h3 className="text-xl font-semibold tracking-tight text-text-primary">Models</h3>
        <p className="py-8 text-center text-sm text-text-secondary">Loading…</p>
      </>
    );
  }
  // Only a failed first load blocks the page; a failed refetch keeps the last good catalog.
  if (canManageProviders && catalogQuery.isLoadingError && !trueFoundryMode) {
    return (
      <>
        <h3 className="text-xl font-semibold tracking-tight text-text-primary">Models</h3>
        <p className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
          {getErrorMessage(catalogQuery.error, 'Failed to load models')}
        </p>
      </>
    );
  }
  if (trueFoundryMode) {
    return <TenantModelSettings auto={auto} showAutoMode={showAutoMode} />;
  }

  const providersLoadError = providersQuery.isError
    ? getErrorMessage(providersQuery.error, 'Failed to load model providers')
    : null;
  const canDeleteProvider = modelCatalog.deleteModelProvider != null;

  const handleRemoveProvider = (provider: ModelProviderBase) => {
    setRemoveError(null);
    setPendingRemoval({ kind: 'provider', provider });
  };

  const handleRemoveModel = ({ group, row }: { group: ConfiguredProviderGroup; row: ConfiguredModelRow }) => {
    const provider = matchingConfigured.find(item => item.id === group.key);
    const model = provider?.models.find(item => item.id === row.key);
    if (provider === undefined || model === undefined) return;
    setRemoveError(null);
    setPendingRemoval({ kind: 'model', provider, model });
  };

  const handleAddModel = ({ provider, model }: { provider: ModelProviderBase; model: ModelEntry }) => {
    void updateModels({ provider, models: [...provider.models, model] }).catch(() => {});
  };

  const configuredGroups: ConfiguredProviderGroup[] = matchingConfigured.map(provider => {
    const configuredIds = new Set(provider.models.map(model => model.id));
    const availableModels = catalogModelsFor(provider).filter(model => !configuredIds.has(model.id));
    return {
      key: provider.id,
      name: provider.name,
      rows: provider.models.map(model =>
        toProviderModelRow({
          provider,
          model,
          removable: provider.models.length > 1 || canDeleteProvider,
        }),
      ),
      renderHeaderActions: ({ inAuto }) => (
        <StandaloneProviderActions
          provider={provider}
          inAuto={inAuto}
          canDeleteProvider={canDeleteProvider}
          busy={busy}
          onEdit={handleEditProvider}
          onRemove={handleRemoveProvider}
        />
      ),
      renderFooter: () => (
        <AvailableModelsToAdd provider={provider} models={availableModels} busy={busy} onAdd={handleAddModel} />
      ),
    };
  });

  return (
    <>
      <h3 className="text-xl font-semibold tracking-tight text-text-primary">Models</h3>
      {canManageProviders ? (
        <p className="mt-1 text-sm text-text-secondary">Connect providers and choose which models are available.</p>
      ) : null}

      {(error ?? providersLoadError) ? (
        <p className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
          {error ?? providersLoadError}
        </p>
      ) : null}

      {canManageProviders ? (
        <div className="mt-4 flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-w-0 flex-col gap-3">
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
              <div className="min-w-0 flex-1">
                <SearchInput query={query} setQuery={setQuery} placeholder="Search providers and models" />
              </div>
              <Button.Secondary
                type="button"
                className="shrink-0 sm:self-auto"
                onClick={() => {
                  setFormError(null);
                  setCustomProviderToEdit(null);
                  setCustomProviderOpen(true);
                }}
              >
                <Icon name="plus" size="1rem" className="mr-1" />
                Add Custom Provider
              </Button.Secondary>
            </div>

            {showAutoMode ? <AutoModelRoutingBanner auto={auto} /> : null}

            <div className="flex flex-col gap-2">
              {loading ? <p className="py-8 text-center text-sm text-text-secondary">Loading…</p> : null}

              {providersReady && matchingConfigured.length > 0 ? (
                <section aria-labelledby="configured-providers-heading">
                  <div
                    id="configured-providers-heading"
                    className="mb-2 text-[0.8125rem] font-semibold uppercase text-text-secondary"
                  >
                    Configured
                  </div>

                  <ConfiguredModelProviders
                    groups={configuredGroups}
                    busy={busy}
                    guardAutoRemoval
                    onRemoveModel={handleRemoveModel}
                    auto={autoColumns}
                  />
                </section>
              ) : null}

              {providersReady && matchingAvailable.length > 0 ? (
                <section aria-labelledby="available-providers-heading" className="mt-2">
                  <div
                    id="available-providers-heading"
                    className="mb-2 text-[0.8125rem] font-semibold uppercase text-text-secondary"
                  >
                    Available
                  </div>

                  <div className="overflow-hidden rounded-xl border border-border bg-card-bg">
                    {matchingAvailable.map(provider => {
                      return (
                        <article key={provider.type} className="border-b border-border p-3 last:border-b-0">
                          <header className="flex flex-col gap-3 sm:flex-row sm:items-center">
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <span
                                className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary-bg text-text-primary"
                                aria-hidden
                              >
                                <Icon name="cpu" className="size-4.5" />
                              </span>
                              <div className="min-w-0 flex-1 overflow-hidden">
                                <h5 className="truncate text-base font-medium text-text-primary">{provider.name}</h5>
                                <p className="truncate text-sm text-text-secondary">
                                  {provider.models.map(model => model.name).join(' · ')}
                                </p>
                              </div>
                            </div>
                            <Button.Secondary
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setKeyError(null);
                                setEditingProviderId(null);
                                setEditingCatalogType(provider.type);
                              }}
                            >
                              <Icon name="wrench" className="size-4" />
                              Configure
                            </Button.Secondary>
                          </header>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {providersReady && matchingConfigured.length === 0 && matchingAvailable.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-border p-8 text-center text-sm text-text-secondary">
                  {normalizedQuery ? `No providers match “${query.trim()}”.` : 'No model providers yet.'}
                </div>
              ) : null}
            </div>

            {decisionModelServer ? <DecisionModelSetting server={decisionModelServer} /> : null}

            {pendingRemoval ? (
              <ConfirmDeleteDialog
                title={
                  pendingRemoval.kind === 'model' && !removesLastModel(pendingRemoval)
                    ? 'Remove model?'
                    : 'Remove provider?'
                }
                description={removalDescription(pendingRemoval)}
                busy={busy}
                error={removeError}
                onCancel={closeRemoveDialog}
                onConfirm={() => {
                  handleConfirmRemoval(pendingRemoval);
                }}
              />
            ) : null}

            <ConfigureModelProviderForm
              open={keyModalOpen}
              onOpenChange={open => {
                if (!open) closeKeyEditor();
              }}
              onSave={draft => {
                if (editingProvider) return handleReplaceKey(editingProvider, draft);
                if (editingCatalogEntry) return handleCreateFromCatalog(editingCatalogEntry, draft);
              }}
              title={editingProvider ? 'Edit Provider Details' : 'Configure Provider Details'}
              initialBaseUrl={
                editingProvider
                  ? (editingProvider.baseUrl ?? '')
                  : editingCatalogEntry
                    ? catalogBaseUrl(editingCatalogEntry)
                    : ''
              }
              requireApiKey={editingProvider == null}
              submitLabel={editingProvider ? 'Save' : 'Create'}
              busy={busy}
              error={keyError}
            />

            <CustomModelProviderForm
              key={customProviderToEdit?.id ?? 'add-custom-provider'}
              open={customProviderOpen}
              onOpenChange={open => {
                setCustomProviderOpen(open);
                if (!open) {
                  setFormError(null);
                  setCustomProviderToEdit(null);
                }
              }}
              isEditMode={customProviderToEdit !== null}
              initialValues={customProviderInitialValues}
              onSubmit={customProviderToEdit ? handleUpdateCustomProvider : handleAddCustomProvider}
              reasoningEffortOptions={supportedReasoningEfforts}
              busy={busy}
              error={formError}
            />
          </div>

          {turnOn === null ? null : <AutoTurnOnBar turnOn={turnOn} />}
        </div>
      ) : null}
    </>
  );
};

export default ModelSettings;
