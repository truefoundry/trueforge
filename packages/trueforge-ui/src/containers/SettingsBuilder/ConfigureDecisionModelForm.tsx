'use client';

import { useEffect, useState, type FormEvent } from 'react';

import { auiInputClass } from '../../atoms/lib/inputClasses.js';
import { Button } from '../../atoms/primitives/Button.js';
import { CenteredModal } from '../../atoms/primitives/CenteredModal.js';

export type DecisionModelDraft = {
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
  /** Prefills the model and endpoint. The API key is never autofilled. */
  initialModelId?: string;
  initialBaseUrl?: string;
  /** When false (editing), a blank API key keeps the existing one; a value replaces it. */
  requireApiKey?: boolean;
  busy?: boolean;
  error?: string | null;
};

const inputClassName = auiInputClass('h-11 shadow-sm');

const ConfigureDecisionModelForm = ({
  open,
  onOpenChange,
  onSave,
  title,
  description,
  initialModelId = '',
  initialBaseUrl = '',
  requireApiKey = true,
  busy = false,
  error,
}: ConfigureDecisionModelFormProps) => {
  const [modelId, setModelId] = useState(initialModelId);
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl);
  const [apiKey, setApiKey] = useState('');

  // The key is blank on every open: it is never echoed back.
  useEffect(() => {
    if (!open) return;
    setModelId(initialModelId);
    setBaseUrl(initialBaseUrl);
    setApiKey('');
  }, [open, initialModelId, initialBaseUrl]);

  const trimmedModelId = modelId.trim();
  const trimmedBaseUrl = baseUrl.trim();
  const trimmedKey = apiKey.trim();
  const isValid = trimmedModelId !== '' && trimmedBaseUrl !== '' && (!requireApiKey || trimmedKey !== '');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!isValid || busy) return;
    try {
      await onSave({ modelId: trimmedModelId, baseUrl: trimmedBaseUrl, apiKey: trimmedKey });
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

          <div>
            <label htmlFor="decision-model-base-url" className="mb-1.5 block text-sm font-medium text-text-primary">
              Base URL
            </label>
            <input
              id="decision-model-base-url"
              type="url"
              required
              value={baseUrl}
              onChange={event => setBaseUrl(event.target.value)}
              placeholder="https://decision-model.example.com/v1"
              className={inputClassName}
            />
          </div>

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
        </div>

        <div className="mt-6 space-y-3">
          {error ? <p className="text-failure-bg text-sm">{error}</p> : null}
          <Button.Primary type="submit" size="large" disabled={!isValid || busy} className="w-full shrink-0">
            Save
          </Button.Primary>
        </div>
      </form>
    </CenteredModal>
  );
};

export default ConfigureDecisionModelForm;
