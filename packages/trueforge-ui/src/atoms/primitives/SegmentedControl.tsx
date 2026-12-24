'use client';

import { cn } from '../lib/cn.js';
import { Button } from './Button.js';

export type SegmentedControlProps<T extends string> = {
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  'aria-label': string;
  className?: string;
};

/** Small button group for switching between views of the same content. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  'aria-label': ariaLabel,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div role="group" aria-label={ariaLabel} className={cn('flex items-center gap-1', className)}>
      {options.map(option => {
        const selected = option.value === value;
        // One component type for both states, so the clicked button keeps keyboard focus.
        return (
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
      })}
    </div>
  );
}
