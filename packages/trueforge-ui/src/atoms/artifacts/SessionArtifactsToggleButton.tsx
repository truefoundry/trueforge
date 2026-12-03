'use client';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { useAuiState } from '../../assistant-ui.js';
import { useSessionArtifactsSupported } from '../../containers/SessionArtifactsContainer.js';
import { useOptionalSessionArtifactsPanel } from '../../containers/SessionArtifactsPanelContext.js';
import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { Button } from '../primitives/Button.js';

/** Header control that shows or hides the session artifacts card. Hidden when the card cannot show, so it never flips an empty column. */
export function SessionArtifactsToggleButton() {
  const panel = useOptionalSessionArtifactsPanel();
  const supported = useSessionArtifactsSupported();
  const track = useTrackAnalytics();
  const queryClient = useServerQueryClient();
  const sessionId = useAuiState(state => state.threadListItem.remoteId);

  if (panel == null || !supported) return null;

  const { open, setOpen } = panel;

  const toggleArtifacts = () => {
    track(AnalyticsEvents.Artifact.SESSION_CARD_TOGGLED, { open: !open });
    // The listing is not polled while closed, so opening marks it stale and the reopened query refetches.
    if (!open && sessionId != null && sessionId !== '') {
      void queryClient.invalidateQueries({ queryKey: queryKeys.artifacts.session(sessionId) });
    }
    setOpen(!open);
  };

  return (
    <Button.Ghost
      type="button"
      // The card column only exists at lg and up, so the control is hidden below it.
      className="hidden lg:inline-flex"
      aria-pressed={open}
      title={open ? 'Hide artifacts' : 'Show artifacts'}
      onClick={toggleArtifacts}
    >
      <Icon name="gallery-horizontal-end" />
      Artifacts
    </Button.Ghost>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    SessionArtifactsToggleButton: typeof SessionArtifactsToggleButton;
  }
}
