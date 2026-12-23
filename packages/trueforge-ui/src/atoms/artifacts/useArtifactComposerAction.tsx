'use client';

import { parseArtifactAttachment } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useEffect, useMemo } from 'react';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { useAui, useAuiState } from '../../assistant-ui.js';
import { useArtifactsAttachEnabled } from '../../hooks/useArtifactsAttachEnabled.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import type { DraftComposerAction } from '../draft/DraftComposerActionsMenu.js';

function useClearArtifactAttachments({ enabled, settled }: { enabled: boolean; settled: boolean }) {
  const aui = useAui();
  const attachments = useAuiState(state => state.composer.attachments);

  useEffect(() => {
    // While capabilities or the named spec are still loading, leave chips alone so they do not vanish and return.
    if (!settled || enabled) return;
    for (const attachment of attachments) {
      if (parseArtifactAttachment(attachment) == null) continue;
      void aui.composer().attachment({ id: attachment.id }).remove();
    }
  }, [attachments, aui, enabled, settled]);
}

/**
 * Plus-menu action for attaching saved artifacts. Null when tenant artifacts chrome
 * is off or the current agent/chat has Artifacts turned off.
 */
export function useArtifactComposerAction(): DraftComposerAction | null {
  const ComposerArtifactsPanel = useSlot('ComposerArtifactsPanel');
  const track = useTrackAnalytics();
  const { enabled, settled } = useArtifactsAttachEnabled();

  useClearArtifactAttachments({ enabled, settled });

  return useMemo(() => {
    if (!enabled) return null;
    return {
      id: 'attach-artifacts',
      label: 'Add artifact',
      icon: 'gallery-horizontal-end',
      onSelect: () => {
        track(AnalyticsEvents.Composer.ADD_MENU_ITEM_SELECTED, { item: 'attach-artifacts' });
      },
      submenu: <ComposerArtifactsPanel />,
    };
  }, [ComposerArtifactsPanel, enabled, track]);
}
