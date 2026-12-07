'use client';

import { Icon } from '../../icons/Icon.js';
import { auiButtonClass } from '../lib/buttonClasses.js';
import { Button } from '../primitives/Button.js';

export type AutoAvailableCardProps = {
  onConfigure: () => void;
  onDismiss: () => void;
};

/** Non-modal corner card: Auto is an opt-in nudge, so it must not block the chat behind it. */
export function AutoAvailableCard({ onConfigure, onDismiss }: AutoAvailableCardProps) {
  return (
    <div
      role="status"
      aria-label="Auto model routing is available"
      className="font-sans-flex bg-primary-bg text-text-primary animate-in fade-in-0 slide-in-from-bottom-4 border-border fixed right-4 bottom-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-3 rounded-xl border p-4 shadow-lg dark:bg-card-bg"
    >
      <div className="flex items-start gap-3">
        <span className="bg-primary-button-bg/10 text-primary-button-bg flex size-9 shrink-0 items-center justify-center rounded-lg">
          <Icon name="welcome-sparkle" size="1.25em" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm leading-snug font-semibold">Auto model routing is available</div>
          <p className="text-text-secondary mt-1 text-sm leading-snug">
            Let TrueForge pick the best model for each task. Turn it on in Settings.
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss"
          title="Dismiss"
          className={auiButtonClass({ variant: 'ghost', size: 'icon' })}
          onClick={onDismiss}
        >
          <Icon name="xmark" />
        </button>
      </div>
      <div className="flex justify-end gap-2">
        <Button.Primary type="button" size="small" onClick={onConfigure}>
          Set up Auto
        </Button.Primary>
        <Button.Ghost type="button" size="small" onClick={onDismiss}>
          Maybe later
        </Button.Ghost>
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    AutoAvailableCard: typeof AutoAvailableCard;
  }
}
