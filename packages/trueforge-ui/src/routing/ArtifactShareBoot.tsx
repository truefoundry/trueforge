'use client';

import { useEffect } from 'react';

import { isArtifactsChromeEnabled } from '../server/serverChrome.js';
import { useOptionalArtifactServer, useServerCapabilities } from '../server/ServerContext.js';
import { useShellMode } from '../server/ShellModeContext.js';
import { clearSharedArtifactSearch, readSharedArtifactSearch } from '../utils/artifactShareUrl.js';

/** Opens a shared artifact preview from the share query when the host has no `withRouter`. */
export function ArtifactShareBoot() {
  const { setArtifactsOpen, setSharedArtifactRef } = useShellMode();
  const artifacts = useOptionalArtifactServer();
  const capabilities = useServerCapabilities();
  const artifactsEnabled = isArtifactsChromeEnabled({ artifacts, capabilities });

  useEffect(() => {
    // Opening is ignored until capabilities enable artifacts, so the query stays until then.
    if (!artifactsEnabled) return;
    const ref = readSharedArtifactSearch(window.location.search);
    if (ref == null) return;
    clearSharedArtifactSearch();
    setArtifactsOpen(true);
    setSharedArtifactRef(ref);
  }, [artifactsEnabled, setArtifactsOpen, setSharedArtifactRef]);

  return null;
}
