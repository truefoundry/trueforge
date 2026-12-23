'use client';

import { memo } from 'react';

import { contextSublabel } from '../../atoms/draft/DraftModelCatalogPanel.js';
import { Checkbox } from '../../atoms/primitives/Checkbox.js';

export type PickerModel = {
  fullName: string;
  id: string;
  name: string;
  contextLength?: number;
  maxOutputTokens?: number;
};

type OptionProps = {
  model: PickerModel;
  checked: boolean;
  onToggle: (name: string) => void;
};

/** One model row. Memoized so ticking a model re-renders only the rows whose state changed. */
const TenantModelPickerOption = memo(({ model, checked, onToggle }: OptionProps) => {
  const sublabel = contextSublabel({
    ...(model.contextLength === undefined ? {} : { contextLength: model.contextLength }),
    ...(model.maxOutputTokens === undefined ? {} : { maxOutputTokens: model.maxOutputTokens }),
  });
  return (
    <button
      type="button"
      role="option"
      aria-selected={checked}
      aria-label={model.id}
      className="flex w-full cursor-pointer items-center gap-3 px-3.5 py-2 text-left text-sm text-text-primary hover:bg-ghost-button-hover focus-visible:bg-ghost-button-hover focus-visible:outline-none"
      onClick={() => onToggle(model.fullName)}
    >
      <Checkbox checked={checked} className="size-4.5 rounded-[0.3125rem]" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate" title={model.id}>
          {model.id}
        </span>
        {sublabel === null ? null : <span className="truncate text-xs text-text-secondary">{sublabel}</span>}
      </span>
    </button>
  );
});
TenantModelPickerOption.displayName = 'TenantModelPickerOption';

export default TenantModelPickerOption;
