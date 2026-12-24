import type { HTMLAttributes } from 'react';

import { Icon } from '../../icons/Icon.js';
import { cn } from '../lib/cn.js';

export type AlertVariant = 'warning' | 'info' | 'success' | 'destructive';

export type AlertProps = HTMLAttributes<HTMLDivElement> & {
  variant?: AlertVariant;
  /** Registered icon name; defaults to the variant's icon. */
  icon?: string;
};

const VARIANT_STYLES: Record<AlertVariant, string> = {
  warning: 'border-warning-bg/40 bg-warning-bg/10 text-warning-bg',
  info: 'border-primary-button-bg/30 bg-primary-button-bg/10 text-primary-button-bg',
  success: 'border-success-bg/30 bg-success-bg/10 text-success-bg',
  destructive: 'border-failure-bg/30 bg-failure-bg/10 text-failure-bg',
};

const VARIANT_ICONS: Record<AlertVariant, string> = {
  warning: 'circle-exclamation',
  info: 'info',
  success: 'circle-check',
  destructive: 'circle-exclamation',
};

/** Inline message box for consequences or status the user should read in place. */
export function Alert({ variant = 'warning', icon, role, className, children, ...props }: AlertProps) {
  return (
    <div
      {...props}
      data-slot="alert"
      data-variant={variant}
      // Errors interrupt screen readers; every other variant waits its turn.
      role={role ?? (variant === 'destructive' ? 'alert' : 'status')}
      className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-xs', VARIANT_STYLES[variant], className)}
    >
      <Icon name={icon ?? VARIANT_ICONS[variant]} className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
