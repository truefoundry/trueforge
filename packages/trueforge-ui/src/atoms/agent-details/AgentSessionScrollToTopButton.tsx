'use client';

import type { ComponentProps } from 'react';

import { Icon } from '../../icons/Icon.js';
import { auiButtonClass } from '../lib/buttonClasses.js';
import { cn } from '../lib/cn.js';

export type AgentSessionScrollToTopButtonProps = Omit<ComponentProps<'button'>, 'children' | 'aria-label'>;

export function AgentSessionScrollToTopButton({ className, ...props }: AgentSessionScrollToTopButtonProps) {
  return (
    <button
      type="button"
      aria-label="Scroll to top"
      title="Scroll to top"
      className={auiButtonClass({
        variant: 'ghost',
        size: 'icon',
        className: cn(
          'absolute right-4 bottom-4 z-20 h-5 w-5 rounded-full bg-black text-white shadow-xs hover:bg-black/80 [&_svg]:size-2.5',
          className,
        ),
      })}
      {...props}
    >
      <Icon name="arrow-up" />
    </button>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentSessionScrollToTopButton: typeof AgentSessionScrollToTopButton;
  }
}
