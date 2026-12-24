'use client';

import { Icon } from '../../icons/Icon.js';
import { cn } from '../lib/cn.js';

export type CheckboxProps = {
  checked: boolean;
  /** Partial selection: draws a dash and is shown as unchecked-filled. */
  indeterminate?: boolean;
  className?: string;
};

/**
 * Presentational checkbox box. Callers own the interactive element and its checked semantics,
 * so this stays `aria-hidden`.
 */
export function Checkbox({ checked, indeterminate = false, className }: CheckboxProps) {
  const filled = checked || indeterminate;
  return (
    <span
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-sm border transition-colors',
        filled
          ? 'border-primary-button-bg bg-primary-button-bg text-primary-button-text'
          : 'border-text-secondary/60 bg-input-box-bg',
        className,
      )}
      aria-hidden
    >
      {indeterminate ? (
        <span className="h-0.5 w-2 rounded-full bg-current" />
      ) : checked ? (
        <Icon name="check" className="size-3" />
      ) : null}
    </span>
  );
}
