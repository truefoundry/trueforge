'use client';

import { MAX_AUTO_CANDIDATE_MODELS } from '../../atoms/draft/autoModel.js';
import { cn } from '../../atoms/lib/cn.js';
import { Button } from '../../atoms/primitives/Button.js';
import type { AutoTurnOnState } from './useAutoSelection.js';

/** Sticky footer while Auto is being turned on: the pick count, what blocks saving, and the save that enables Auto. */
const AutoTurnOnBar = ({ turnOn }: { turnOn: AutoTurnOnState }) => (
  <div className="sticky bottom-0 z-10 mt-auto flex items-center justify-between gap-4 rounded-xl border border-border bg-card-bg px-4 py-3 shadow-md">
    <div className="flex min-w-0 flex-col gap-0.5">
      <p className="text-xs text-text-secondary">
        {turnOn.selectedCount} of {MAX_AUTO_CANDIDATE_MODELS} selected
      </p>
      {turnOn.status.text ? (
        <p role="status" className={cn('text-xs', turnOn.status.warning ? 'text-warning-bg' : 'text-text-secondary')}>
          {turnOn.status.text}
        </p>
      ) : null}
    </div>
    <Button.Primary type="button" disabled={!turnOn.canTurnOn} onClick={turnOn.onTurnOn}>
      Turn on Auto
    </Button.Primary>
  </div>
);

export default AutoTurnOnBar;
