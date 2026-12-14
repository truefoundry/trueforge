'use client';

import { useMemo } from 'react';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { useOptionalArtifactServer, useServerCapabilities } from '../../server/ServerContext.js';
import { isArtifactsChromeEnabled } from '../../server/serverChrome.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import type { DraftComposerAction } from '../draft/DraftComposerActionsMenu.js';

/**
 * Plus-menu action for attaching saved artifacts. Null when artifacts chrome is off.
 */
export function useArtifactComposerAction(): DraftComposerAction | null {
  const ComposerArtifactsPanel = useSlot('ComposerArtifactsPanel');
  const artifactServer = useOptionalArtifactServer();
  const capabilities = useServerCapabilities();
  const track = useTrackAnalytics();
  const enabled = isArtifactsChromeEnabled({ artifacts: artifactServer, capabilities });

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
