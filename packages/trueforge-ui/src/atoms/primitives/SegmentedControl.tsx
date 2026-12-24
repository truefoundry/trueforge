'use client';

import { Icon } from '../../icons/Icon.js';
import { cn } from '../lib/cn.js';
import { Button } from './Button.js';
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
  /** Shows each option as an icon button with the label as its tooltip and accessible name. */
  iconOnly?: boolean;
  className?: string;
};

/** Small button group for switching between views of the same content. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  'aria-label': ariaLabel,
  iconOnly = false,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div role="group" aria-label={ariaLabel} className={cn('flex items-center gap-1', className)}>
      {options.map(option => {
        const selected = option.value === value;
        // One component type for both states, so the clicked button keeps keyboard focus.
        const button =
          iconOnly && option.icon != null ? (
            <Button
              key={option.value}
              type="button"
              variant={selected ? 'secondary' : 'ghost'}
              size="icon"
              aria-pressed={selected}
              aria-label={option.label}
              className="h-7 w-7"
              onClick={() => onChange(option.value)}
            >
              <Icon name={option.icon} size={14} />
            </Button>
          ) : (
            <Button
              key={option.value}
              type="button"
              variant={selected ? 'secondary' : 'ghost'}
              size="small"
              aria-pressed={selected}
              className="shrink-0"
              onClick={() => onChange(option.value)}
            >
              {option.label}
            </Button>
          );
        return iconOnly && option.icon != null ? (
          <LightTooltip key={option.value} title={option.label} side="bottom">
            {button}
          </LightTooltip>
        ) : (
          button
        );
      })}
    </div>
  );
}
