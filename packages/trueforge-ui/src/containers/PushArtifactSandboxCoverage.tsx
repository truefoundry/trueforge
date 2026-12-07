'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

type PushPreviewStatus = 'loading' | 'ready' | 'unavailable';

type PushArtifactSandboxCoverageValue = {
  /** Pass `null` when the chip unmounts so a stale ready/loading entry cannot keep sandbox hidden. */
  report: (toolCallId: string, status: PushPreviewStatus | null) => void;
  /** True when a push preview can stand in for the message's sandbox_artifacts fences. */
  hideSandboxArtifacts: boolean;
};

const PushArtifactSandboxCoverageContext = createContext<PushArtifactSandboxCoverageValue | null>(null);

/**
 * Coordinates push_artifact chips with markdown sandbox downloads in the same message.
 * Hide sandbox fences only while at least one mounted push preview is loading or ready; if
 * every chip is unavailable (no ArtifactServer / getArtifact failed), keep the sandbox downloads.
 */
export function PushArtifactSandboxCoverageProvider({
  hasSavedPushes,
  children,
}: {
  hasSavedPushes: boolean;
  children: ReactNode;
}) {
  const [byId, setById] = useState<ReadonlyMap<string, PushPreviewStatus>>(() => new Map());

  const report = useCallback((toolCallId: string, status: PushPreviewStatus | null) => {
    setById(prev => {
      if (status == null) {
        if (!prev.has(toolCallId)) return prev;
        const next = new Map(prev);
        next.delete(toolCallId);
        return next;
      }
      if (prev.get(toolCallId) === status) return prev;
      const next = new Map(prev);
      next.set(toolCallId, status);
      return next;
    });
  }, []);

  const hideSandboxArtifacts = useMemo(() => {
    if (!hasSavedPushes) return false;
    // Optimistic hide while chips mount so the happy path does not flash both UIs.
    if (byId.size === 0) return true;
    return [...byId.values()].some(status => status === 'ready' || status === 'loading');
  }, [hasSavedPushes, byId]);

  const value = useMemo(() => ({ report, hideSandboxArtifacts }), [report, hideSandboxArtifacts]);

  return (
    <PushArtifactSandboxCoverageContext.Provider value={value}>{children}</PushArtifactSandboxCoverageContext.Provider>
  );
}

export function usePushArtifactSandboxCoverage(): PushArtifactSandboxCoverageValue | null {
  return useContext(PushArtifactSandboxCoverageContext);
}
