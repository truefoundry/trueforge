'use client';

import { useId, useMemo, useState } from 'react';

import { Button } from '@/atoms/primitives/Button.js';
import ConfirmDeleteDialog from '@/atoms/primitives/ConfirmDeleteDialog.js';
import SearchInput from '@/atoms/primitives/SearchInput.js';
import { Skeleton } from '@/atoms/primitives/Skeleton.js';
import AutoModelRoutingBanner from '@/containers/SettingsBuilder/AutoModelRoutingBanner.js';
import AutoTurnOnBar from '@/containers/SettingsBuilder/AutoTurnOnBar.js';
import { toTenantProviderGroups } from '@/containers/SettingsBuilder/configuredModelGroups.js';
import ConfiguredModelProviders from '@/containers/SettingsBuilder/ConfiguredModelProviders.js';
import type { ConfiguredModelRow } from '@/containers/SettingsBuilder/ConfiguredModelRows.js';
import DecisionModelSetting from '@/containers/SettingsBuilder/DecisionModelSetting.js';
import TenantModelPickerModal from '@/containers/SettingsBuilder/TenantModelPickerModal.js';
import type { UseAutoModelRouting } from '@/containers/SettingsBuilder/useAutoModelRouting.js';
import { useAutoSelection } from '@/containers/SettingsBuilder/useAutoSelection.js';
import { useDecisionModelServer } from '@/containers/SettingsBuilder/useDecisionModel.js';
import { useTenantModels } from '@/containers/SettingsBuilder/useTenantModels.js';
import { Icon } from '@/icons/Icon.js';
import { getErrorMessage } from '@/utils/getErrorMessage.js';

const NO_NAMES: string[] = [];

type TenantModelSettingsProps = {
  auto: UseAutoModelRouting;
  /** The caller may change Auto here; false hides the switch and the Auto columns. */
  showAutoMode: boolean;
};

/**
 * The Models page when the platform owns the providers (TrueFoundry mode): the admin chooses which of its models
 * TrueForge may use, and configures Auto routing on those same rows.
 */
const TenantModelSettings = ({ auto, showAutoMode }: TenantModelSettingsProps) => {
  const tenant = useTenantModels({ enabled: true });
  const decisionModelServer = useDecisionModelServer();
  const listboxId = useId();
  const [query, setQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<ConfiguredModelRow | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const allowedModels = tenant.allowedModels ?? NO_NAMES;
  const allowedNameSet = useMemo(
    () => (allowedModels.length > 0 ? new Set(allowedModels) : undefined),
    [allowedModels],
  );
  const modelsByFullName = useMemo(() => new Map(tenant.models.map(model => [model.name, model])), [tenant.models]);
  const { columns: autoColumns, turnOn } = useAutoSelection({
    auto,
    modelsByFullName,
    active: showAutoMode,
    allowedNames: allowedNameSet,
  });
  const groups = useMemo(
    () =>
      toTenantProviderGroups({
        allowedModels,
        models: tenant.models,
        modelsLoading: !tenant.modelsReady,
        query,
      }),
    [allowedModels, tenant.models, tenant.modelsReady, query],
  );
  // Auto picks its candidates from the allow-list, so an empty list (everything allowed, nothing to choose from) can't turn it on.
  const autoBlockedReason =
    tenant.allowedModels?.length === 0 ? 'Add models to the allow-list before turning on Auto.' : undefined;

  // Auto saves its own errors in the banner; show a load failure only when the banner has nothing to say.
  const loadError = auto.errorMessage === null ? tenant.loadError : null;
  const trimmedQuery = query.trim();
  const removalInAuto =
    pendingRemoval !== null &&
    auto.routing?.enabled === true &&
    auto.routing.candidateModels.includes(pendingRemoval.fullName);
  const otherUnavailableCount =
    pendingRemoval !== null && tenant.modelsReady
      ? allowedModels.filter(name => name !== pendingRemoval.fullName && !modelsByFullName.has(name)).length
      : 0;

  const handleOpenPicker = () => setPickerOpen(true);

  const handleRemoveModel = ({ row }: { row: ConfiguredModelRow }) => {
    setRemoveError(null);
    setPendingRemoval(row);
  };

  const closeRemoveDialog = () => {
    if (tenant.saving) return;
    setPendingRemoval(null);
    setRemoveError(null);
  };

  // A rejection (e.g. Auto would be left without a tier) keeps the dialog open so it can explain why.
  // Also drop any other unavailable names so the server does not reject the PATCH.
  const handleConfirmRemoval = async (row: ConfiguredModelRow) => {
    setRemoveError(null);
    try {
      await tenant.saveAllowedModels(
        allowedModels.filter(name => name !== row.fullName && (!tenant.modelsReady || modelsByFullName.has(name))),
      );
      setPendingRemoval(null);
    } catch (err) {
      setRemoveError(getErrorMessage(err, 'Request failed'));
    }
  };

  return (
    <>
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-xl font-semibold tracking-tight text-text-primary">Models</h3>
          <p className="mt-1 text-sm text-text-secondary">Choose which models are available in TrueForge.</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <SearchInput
            query={query}
            setQuery={setQuery}
            placeholder="Search models"
            className="w-56"
            autoFocus={false}
          />
          <Button.Primary type="button" aria-haspopup="dialog" disabled={tenant.loading} onClick={handleOpenPicker}>
            <Icon name="plus" size="1rem" className="mr-1" />
            Add Models
          </Button.Primary>
        </div>
      </div>

      <div className="mt-4 flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 flex-col gap-3">
          {showAutoMode ? <AutoModelRoutingBanner auto={auto} turnOnBlockedReason={autoBlockedReason} /> : null}

          {loadError === null ? null : (
            <p className="rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
              {loadError}
            </p>
          )}

          {tenant.loading ? (
            <Skeleton data-testid="tenant-models-skeleton" className="h-40 w-full rounded-xl" />
          ) : groups.length > 0 ? (
            <section aria-labelledby="configured-models-heading">
              <div
                id="configured-models-heading"
                className="mb-2 text-[0.8125rem] font-semibold uppercase text-text-secondary"
              >
                Configured
              </div>
              <ConfiguredModelProviders
                groups={groups}
                modelsLoading={!tenant.modelsReady}
                busy={tenant.saving}
                guardAutoRemoval={false}
                onRemoveModel={handleRemoveModel}
                auto={autoColumns}
              />
            </section>
          ) : loadError === null && tenant.allowedModels !== undefined ? (
            <div className="flex items-center justify-center rounded-xl border border-dashed border-border p-8 text-center text-sm text-text-secondary">
              {trimmedQuery !== ''
                ? `No models match “${trimmedQuery}”.`
                : 'Every TrueFoundry model is available. Click Add Models to choose a subset.'}
            </div>
          ) : null}

          {decisionModelServer ? <DecisionModelSetting server={decisionModelServer} /> : null}
        </div>

        {turnOn === null ? null : <AutoTurnOnBar turnOn={turnOn} />}
      </div>

      {pendingRemoval === null ? null : (
        <ConfirmDeleteDialog
          title="Remove model from TrueForge?"
          confirmLabel="Remove Model"
          description={
            <>
              <span className="font-medium text-primary-button-bg">{pendingRemoval.label}</span>
              {removalInAuto
                ? ' is used by Auto Routing. Removing it from TrueForge also removes it from Auto routing. Tier coverage may be affected.'
                : ' will no longer be available in TrueForge.'}
              {otherUnavailableCount > 0
                ? ` ${otherUnavailableCount} other unavailable ${otherUnavailableCount === 1 ? 'model' : 'models'} will also be removed.`
                : ''}
              {allowedModels.length - 1 - otherUnavailableCount === 0
                ? ' It is the last model in the list, so every TrueFoundry model becomes available again.'
                : ''}
            </>
          }
          busy={tenant.saving}
          error={removeError}
          onCancel={closeRemoveDialog}
          onConfirm={() => void handleConfirmRemoval(pendingRemoval)}
        />
      )}

      {pickerOpen ? (
        <TenantModelPickerModal
          open
          onOpenChange={setPickerOpen}
          listboxId={listboxId}
          models={tenant.models}
          modelsReady={tenant.modelsReady}
          initialSelected={allowedModels}
          onSave={tenant.saveAllowedModels}
        />
      ) : null}
    </>
  );
};

export default TenantModelSettings;
