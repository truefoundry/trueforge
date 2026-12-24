'use client';

import type { ComponentProps } from 'react';

import { Icon } from '../../icons/Icon.js';
import { cn } from '../lib/cn.js';

export type AgentSessionScrollToTopButtonProps = Omit<ComponentProps<'button'>, 'children' | 'aria-label'>;

export function AgentSessionScrollToTopButton({ className, ...props }: AgentSessionScrollToTopButtonProps) {
  return (
    <button
      type="button"
      aria-label="Scroll to top"
      title="Scroll to top"
      className={cn(
        // Light gray so the control stays quiet over session replay; hover darkens it slightly.
        'absolute right-4 bottom-4 z-20 inline-flex size-8 items-center justify-center rounded-full text-text-secondary hover:bg-ghost-button-hover hover:text-text-primary',
        className,
      )}
      {...props}
    >
      <Icon name="arrow-up" size="1.25rem" />
    </button>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentSessionScrollToTopButton: typeof AgentSessionScrollToTopButton;
  }
}
