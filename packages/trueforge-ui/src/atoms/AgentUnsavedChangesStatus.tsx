'use client';

import { useAgentHasUnsavedChanges } from '../hooks/useAgentHasUnsavedChanges.js';
import { useSaveAgentVisible } from '../hooks/useChatChromeActionsVisible.js';
import { useSlot } from '../theme/SlotsProvider.js';

export type AgentUnsavedChangesStatusProps = {
  /** Pass the same value as `SaveAgentButton` so the status matches what Save stores. */
  instructionsOverride?: string;
};

// Rendered as its own header item so layouts can place it before every action button.
export function AgentUnsavedChangesStatus({ instructionsOverride }: AgentUnsavedChangesStatusProps) {
  const UnsavedChangesIndicator = useSlot('UnsavedChangesIndicator');
  const hasUnsavedChanges = useAgentHasUnsavedChanges(instructionsOverride);
  const visible = useSaveAgentVisible();
  return visible && hasUnsavedChanges ? <UnsavedChangesIndicator /> : null;
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentUnsavedChangesStatus: typeof AgentUnsavedChangesStatus;
  }
}
