'use client';

import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { MAX_AUTO_CANDIDATE_MODELS, MIN_AUTO_CANDIDATE_MODELS } from '@/atoms/draft/autoModel.js';
import { cn } from '@/atoms/lib/cn.js';
import { Button } from '@/atoms/primitives/Button.js';
import { CatalogLogo } from '@/atoms/primitives/CatalogLogo.js';
import ConfirmDeleteDialog from '@/atoms/primitives/ConfirmDeleteDialog.js';
import SearchInput from '@/atoms/primitives/SearchInput.js';
import { Skeleton } from '@/atoms/primitives/Skeleton.js';
import { Spinner } from '@/atoms/primitives/Spinner.js';
import { Switch } from '@/atoms/primitives/Switch.js';
import AutoModeSetting from '@/containers/SettingsBuilder/AutoModeSetting.js';
import {
  canSaveSelection,
  describeSelection,
  tierCoverageCounts,
  uncoveredTiers,
} from '@/containers/SettingsBuilder/autoRoutingTiers.js';
import ConfiguredModelProviders, {
  type AutoColumnState,
} from '@/containers/SettingsBuilder/ConfiguredModelProviders.js';
import ConfigureModelProviderForm, {
  type ModelProviderKeyDraft,
} from '@/containers/SettingsBuilder/ConfigureModelProviderForm.js';
import CustomModelProviderForm, {
  type CustomProviderDraft,
} from '@/containers/SettingsBuilder/CustomModelProviderForm.js';
import DecisionModelSetting from '@/containers/SettingsBuilder/DecisionModelSetting.js';
import { buildCreateModelProviderRequest } from '@/containers/SettingsBuilder/modelProviderRequest.js';
import { useAutoModelRouting } from '@/containers/SettingsBuilder/useAutoModelRouting.js';
import { useDecisionModelServer, useDecisionModelsQuery } from '@/containers/SettingsBuilder/useDecisionModel.js';
import { useToasterOptional } from '@/containers/ToasterContainer.js';
import { Icon } from '@/icons/Icon.js';
import { useServerQueryClient } from '@/server/queryClient.js';
import { queryKeys } from '@/server/queryKeys.js';
import { isSettingsSectionEnabled } from '@/server/serverChrome.js';
import {
  useCatalogServer,
  useOptionalRefreshServerCapabilities,
  useOptionalServer,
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

const ModelSettings = () => {
  const { modelCatalog } = useCatalogServer();
  const server = useOptionalServer();
  const capabilities = useServerCapabilities();
  const capabilitiesSettled = useServerCapabilitiesSettled();
  const refreshCapabilities = useOptionalRefreshServerCapabilities();
  const queryClient = useServerQueryClient();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const auto = useAutoModelRouting();
  const decisionModelServer = useDecisionModelServer();
  const decisionModelsQuery = useDecisionModelsQuery(decisionModelServer);
  // Without a default decision model the server refuses to turn Auto on, so the switch waits for one.
  const missingDecisionModel =
    decisionModelServer !== null && decisionModelsQuery.data?.some(model => model.isDefault) === false;

  // Providers belong to the platform when `manageProviders` is false, so only the Auto mode
  // switch is the caller's to change. Unsettled capabilities withhold the provider calls.
  const canManageProviders = capabilitiesSettled && capabilities?.settings?.modelProviders?.manageProviders !== false;
  // With nothing of its own to show, the page skips the Models heading rather than leave it over Auto only.
  const providersOwnedByPlatform =
    capabilitiesSettled && capabilities?.settings?.modelProviders?.manageProviders === false;
  // The switch writes tenant config, so it follows the caller's settings section like the provider controls.
  const showAutoMode =
    capabilities != null &&
    capabilities.autoModelRouting.status !== 'not_supported' &&
    isSettingsSectionEnabled({ settings: capabilities.settings, section: 'autoModelRouting' });

  // The model catalog drives the standalone Auto columns (tiers) and the context sublabels on every row.
  const modelsQuery = useQuery(
    {
      queryKey: queryKeys.catalog.models(),
      queryFn: () => (server == null ? Promise.reject(new Error('Server is not configured.')) : server.getModels()),
      enabled: server != null && canManageProviders,
    },
    queryClient,
  );
  const models = useMemo(() => modelsQuery.data ?? [], [modelsQuery.data]);
  const modelsByFullName = useMemo(() => new Map(models.map(model => [model.name, model])), [models]);

  // While turning Auto on with no saved list, the chosen models live in a local draft until "Turn on Auto" saves them.
  const [draft, setDraft] = useState<string[] | null>(null);
  useEffect(() => {
    if (auto.turningOn) setDraft(prev => prev ?? [...(auto.routing?.candidateModels ?? [])]);
    else setDraft(null);
  }, [auto.turningOn, auto.routing]);

  // The names shown as "in Auto": the draft while turning on, the in-flight list while saving, else the saved list.
  const autoSelectedNames = auto.turningOn
    ? (draft ?? [])
    : (auto.pendingCandidateModels ?? auto.routing?.candidateModels ?? []);

  const handleToggleAutoModel = (fullName: string) => {
    if (auto.turningOn) {
      setDraft(prev => {
        const base = prev ?? [];
        return base.includes(fullName) ? base.filter(name => name !== fullName) : [...base, fullName];
      });
    } else {
      const current = auto.routing?.candidateModels ?? [];
      const next = current.includes(fullName) ? current.filter(name => name !== fullName) : [...current, fullName];
      auto.saveCandidates(next);
    }
  };

  // Standalone Auto columns are shown only once the capability is on and the switch is on (or being turned on).
  const autoColumns: AutoColumnState | null =
    showAutoMode && auto.switchedOn
      ? {
          selected: new Set(autoSelectedNames),
          turningOn: auto.turningOn,
          saving: auto.saving,
          atLimit: autoSelectedNames.length >= MAX_AUTO_CANDIDATE_MODELS,
          onToggle: handleToggleAutoModel,
        }
      : null;

  // The draft's validity: enough models, no flagged ones, and every tier covered.
  const draftCategories = autoSelectedNames.map(name => {
    const routing = modelsByFullName.get(name)?.properties.autoRouting;
    return routing?.supported === true ? routing.categories : [];
  });
  const draftGaps = uncoveredTiers(tierCoverageCounts(draftCategories));
  const draftHasProblem = autoSelectedNames.some(
    name => modelsByFullName.get(name)?.properties.autoRouting?.supported !== true,
  );
  const draftStatus = describeSelection({
    selectedCount: autoSelectedNames.length,
    gaps: draftGaps,
    hasProblem: draftHasProblem,
    belowMinimum: autoSelectedNames.length < MIN_AUTO_CANDIDATE_MODELS,
    action: 'turn on Auto',
  });
  const draftCanTurnOn = canSaveSelection({
    selectedCount: autoSelectedNames.length,
    gaps: draftGaps,
    hasProblem: draftHasProblem,
  });

  const [query, setQuery] = useState('');
  const [configured, setConfigured] = useState<ModelProviderBase[]>([]);
  const [catalog, setCatalog] = useState<ModelProviderCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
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

  const modelProviderIconMap = useMemo(() => {
    return (catalog ?? []).reduce(
      (acc, entry) => {
        acc[entry.name] = entry.logo ?? '';
        return acc;
      },
      {} as Record<string, string>,
    );
  }, [catalog]);

  const normalizedQuery = query.trim().toLowerCase();

  const refresh = useCallback(async () => {
    if (!canManageProviders) {
      setConfigured([]);
      setCatalog([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [listed, available] = await Promise.all([
        modelCatalog.listModelProviders(),
        modelCatalog.getModelProviderCatalog(),
      ]);
      setConfigured(listed);
      setCatalog(available);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load model providers'));
    } finally {
      setLoading(false);
    }
  }, [modelCatalog, canManageProviders]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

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
      await refresh();
      // Tiers and Auto availability depend on the model list, so pull it and the capabilities fresh.
      void queryClient.invalidateQueries({ queryKey: queryKeys.catalog.models() });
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
      removal = updateModels(
        {
          provider: pending.provider,
          models: pending.provider.models.filter(item => item.id !== pending.model.id),
        },
        reportError,
      );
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

  // A switch that is already on stays usable so it can be turned off.
  const switchLocked = missingDecisionModel && !auto.switchedOn;

  return (
    <>
      {providersOwnedByPlatform ? null : (
        <>
          <h3 className="text-xl font-semibold tracking-tight text-text-primary">Models</h3>
          {canManageProviders ? (
            <p className="mt-1 text-sm text-text-secondary">Connect providers and choose which models are available.</p>
          ) : null}
        </>
      )}

      {error ? (
        <p className="mt-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
          {error}
        </p>
      ) : null}

      {/* Hosted mode hides the provider controls but still needs the decision model picker, since AutoModeSetting's
          switch stays locked until a default decision model exists. */}
      {providersOwnedByPlatform && decisionModelServer ? <DecisionModelSetting server={decisionModelServer} /> : null}

      {/* TrueFoundry mode keeps the header + picker; standalone gets the switch under Search and a floating turn-on bar. */}
      {!canManageProviders && showAutoMode ? <AutoModeSetting /> : null}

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

            {showAutoMode && auto.available ? (
              <div className="flex flex-col gap-3">
                {auto.errorMessage ? (
                  <p className="rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
                    {auto.errorMessage}
                  </p>
                ) : null}
                {auto.loading ? (
                  <Skeleton data-testid="auto-mode-setting-skeleton" className="h-16 w-full rounded-xl" />
                ) : null}
                {auto.enabled !== undefined ? (
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card-bg px-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon name="shuffle" size="1rem" className="shrink-0 text-text-secondary" aria-hidden />
                      <span className="text-md font-semibold text-text-primary">Auto model routing</span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-xs text-text-secondary">
                        {switchLocked
                          ? 'Set up a decision model below to turn on Auto.'
                          : auto.switchedOn
                            ? 'Auto routing enabled'
                            : 'Auto routing disabled'}
                      </span>
                      <Switch
                        size="md"
                        checked={auto.switchedOn}
                        disabled={auto.saving || switchLocked}
                        // Held while saving without dimming, so the switch doesn't flash.
                        className="disabled:opacity-100"
                        aria-label="Auto model routing"
                        onCheckedChange={auto.toggle}
                      />
                      {auto.saving ? <Spinner size={16} className="text-text-secondary" /> : null}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
              {loading ? <p className="py-8 text-center text-sm text-text-secondary">Loading…</p> : null}

              {!loading && matchingConfigured.length > 0 ? (
                <section aria-labelledby="configured-providers-heading">
                  <div
                    id="configured-providers-heading"
                    className="mb-2 text-[0.8125rem] font-semibold uppercase text-text-secondary"
                  >
                    Configured
                  </div>

                  <ConfiguredModelProviders
                    providers={matchingConfigured}
                    models={models}
                    modelsLoading={modelsQuery.isPending}
                    logos={modelProviderIconMap}
                    catalogModelsFor={catalogModelsFor}
                    canDeleteProvider={modelCatalog.deleteModelProvider != null}
                    busy={busy}
                    onEditProvider={handleEditProvider}
                    onRemoveProvider={provider => {
                      setRemoveError(null);
                      setPendingRemoval({ kind: 'provider', provider });
                    }}
                    onRemoveModel={({ provider, model }) => {
                      setRemoveError(null);
                      setPendingRemoval({ kind: 'model', provider, model });
                    }}
                    onAddModel={({ provider, model }) => {
                      void updateModels({ provider, models: [...provider.models, model] }).catch(() => {});
                    }}
                    auto={autoColumns}
                  />
                </section>
              ) : null}

              {!loading && matchingAvailable.length > 0 ? (
                <section aria-labelledby="available-providers-heading" className="mt-2">
                  <div
                    id="available-providers-heading"
                    className="mb-2 text-[0.8125rem] font-semibold uppercase text-text-secondary"
                  >
                    Available
                  </div>

                  <div className="overflow-hidden rounded-xl border border-border bg-card-bg">
                    {matchingAvailable.map(provider => {
                      const logoSrc = modelProviderIconMap[provider.name];
                      return (
                        <article key={provider.type} className="border-b border-border p-3 last:border-b-0">
                          <header className="flex flex-col gap-3 sm:flex-row sm:items-center">
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <span
                                className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary-bg text-text-primary"
                                aria-hidden
                              >
                                {logoSrc ? (
                                  <CatalogLogo src={logoSrc} alt={provider.name} className="size-4.5" />
                                ) : (
                                  <Icon name="cpu" className="size-4.5" />
                                )}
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

              {!loading && matchingConfigured.length === 0 && matchingAvailable.length === 0 ? (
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

          {showAutoMode && auto.available && auto.turningOn ? (
            <div className="sticky bottom-0 z-10 mt-auto flex items-center justify-between gap-4 rounded-xl border border-border bg-card-bg px-4 py-3 shadow-md">
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-xs text-text-secondary">
                  {autoSelectedNames.length} of {MAX_AUTO_CANDIDATE_MODELS} selected
                </p>
                {draftStatus.text ? (
                  <p
                    role="status"
                    className={cn('text-xs', draftStatus.warning ? 'text-warning-bg' : 'text-text-secondary')}
                  >
                    {draftStatus.text}
                  </p>
                ) : null}
              </div>
              <Button.Primary
                type="button"
                disabled={!draftCanTurnOn}
                onClick={() => auto.saveCandidates([...autoSelectedNames])}
              >
                Turn on Auto
              </Button.Primary>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
};

export default ModelSettings;
