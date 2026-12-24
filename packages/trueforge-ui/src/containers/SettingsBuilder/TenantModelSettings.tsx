'use client';

import { useId, useMemo, useState } from 'react';

import { Button } from '@/atoms/primitives/Button.js';
import ConfirmDeleteDialog from '@/atoms/primitives/ConfirmDeleteDialog.js';
import SearchInput from '@/atoms/primitives/SearchInput.js';
import { Skeleton } from '@/atoms/primitives/Skeleton.js';
import { Spinner } from '@/atoms/primitives/Spinner.js';
import AutoModelRoutingBanner from '@/containers/SettingsBuilder/AutoModelRoutingBanner.js';
import AutoTurnOnBar from '@/containers/SettingsBuilder/AutoTurnOnBar.js';
import {
  availableModelsByFullName,
  providersFromGatewayAccounts,
  toTenantProviderGroups,
} from '@/containers/SettingsBuilder/configuredModelGroups.js';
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

type TenantModelSettingsProps = {
  auto: UseAutoModelRouting;
  /** The caller may change Auto here; false hides the switch and the Auto columns. */
  showAutoMode: boolean;
};

/**
 * The Models page in TrueFoundry mode: the admin chooses which gateway models TrueForge may use, stored as one
 * provider row per account, and configures Auto routing on those same rows.
 */
const TenantModelSettings = ({ auto, showAutoMode }: TenantModelSettingsProps) => {
  const tenant = useTenantModels({ enabled: true });
  const decisionModelServer = useDecisionModelServer();
  const listboxId = useId();
  const [query, setQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<ConfiguredModelRow | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const selectedNames = tenant.selectedNames;
  // Nothing stored means every gateway model is reachable, which is also the set Auto may pick from.
  const unrestricted = tenant.providers !== undefined && tenant.providers.length === 0;
  const gatewayProviders = useMemo(() => providersFromGatewayAccounts(tenant.accounts ?? []), [tenant.accounts]);
  const selectedNameSet = useMemo(() => {
    if (unrestricted) {
      return new Set(
        gatewayProviders.flatMap(provider => provider.models.map(model => `${provider.name}/${model.name}`)),
      );
    }
    return selectedNames.length > 0 ? new Set(selectedNames) : undefined;
  }, [gatewayProviders, selectedNames, unrestricted]);
  const modelsByFullName = useMemo(
    () => availableModelsByFullName(unrestricted ? gatewayProviders : (tenant.providers ?? [])),
    [gatewayProviders, tenant.providers, unrestricted],
  );
  const { columns: autoColumns, turnOn } = useAutoSelection({
    auto,
    modelsByFullName,
    active: showAutoMode,
    allowedNames: selectedNameSet,
    held: tenant.saving,
  });
  // Auto needs rows to pick from. With no allow-list those rows are the full gateway catalog, and they stay unremovable.
  const listGatewayModels = unrestricted && showAutoMode && auto.switchedOn;
  const groups = useMemo(
    () =>
      toTenantProviderGroups({
        providers: listGatewayModels ? gatewayProviders : (tenant.providers ?? []),
        query,
        removable: !listGatewayModels,
      }),
    [gatewayProviders, listGatewayModels, tenant.providers, query],
  );

  const loadError = tenant.loadError;
  // Saved models can show before the catalog arrives. The picker drops saved models missing from the catalog, so it
  // must not open without one.
  const pickerLoading = tenant.accounts === undefined && loadError === null;
  const trimmedQuery = query.trim();
  const removalInAuto =
    pendingRemoval !== null &&
    auto.routing?.enabled === true &&
    auto.routing.candidateModels.includes(pendingRemoval.fullName);
  const lastSelected = selectedNames.length === 1;
  let removalEffect = ' will no longer be available in TrueForge.';
  if (lastSelected) {
    removalEffect = ` is the last model in the list, so every TrueFoundry model becomes available again.${
      removalInAuto ? ' It is also removed from Auto Routing. Tier coverage may be affected.' : ''
    }`;
  } else if (removalInAuto) {
    removalEffect =
      ' is used by Auto Routing. Removing it from TrueForge also removes it from Auto routing. Tier coverage may be affected.';
  }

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

  const handleConfirmRemoval = async (row: ConfiguredModelRow) => {
    setRemoveError(null);
    try {
      await tenant.saveSelection(selectedNames.filter(name => name !== row.fullName));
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
          <Button.Primary
            type="button"
            aria-haspopup="dialog"
            aria-busy={pickerLoading}
            disabled={tenant.loading || tenant.accounts === undefined}
            onClick={handleOpenPicker}
          >
            {pickerLoading ? (
              <Spinner size={16} className="mr-1" aria-hidden role="presentation" />
            ) : (
              <Icon name="plus" size="1rem" className="mr-1" />
            )}
            Add Models
          </Button.Primary>
        </div>
      </div>

      <div className="mt-4 flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 flex-col gap-3">
          {showAutoMode ? <AutoModelRoutingBanner auto={auto} /> : null}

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
                {listGatewayModels ? 'Available' : 'Configured'}
              </div>
              <ConfiguredModelProviders
                groups={groups}
                busy={tenant.saving}
                guardAutoRemoval={false}
                onRemoveModel={handleRemoveModel}
                auto={autoColumns}
              />
            </section>
          ) : loadError === null && tenant.providers !== undefined ? (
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
              {removalEffect}
            </>
          }
          busy={tenant.saving}
          error={removeError}
          onCancel={closeRemoveDialog}
          onConfirm={() => void handleConfirmRemoval(pendingRemoval)}
        />
      )}

      {pickerOpen && tenant.accounts !== undefined ? (
        <TenantModelPickerModal
          open
          onOpenChange={setPickerOpen}
          listboxId={listboxId}
          accounts={tenant.accounts}
          initialSelected={selectedNames}
          onSave={tenant.saveSelection}
        />
      ) : null}
    </>
  );
};

export default TenantModelSettings;
