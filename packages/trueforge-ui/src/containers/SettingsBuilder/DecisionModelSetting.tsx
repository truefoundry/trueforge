'use client';

import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';

import { useTrackAnalytics } from '@/analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '@/analytics/events.js';
import { Button } from '../../atoms/primitives/Button.js';
import { CatalogLogo } from '../../atoms/primitives/CatalogLogo.js';
import ConfirmDeleteDialog from '../../atoms/primitives/ConfirmDeleteDialog.js';
import { Skeleton } from '../../atoms/primitives/Skeleton.js';
import { Tooltip } from '../../atoms/primitives/Tooltip.js';
import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useOptionalRefreshServerCapabilities } from '../../server/ServerContext.js';
import type {
  DecisionModelBase,
  DecisionModelCatalogEntry,
  DecisionModelCatalogServer,
  DecisionModelType,
} from '../../server/types.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { useToasterOptional } from '../ToasterContainer.js';
import ConfigureDecisionModelForm, { type DecisionModelDraft } from './ConfigureDecisionModelForm.js';
import { useDecisionModelCatalogQuery, useDecisionModelsQuery } from './useDecisionModel.js';

type FormTarget = {
  type: DecisionModelType;
  name: string;
  modelId: string;
  baseUrl: string;
  isUpdate: boolean;
};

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

/** A resource-name suggestion from the model id that does not collide with an existing name. */
function suggestName({ base, taken }: { base: string; taken: ReadonlySet<string> }): string {
  const slug = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const root = /^[a-z]/.test(slug) && slug.length >= 2 ? slug : 'decision-model';
  if (!taken.has(root)) return root;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${root}-${String(suffix)}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Why a model can't be removed, or undefined when it can. The server refuses to delete the default. */
function removeBlockedReason({ model, count }: { model: DecisionModelBase; count: number }): string | undefined {
  if (!model.isDefault) return undefined;
  return count > 1
    ? 'This is the default decision model. Make another model the default to remove it.'
    : 'This is the default decision model. Add another model and make it the default to remove this one.';
}

function RemoveButton({
  name,
  reason,
  disabled,
  onClick,
}: {
  name: string;
  reason: string | undefined;
  disabled: boolean;
  onClick: () => void;
}) {
  const button = (
    <button
      type="button"
      aria-label={`Remove ${name}`}
      disabled={disabled || reason !== undefined}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-text-secondary hover:bg-ghost-button-hover hover:text-ghost-button-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring disabled:opacity-50"
      onClick={onClick}
    >
      <Icon name="trash" className="size-3.5" />
    </button>
  );
  if (reason === undefined) return button;
  // A disabled button swallows pointer events, so the tooltip hangs off a wrapper.
  return (
    <Tooltip content={reason} side="left" className="max-w-xs whitespace-normal text-left" interactive={false}>
      <span className="inline-flex cursor-not-allowed">{button}</span>
    </Tooltip>
  );
}

/**
 * The tenant's decision models: the configured ones (one is the default Auto uses) and the presets to add
 * another from. Rendered only where the caller may manage them.
 */
const DecisionModelSetting = ({ server }: { server: DecisionModelCatalogServer }) => {
  const queryClient = useServerQueryClient();
  const refreshCapabilities = useOptionalRefreshServerCapabilities();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const [target, setTarget] = useState<FormTarget | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<DecisionModelBase | null>(null);

  const decisionModelsQuery = useDecisionModelsQuery(server);
  const catalogQuery = useDecisionModelCatalogQuery(server);

  // The default decides whether Auto is available, so every change refreshes capabilities too.
  const afterChange = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.settings.decisionModels() });
    refreshCapabilities?.();
  };

  const saveMutation = useMutation(
    {
      mutationFn: ({ draft, isUpdate }: { draft: DecisionModelDraft; isUpdate: boolean }) => {
        const request = {
          name: draft.name,
          type: draft.type,
          modelId: draft.modelId,
          ...(draft.baseUrl === '' ? {} : { baseUrl: draft.baseUrl }),
        };
        // Blank keeps the stored key when editing.
        return isUpdate
          ? server.updateDecisionModel({ ...request, ...(draft.apiKey === '' ? {} : { apiKey: draft.apiKey }) })
          : server.createDecisionModel({ ...request, apiKey: draft.apiKey });
      },
      onSuccess: async (_saved, { draft, isUpdate }) => {
        await afterChange();
        toaster?.showSuccess({ title: 'Decision model saved' });
        track(AnalyticsEvents.Settings.DECISION_MODEL_SAVED, {
          type: draft.type,
          mode: isUpdate ? 'update' : 'create',
        });
      },
    },
    queryClient,
  );

  const defaultMutation = useMutation(
    {
      mutationFn: (name: string) => server.setDefaultDecisionModel({ name }),
      onSuccess: async saved => {
        await afterChange();
        toaster?.showSuccess({ title: `${saved.name} is now the default decision model` });
        track(AnalyticsEvents.Settings.DECISION_MODEL_DEFAULT_CHANGED, { type: saved.type });
      },
      onError: error => {
        toaster?.showError({ title: getErrorMessage(error, 'Failed to change the default decision model') });
      },
    },
    queryClient,
  );

  const removeMutation = useMutation(
    {
      mutationFn: (name: string) => server.deleteDecisionModel({ name }),
      onSuccess: async () => {
        setPendingRemoval(null);
        await afterChange();
        toaster?.showSuccess({ title: 'Decision model removed' });
        track(AnalyticsEvents.Settings.DECISION_MODEL_DELETED);
      },
    },
    queryClient,
  );

  const models = decisionModelsQuery.data ?? [];
  const entries = catalogQuery.data ?? [];
  const loadError = decisionModelsQuery.isError
    ? getErrorMessage(decisionModelsQuery.error, 'Failed to load the decision models')
    : null;
  const busy = defaultMutation.isPending || removeMutation.isPending;

  const openForEntry = (entry: DecisionModelCatalogEntry) => {
    saveMutation.reset();
    const modelId = entry.models[0]?.modelId ?? '';
    setTarget({
      type: entry.type,
      name: suggestName({ base: modelId || entry.type, taken: new Set(models.map(model => model.name)) }),
      modelId,
      baseUrl: '',
      isUpdate: false,
    });
  };
  const handleEdit = (model: DecisionModelBase) => {
    saveMutation.reset();
    setTarget({
      type: model.type,
      name: model.name,
      modelId: model.modelId,
      baseUrl: model.baseUrl ?? '',
      isUpdate: true,
    });
  };
  const handleOpenChange = (open: boolean) => {
    if (!open) setTarget(null);
  };
  const handleSave = async (draft: DecisionModelDraft) => {
    await saveMutation.mutateAsync({ draft, isUpdate: target?.isUpdate === true });
  };
  const closeRemoveDialog = () => {
    if (removeMutation.isPending) return;
    setPendingRemoval(null);
  };

  return (
    <section aria-labelledby="decision-model-heading" className="mt-8">
      <h3 id="decision-model-heading" className="text-xl font-semibold tracking-tight text-text-primary">
        Decision models
      </h3>
      <p className="mt-1 text-sm text-text-secondary">
        Models that make quick classification decisions across the platform. Auto uses the default one.
      </p>

      {loadError ? (
        <p className="mt-4 rounded-md border border-failure-bg/30 bg-failure-bg/10 px-3 py-2 text-sm text-failure-bg">
          {loadError}
        </p>
      ) : null}

      {decisionModelsQuery.isPending ? (
        <Skeleton data-testid="decision-model-skeleton" className="mt-4 h-12 w-auto rounded-lg" />
      ) : null}

      {models.length > 0 ? (
        <div className="mt-4 overflow-hidden rounded-xl border border-border bg-card-bg">
          {models.map(model => (
            <div key={model.name} className="flex items-center gap-3 border-b border-border p-3 last:border-b-0">
              <PresetLogo logo={entries.find(entry => entry.type === model.type)?.logo} name={model.name} />
              <div className="min-w-0 flex-1">
                <h5 className="truncate text-base font-medium text-text-primary">{model.name}</h5>
                <p className="truncate text-sm text-text-secondary">
                  {model.baseUrl === undefined ? model.modelId : `${model.modelId} · ${model.baseUrl}`}
                </p>
              </div>
              {model.isDefault ? (
                <span className="flex items-center gap-1.5 rounded-full border border-border bg-secondary-bg/40 px-2 py-0.5 text-xs font-medium text-success-bg">
                  <span className="h-1.5 w-1.5 rounded-full bg-success-bg"></span>
                  Default
                </span>
              ) : (
                <Button.Secondary
                  size="small"
                  type="button"
                  aria-label={`Make ${model.name} the default`}
                  className="text-[0.8125rem]"
                  disabled={busy}
                  onClick={() => defaultMutation.mutate(model.name)}
                >
                  Make default
                </Button.Secondary>
              )}
              <Button.Secondary
                size="small"
                type="button"
                aria-label={`Edit ${model.name}`}
                className="text-[0.8125rem]"
                onClick={() => handleEdit(model)}
              >
                <Icon name="pencil" className="size-3.5" />
                Edit
              </Button.Secondary>
              <RemoveButton
                name={model.name}
                reason={removeBlockedReason({ model, count: models.length })}
                disabled={busy}
                onClick={() => {
                  removeMutation.reset();
                  setPendingRemoval(model);
                }}
              />
            </div>
          ))}
        </div>
      ) : null}

      <h4 className="mt-6 text-sm font-medium text-text-primary">
        {models.length > 0 ? 'Add another decision model' : 'Add a decision model'}
      </h4>
      <div className="mt-2 overflow-hidden rounded-xl border border-border bg-card-bg">
        {entries.map(entry => (
          <div key={entry.type} className="flex items-center gap-3 border-b border-border p-3 last:border-b-0">
            <PresetLogo logo={entry.logo} name={entry.name} />
            <div className="min-w-0 flex-1">
              <h5 className="truncate text-base font-medium text-text-primary">{entry.name}</h5>
              <p className="truncate text-sm text-text-secondary">
                {entry.type === 'custom'
                  ? 'Any OpenAI-compatible Decisions API endpoint'
                  : entry.models.map(model => model.modelId).join(', ')}
              </p>
            </div>
            <Button.Secondary type="button" aria-label={`Configure ${entry.name}`} onClick={() => openForEntry(entry)}>
              <Icon name="wrench" className="size-4" />
              Configure
            </Button.Secondary>
          </div>
        ))}
        {catalogQuery.isSuccess && entries.length === 0 ? (
          <p className="p-4 text-sm text-text-secondary">No decision models are available.</p>
        ) : null}
      </div>

      <ConfigureDecisionModelForm
        open={target !== null}
        onOpenChange={handleOpenChange}
        onSave={handleSave}
        type={target?.type ?? 'openai'}
        title={target?.isUpdate === true ? 'Edit decision model' : 'Configure decision model'}
        initialName={target?.name ?? ''}
        nameLocked={target?.isUpdate === true}
        initialModelId={target?.modelId ?? ''}
        initialBaseUrl={target?.baseUrl ?? ''}
        requireApiKey={target?.isUpdate !== true}
        busy={saveMutation.isPending}
        error={saveMutation.isError ? getErrorMessage(saveMutation.error, 'Failed to save the decision model') : null}
      />

      {pendingRemoval ? (
        <ConfirmDeleteDialog
          title="Remove decision model?"
          description={`“${pendingRemoval.name}” will no longer be available as a decision model.`}
          busy={removeMutation.isPending}
          error={
            removeMutation.isError ? getErrorMessage(removeMutation.error, 'Failed to remove the decision model') : null
          }
          onCancel={closeRemoveDialog}
          onConfirm={() => removeMutation.mutate(pendingRemoval.name)}
        />
      ) : null}
    </section>
  );
};

export default DecisionModelSetting;
