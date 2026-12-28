'use client';

import { Icon } from '../../icons/Icon.js';
import { cn } from '../lib/cn.js';
import { LightTooltip } from './Tooltip.js';

export type SegmentedControlOption<T extends string> = {
  value: T;
  label: string;
  /** Icon name, shown instead of the label when `iconOnly` is set. */
  icon?: string;
};

export type SegmentedControlProps<T extends string> = {
  options: readonly SegmentedControlOption<T>[];
  value: T;
  onChange: (value: T) => void;
  'aria-label': string;
  /** Shows each option as an icon with the label as its tooltip and accessible name. */
  iconOnly?: boolean;
  className?: string;
};

const SEGMENT_CLASS =
  'inline-flex cursor-pointer items-center justify-center rounded-sm text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus-ring';
const SELECTED_SEGMENT_CLASS = 'bg-dropdown-selected-item-bg text-dropdown-selected-item-text shadow-sm';

/** Options joined in one bordered group for switching between views of the same content. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  'aria-label': ariaLabel,
  iconOnly = false,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn('inline-flex h-7 items-center rounded-md border border-border bg-primary-bg p-0.5', className)}
    >
      {options.map(option => {
        const selected = option.value === value;
        // One element type for both states, so the clicked button keeps keyboard focus.
        const showIcon = iconOnly && option.icon != null;
        const button = (
          <button
            type="button"
            aria-pressed={selected}
            aria-label={showIcon ? option.label : undefined}
            onClick={() => onChange(option.value)}
            className={cn(
              SEGMENT_CLASS,
              showIcon ? 'size-6' : 'h-6 shrink-0 px-2 text-xs font-medium',
              selected && SELECTED_SEGMENT_CLASS,
            )}
          >
            {showIcon ? <Icon name={option.icon ?? ''} size={14} /> : option.label}
          </button>
        );
        return showIcon ? (
          <LightTooltip key={option.value} title={option.label} side="bottom">
            {button}
          </LightTooltip>
        ) : (
          <span key={option.value} className="inline-flex">
            {button}
          </span>
        );
      })}
    </div>
  );
}
