'use client';

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { Button } from '../../atoms/primitives/Button.js';
import { CatalogLogo } from '../../atoms/primitives/CatalogLogo.js';
import { Skeleton } from '../../atoms/primitives/Skeleton.js';
import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useOptionalRefreshServerCapabilities } from '../../server/ServerContext.js';
import type { DecisionModelCatalogEntry, DecisionModelCatalogServer } from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { useToasterOptional } from '../ToasterContainer.js';
import ConfigureDecisionModelForm, { type DecisionModelDraft } from './ConfigureDecisionModelForm.js';
import { useDecisionModelCatalogQuery, useDecisionModelQuery } from './useDecisionModel.js';

type FormTarget = { modelId: string; baseUrl: string; isUpdate: boolean };

function PresetLogo({ logo, name }: { logo: string | undefined; name: string }) {
  return (
    <span
      className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary-bg text-text-primary"
      aria-hidden
    >
      {logo ? <CatalogLogo src={logo} alt={name} className="size-4.5" /> : <Icon name="cpu" className="size-4.5" />}
    </span>
  );
}

/**
 * The tenant's decision model: the configured one, or the presets to set one up from. Rendered only where the
 * caller may manage it.
 */
const DecisionModelSetting = ({ server }: { server: DecisionModelCatalogServer }) => {
  const queryClient = useServerQueryClient();
  const refreshCapabilities = useOptionalRefreshServerCapabilities();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const [target, setTarget] = useState<FormTarget | null>(null);

  const decisionModelQuery = useDecisionModelQuery(server);
  const catalogQuery = useDecisionModelCatalogQuery(server);

  const saveMutation = useMutation(
    {
      mutationFn: (draft: DecisionModelDraft) =>
        server.createOrUpdateDecisionModel({
          modelId: draft.modelId,
          baseUrl: draft.baseUrl,
          // Blank keeps the stored key.
          ...(draft.apiKey === '' ? {} : { apiKey: draft.apiKey }),
        }),
      onSuccess: (saved, draft) => {
        queryClient.setQueryData(queryKeys.settings.decisionModel(), saved);
        // Auto's availability depends on a decision model existing.
        refreshCapabilities?.();
        toaster?.showSuccess({ title: 'Decision model saved' });
        track(AnalyticsEvents.Settings.DECISION_MODEL_SAVED, {
          model_id: draft.modelId,
          mode: target?.isUpdate === true ? 'update' : 'create',
        });
      },
    },
    queryClient,
  );

  const configured = decisionModelQuery.data;
  const presets = catalogQuery.data ?? [];
  const loadError = decisionModelQuery.isError
    ? getErrorMessage(decisionModelQuery.error, 'Failed to load the decision model')
    : null;
  const configuredPreset = presets.find(preset => preset.modelId === configured?.modelId);

  const openForPreset = (preset: DecisionModelCatalogEntry) => {
    saveMutation.reset();
    setTarget({ modelId: preset.modelId, baseUrl: preset.baseUrl, isUpdate: false });
  };
  const handleEdit = () => {
    if (!configured) return;
    saveMutation.reset();
    setTarget({ modelId: configured.modelId, baseUrl: configured.baseUrl, isUpdate: true });
  };
  const handleOpenChange = (open: boolean) => {
    if (!open) setTarget(null);
  };
  const handleSave = async (draft: DecisionModelDraft) => {
    await saveMutation.mutateAsync(draft);
  };

  return (
    <section aria-labelledby="decision-model-heading" className="mt-8">
      <h3 id="decision-model-heading" className="text-xl font-semibold tracking-tight text-text-primary">
        Decision model
      </h3>
      <p className="mt-1 text-sm text-text-secondary">
        The model used to make quick classification decisions across the platform.
      </p>

      <div className="mt-4 overflow-hidden rounded-xl border border-border bg-card-bg">
        {loadError ? (
          <p className="m-3 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
            {loadError}
          </p>
        ) : null}

        {decisionModelQuery.isPending ? (
          <Skeleton data-testid="decision-model-skeleton" className="m-3 h-12 w-auto rounded-lg" />
        ) : null}

        {configured ? (
          <div className="flex items-center gap-3 p-3">
            <PresetLogo logo={configuredPreset?.logo} name={configured.modelId} />
            <div className="min-w-0 flex-1">
              <h5 className="truncate text-base font-medium text-text-primary">{configured.modelId}</h5>
              <p className="truncate text-sm text-text-secondary">{configured.baseUrl}</p>
            </div>
            <span className="flex items-center gap-1.5 rounded-full border border-border bg-secondary-bg/40 px-2 py-0.5 text-xs font-medium text-success-bg">
              <span className="h-1.5 w-1.5 rounded-full bg-success-bg"></span>
              Connected
            </span>
            <Button.Secondary
              size="small"
              type="button"
              aria-label={`Edit ${configured.modelId}`}
              className="text-[0.8125rem]"
              onClick={handleEdit}
            >
              <Icon name="pencil" className="size-3.5" />
              Edit
            </Button.Secondary>
          </div>
        ) : null}

        {configured === null
          ? presets.map(preset => (
              <div key={preset.modelId} className="flex items-center gap-3 border-b border-border p-3 last:border-b-0">
                <PresetLogo logo={preset.logo} name={preset.modelId} />
                <div className="min-w-0 flex-1">
                  <h5 className="truncate text-base font-medium text-text-primary">{preset.modelId}</h5>
                  <p className="truncate text-sm text-text-secondary">{preset.baseUrl}</p>
                </div>
                <Button.Secondary
                  type="button"
                  aria-label={`Configure ${preset.modelId}`}
                  onClick={() => openForPreset(preset)}
                >
                  <Icon name="wrench" className="size-4" />
                  Configure
                </Button.Secondary>
              </div>
            ))
          : null}
        {configured === null && catalogQuery.isSuccess && presets.length === 0 ? (
          <p className="p-4 text-sm text-text-secondary">No decision models are available.</p>
        ) : null}
      </div>

      <ConfigureDecisionModelForm
        open={target !== null}
        onOpenChange={handleOpenChange}
        onSave={handleSave}
        title={target?.isUpdate === true ? 'Edit decision model' : 'Configure decision model'}
        initialModelId={target?.modelId ?? ''}
        initialBaseUrl={target?.baseUrl ?? ''}
        requireApiKey={target?.isUpdate !== true}
        busy={saveMutation.isPending}
        error={saveMutation.isError ? getErrorMessage(saveMutation.error, 'Failed to save the decision model') : null}
      />
    </section>
  );
};

export default DecisionModelSetting;
