'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useToasterOptional } from '../containers/ToasterContainer.js';
import type { FilePreviewPresentation } from '../filePreview/FilePreviewContext.js';
import { useOptionalShellMode } from '../server/ShellModeContext.js';
import type { Artifact, ArtifactServer } from '../server/types.js';
import { artifactErrorMessage } from '../utils/artifactErrorMessage.js';
import { artifactIdFromRef, artifactRef } from '../utils/artifactRef.js';

type RoutePreview = {
  ref: string;
  presentation: FilePreviewPresentation;
  sourceKey: string;
};

type OpenPreview = (
  artifact: Artifact,
  options: {
    presentation: FilePreviewPresentation;
  },
) => void;

export function useArtifactRoutePreview({
  artifactServer,
  closePreview,
  openPreview,
  previewOpen,
}: {
  artifactServer: ArtifactServer;
  closePreview: () => void;
  openPreview: OpenPreview;
  previewOpen: boolean;
}): (artifact: Artifact) => void {
  const toaster = useToasterOptional();
  const shell = useOptionalShellMode();
  const setArtifactRef = shell?.setArtifactRef;
  const setSharedArtifactRef = shell?.setSharedArtifactRef;
  const artifactRouteRef = shell?.artifactRef ?? null;
  const sharedArtifactRouteRef = shell?.sharedArtifactRef ?? null;
  const routePreview = useMemo<RoutePreview | null>(() => {
    if (sharedArtifactRouteRef != null) {
      return {
        ref: sharedArtifactRouteRef,
        presentation: 'full',
        sourceKey: `shared:${sharedArtifactRouteRef}`,
      };
    }
    if (artifactRouteRef != null) {
      return {
        ref: artifactRouteRef,
        presentation: 'panel',
        sourceKey: `artifact:${artifactRouteRef}`,
      };
    }
    return null;
  }, [artifactRouteRef, sharedArtifactRouteRef]);
  // Include the route kind so the same artifact can switch between panel and full presentation.
  const openedSourceRef = useRef<string | null>(null);

  const clearArtifactRefs = useCallback(() => {
    setArtifactRef?.(null);
    setSharedArtifactRef?.(null);
  }, [setArtifactRef, setSharedArtifactRef]);

  const handleOpenPreview = useCallback(
    (artifact: Artifact) => {
      const ref = artifactRef(artifact);
      setArtifactRef?.(ref);
      const sourceKey = `artifact:${ref}`;
      openedSourceRef.current = sourceKey;
      openPreview(artifact, { presentation: 'panel' });
    },
    [openPreview, setArtifactRef],
  );

  // Normal deep links use the drawer; share links open maximized.
  useEffect(() => {
    if (routePreview == null) {
      if (openedSourceRef.current != null) {
        openedSourceRef.current = null;
        closePreview();
      }
      return;
    }
    if (routePreview.sourceKey === openedSourceRef.current) return;
    let cancelled = false;
    const loadUrlArtifactPreview = async () => {
      try {
        const artifact = await artifactServer.getArtifact({ id: artifactIdFromRef(routePreview.ref) });
        if (!cancelled) {
          openedSourceRef.current = routePreview.sourceKey;
          openPreview(artifact, {
            presentation: routePreview.presentation,
          });
        }
      } catch (caught) {
        if (cancelled) return;
        const friendly = artifactErrorMessage({ error: caught, fallback: '' });
        toaster?.showError(friendly === '' ? caught : new Error(friendly, { cause: caught }));
        clearArtifactRefs();
      }
    };
    loadUrlArtifactPreview().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [routePreview, artifactServer, openPreview, closePreview, clearArtifactRefs, toaster]);

  useEffect(() => {
    if (!previewOpen && openedSourceRef.current != null) {
      openedSourceRef.current = null;
      clearArtifactRefs();
    }
  }, [previewOpen, clearArtifactRefs]);

  return handleOpenPreview;
}
