'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

import { PushArtifactStatus } from '../atoms/artifacts/PushArtifactResult.js';

type PushArtifactSandboxCoverageValue = {
  /** Pass `null` when the chip unmounts so a stale ready/loading entry cannot keep sandbox hidden. */
  report: (toolCallId: string, status: PushArtifactStatus | null) => void;
  /** True when a push preview can stand in for the message's sandbox_artifacts fences. */
  hideSandboxArtifacts: boolean;
};

const PushArtifactSandboxCoverageContext = createContext<PushArtifactSandboxCoverageValue | null>(null);

type ThreadPushArtifactCoverageValue = {
  report: (args: { messageId: string; toolCallId: string; status: PushArtifactStatus | null }) => void;
  byMessage: ReadonlyMap<string, ReadonlyMap<string, PushArtifactStatus>>;
};

const ThreadPushArtifactCoverageContext = createContext<ThreadPushArtifactCoverageValue | null>(null);

function computeHideSandboxArtifacts(
  hasSavedPushes: boolean,
  entries: ReadonlyMap<string, PushArtifactStatus> | undefined,
): boolean {
  if (!hasSavedPushes) return false;
  // Optimistic hide while chips mount so the happy path does not flash both UIs.
  if (entries == null || entries.size === 0) return true;
  return [...entries.values()].some(
    status => status === PushArtifactStatus.Ready || status === PushArtifactStatus.Loading,
  );
}

/**
 * Thread-scoped coverage store for row-virtualized threads where an assistant message's
 * text body and footer push-artifact chips render as separate virtual rows.
 */
export function ThreadPushArtifactCoverageProvider({ children }: { children: ReactNode }) {
  const [byMessage, setByMessage] = useState<ReadonlyMap<string, ReadonlyMap<string, PushArtifactStatus>>>(
    () => new Map(),
  );

  const report = useCallback(
    ({
      messageId,
      toolCallId,
      status,
    }: {
      messageId: string;
      toolCallId: string;
      status: PushArtifactStatus | null;
    }) => {
      setByMessage(prev => {
        const current = prev.get(messageId);
        if (status == null) {
          if (current == null || !current.has(toolCallId)) return prev;
          const nextMessage = new Map(current);
          nextMessage.delete(toolCallId);
          const next = new Map(prev);
          if (nextMessage.size === 0) next.delete(messageId);
          else next.set(messageId, nextMessage);
          return next;
        }
        if (current?.get(toolCallId) === status) return prev;
        const nextMessage = new Map(current);
        nextMessage.set(toolCallId, status);
        const next = new Map(prev);
        next.set(messageId, nextMessage);
        return next;
      });
    },
    [],
  );

  const value = useMemo(() => ({ report, byMessage }), [report, byMessage]);

  return (
    <ThreadPushArtifactCoverageContext.Provider value={value}>{children}</ThreadPushArtifactCoverageContext.Provider>
  );
}

/** Binds a single virtual row to its message's slice of `ThreadPushArtifactCoverageProvider`. */
export function MessagePushArtifactCoverageBoundary({
  messageId,
  hasSavedPushes,
  children,
}: {
  messageId: string;
  hasSavedPushes: boolean;
  children: ReactNode;
}) {
  const threadStore = useContext(ThreadPushArtifactCoverageContext);
  const reportForThread = threadStore?.report;
  const messageEntries = threadStore?.byMessage.get(messageId);

  const report = useCallback(
    (toolCallId: string, status: PushArtifactStatus | null) => {
      reportForThread?.({ messageId, toolCallId, status });
    },
    [messageId, reportForThread],
  );

  const hideSandboxArtifacts = useMemo(() => {
    return computeHideSandboxArtifacts(hasSavedPushes, messageEntries);
  }, [hasSavedPushes, messageEntries]);

  const value = useMemo(() => ({ report, hideSandboxArtifacts }), [report, hideSandboxArtifacts]);

  return (
    <PushArtifactSandboxCoverageContext.Provider value={value}>{children}</PushArtifactSandboxCoverageContext.Provider>
  );
}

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
  const [byId, setById] = useState<ReadonlyMap<string, PushArtifactStatus>>(() => new Map());

  // Chips call this with loading/ready/unavailable as they resolve, and null on unmount.
  // Returning the same Map reference when nothing changed avoids re-rendering the message tree.
  const report = useCallback((toolCallId: string, status: PushArtifactStatus | null) => {
    setById(prev => {
      if (status == null) {
        // Chip left the tree — drop its entry so a prior ready cannot keep sandbox hidden forever.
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
    return computeHideSandboxArtifacts(hasSavedPushes, byId);
  }, [hasSavedPushes, byId]);

  const value = useMemo(() => ({ report, hideSandboxArtifacts }), [report, hideSandboxArtifacts]);

  return (
    <PushArtifactSandboxCoverageContext.Provider value={value}>{children}</PushArtifactSandboxCoverageContext.Provider>
  );
}

export function usePushArtifactSandboxCoverage(): PushArtifactSandboxCoverageValue | null {
  return useContext(PushArtifactSandboxCoverageContext);
}
