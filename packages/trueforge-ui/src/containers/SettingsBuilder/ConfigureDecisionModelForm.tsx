'use client';

import { useEffect, useState, type FormEvent } from 'react';

import { cn } from '../../atoms/lib/cn.js';
import { auiInputClass } from '../../atoms/lib/inputClasses.js';
import { Accordion, AccordionDetails, AccordionSummary } from '../../atoms/primitives/Accordion.js';
import { Button } from '../../atoms/primitives/Button.js';
import { CenteredModal } from '../../atoms/primitives/CenteredModal.js';
import { Tooltip } from '../../atoms/primitives/Tooltip.js';
import { Icon } from '../../icons/Icon.js';
import type { DecisionModelType } from '../../server/types.js';

export type DecisionModelDraft = {
  name: string;
  type: DecisionModelType;
  modelId: string;
  baseUrl: string;
  apiKey: string;
};

type ConfigureDecisionModelFormProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (draft: DecisionModelDraft) => void | Promise<void>;
  title: string;
  description?: string;
  type: DecisionModelType;
  initialName?: string;
  /** The name identifies the model, so it can only be chosen when creating. */
  nameLocked?: boolean;
  /** Prefills the model and endpoint. The API key is never autofilled. */
  initialModelId?: string;
  initialBaseUrl?: string;
  /** When false (editing), a blank API key keeps the existing one; a value replaces it. */
  requireApiKey?: boolean;
  busy?: boolean;
  error?: string | null;
};

const inputClassName = auiInputClass('h-11 shadow-sm');

/** Matches the server's resource name rule: 2–64 lowercase letters, digits and hyphens, starting with a letter. */
const DECISION_MODEL_NAME_PATTERN = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;

const NAME_RULE = 'Use 2–64 lowercase letters, numbers or hyphens, starting with a letter.';

/** The first thing keeping Save disabled, or undefined when the draft can be saved. */
function saveBlockedReason({
  name,
  modelId,
  baseUrl,
  apiKey,
  needsBaseUrl,
  needsApiKey,
}: {
  name: string;
  modelId: string;
  baseUrl: string;
  apiKey: string;
  needsBaseUrl: boolean;
  needsApiKey: boolean;
}): string | undefined {
  if (name === '') return 'Enter a name.';
  if (!DECISION_MODEL_NAME_PATTERN.test(name)) return `The name is not valid. ${NAME_RULE}`;
  if (modelId === '') return 'Enter the model.';
  if (needsBaseUrl && baseUrl === '') return 'Enter the base URL.';
  if (needsApiKey && apiKey === '') return 'Enter the API key.';
  return undefined;
}

const ConfigureDecisionModelForm = ({
  open,
  onOpenChange,
  onSave,
  title,
  description,
  type,
  initialName = '',
  nameLocked = false,
  initialModelId = '',
  initialBaseUrl = '',
  requireApiKey = true,
  busy = false,
  error,
}: ConfigureDecisionModelFormProps) => {
  const [name, setName] = useState(initialName);
  const [modelId, setModelId] = useState(initialModelId);
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl);
  const [apiKey, setApiKey] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const isCustom = type === 'custom';

  // The key is blank on every open: it is never echoed back.
  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setModelId(initialModelId);
    setBaseUrl(initialBaseUrl);
    setApiKey('');
    setAdvancedOpen(false);
  }, [open, initialName, initialModelId, initialBaseUrl]);

  const trimmedName = name.trim();
  const trimmedModelId = modelId.trim();
  const trimmedBaseUrl = baseUrl.trim();
  const trimmedKey = apiKey.trim();
  const blockedReason = saveBlockedReason({
    name: trimmedName,
    modelId: trimmedModelId,
    baseUrl: trimmedBaseUrl,
    apiKey: trimmedKey,
    needsBaseUrl: isCustom,
    needsApiKey: requireApiKey,
  });
  const isValid = blockedReason === undefined;
  const nameInvalid = !nameLocked && trimmedName !== '' && !DECISION_MODEL_NAME_PATTERN.test(trimmedName);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isValid || busy) return;
    try {
      await onSave({ name: trimmedName, type, modelId: trimmedModelId, baseUrl: trimmedBaseUrl, apiKey: trimmedKey });
      onOpenChange(false);
    } catch {
      // Parent surfaces the error via the `error` prop; keep the modal open.
    }
  };

  return (
    <CenteredModal open={open} onOpenChange={onOpenChange} title={title} description={description} contentSized>
      <form className="flex flex-col overflow-y-auto p-5 md:p-6" onSubmit={handleSubmit}>
        <div className="space-y-4">
          <div>
            <label htmlFor="decision-model-name" className="mb-1.5 block text-sm font-medium text-text-primary">
              Name
            </label>
            <input
              id="decision-model-name"
              type="text"
              required
              readOnly={nameLocked}
              value={name}
              onChange={event => setName(event.target.value)}
              aria-invalid={nameInvalid}
              className={inputClassName}
            />
            {nameLocked ? null : (
              <p className={cn('mt-1.5 text-xs', nameInvalid ? 'text-failure-bg' : 'text-text-secondary')}>
                {nameInvalid ? NAME_RULE : 'Lowercase letters, numbers and hyphens. It cannot be changed later.'}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="decision-model-id" className="mb-1.5 block text-sm font-medium text-text-primary">
              Model
            </label>
            <input
              id="decision-model-id"
              type="text"
              required
              value={modelId}
              onChange={event => setModelId(event.target.value)}
              className={inputClassName}
            />
          </div>

          {isCustom ? (
            <div>
              <label htmlFor="decision-model-base-url" className="mb-1.5 block text-sm font-medium text-text-primary">
                Base URL
              </label>
              <input
                id="decision-model-base-url"
                type="url"
                required={isCustom}
                value={baseUrl}
                onChange={event => setBaseUrl(event.target.value)}
                placeholder="https://decisions.example.com/v1"
                className={inputClassName}
              />
              <p className="mt-1.5 text-xs text-text-secondary">Must serve the OpenAI-compatible Decisions API.</p>
            </div>
          ) : null}

          <div>
            <label htmlFor="decision-model-api-key" className="mb-1.5 block text-sm font-medium text-text-primary">
              API key
              {!requireApiKey ? <span className="font-normal text-text-secondary"> (optional)</span> : null}
            </label>
            <input
              id="decision-model-api-key"
              type="password"
              required={requireApiKey}
              value={apiKey}
              onChange={event => setApiKey(event.target.value)}
              placeholder={requireApiKey ? 'Enter API key' : 'Enter a new key'}
              autoFocus
              className={inputClassName}
            />
            {!requireApiKey ? (
              <p className="mt-1.5 text-xs text-text-secondary">
                Leave blank to keep the current key; enter a new one to replace it.
              </p>
            ) : null}
          </div>

          {!isCustom ? (
            <Accordion
              expanded={advancedOpen}
              onChange={(_event, next) => setAdvancedOpen(next)}
              className="rounded-md border border-border"
            >
              <AccordionSummary className="px-3 py-2.5">
                <span className="flex w-full items-center justify-between text-sm font-medium text-text-primary">
                  Advanced · custom endpoint
                  <Icon
                    name="chevron-down"
                    className={cn(
                      'size-4 shrink-0 text-text-secondary transition-transform duration-200',
                      advancedOpen ? 'rotate-0' : '-rotate-90',
                    )}
                  />
                </span>
              </AccordionSummary>
              <AccordionDetails className="space-y-1.5 border-t border-border px-3 pb-3 pt-4">
                <label htmlFor="decision-model-base-url" className="block text-sm font-medium text-text-primary">
                  Base URL
                </label>
                <input
                  id="decision-model-base-url"
                  type="url"
                  value={baseUrl}
                  onChange={event => setBaseUrl(event.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className={inputClassName}
                />
                <p className="text-xs text-text-secondary">Leave blank unless you use a regional or proxy endpoint.</p>
              </AccordionDetails>
            </Accordion>
          ) : null}
        </div>

        <div className="mt-6 space-y-3">
          {error ? <p className="text-failure-bg text-sm">{error}</p> : null}
          {blockedReason === undefined ? (
            <Button.Primary type="submit" size="large" disabled={busy} className="w-full shrink-0">
              Save
            </Button.Primary>
          ) : (
            // A disabled button swallows pointer events, so the tooltip hangs off a wrapper.
            <Tooltip
              content={blockedReason}
              side="top"
              className="max-w-xs whitespace-normal text-left"
              interactive={false}
            >
              <span className="block w-full cursor-not-allowed">
                <Button.Primary type="submit" size="large" disabled className="w-full shrink-0">
                  Save
                </Button.Primary>
              </span>
            </Tooltip>
          )}
        </div>
      </form>
    </CenteredModal>
  );
};

export default ConfigureDecisionModelForm;
