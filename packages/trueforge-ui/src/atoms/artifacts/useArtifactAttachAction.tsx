'use client';

import { useOptionalArtifactServer } from '../../server/ServerContext.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import type { DraftComposerAction } from '../draft/DraftComposerActionsMenu.js';

/** Plus-menu row that opens the artifacts submenu. Null when the host has no artifacts. */
export function useArtifactAttachAction({
  onClose,
  onSelect,
}: {
  onClose: () => void;
  onSelect?: () => void;
}): DraftComposerAction | null {
  const artifactServer = useOptionalArtifactServer();
  const ArtifactsSubmenuPanel = useSlot('ArtifactsSubmenuPanel');
  if (artifactServer == null) return null;

  return {
    id: 'artifacts',
    label: 'Add from artifacts',
    icon: 'gallery-horizontal-end',
    ...(onSelect === undefined ? {} : { onSelect }),
    submenu: <ArtifactsSubmenuPanel onClose={onClose} />,
  };
}
