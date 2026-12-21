'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

type SessionArtifactsPanelValue = {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Reset visit state when the shell stays mounted across a session switch. */
  resetIfSessionChanged: (sessionId: string | null) => void;
  markLiveRun: () => void;
  clearLiveRun: () => void;
  hadLiveRun: () => boolean;
  /** Returns ids not seen this session visit and records them as seen. */
  claimUnseenToolCallIds: (toolCallIds: readonly string[]) => string[];
};

const SessionArtifactsPanelContext = createContext<SessionArtifactsPanelValue | null>(null);

/** Shared by the header toggle and the thread so both agree on whether the artifacts card is shown. Starts closed so no listing is fetched until the user asks for it. */
export function SessionArtifactsPanelProvider({
  children,
  defaultOpen = false,
}: {
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const sessionIdRef = useRef<string | null | undefined>(undefined);
  const liveRunRef = useRef(false);
  const seenSavedToolCallIdsRef = useRef(new Set<string>());
  const resetIfSessionChanged = useCallback((sessionId: string | null) => {
    if (sessionIdRef.current !== sessionId) {
      sessionIdRef.current = sessionId;
      liveRunRef.current = false;
      seenSavedToolCallIdsRef.current = new Set();
    }
  }, []);
  const markLiveRun = useCallback(() => {
    liveRunRef.current = true;
  }, []);
  const clearLiveRun = useCallback(() => {
    liveRunRef.current = false;
  }, []);
  const hadLiveRun = useCallback(() => liveRunRef.current, []);
  const claimUnseenToolCallIds = useCallback((toolCallIds: readonly string[]) => {
    const unseen = toolCallIds.filter(id => !seenSavedToolCallIdsRef.current.has(id));
    for (const id of unseen) seenSavedToolCallIdsRef.current.add(id);
    return unseen;
  }, []);
  const value = useMemo(
    () => ({
      open,
      setOpen,
      resetIfSessionChanged,
      markLiveRun,
      clearLiveRun,
      hadLiveRun,
      claimUnseenToolCallIds,
    }),
    [open, resetIfSessionChanged, markLiveRun, clearLiveRun, hadLiveRun, claimUnseenToolCallIds],
  );
  return <SessionArtifactsPanelContext.Provider value={value}>{children}</SessionArtifactsPanelContext.Provider>;
}

/** Null when the host mounts the thread without the shell; the card then stays always shown, with no toggle. */
export function useOptionalSessionArtifactsPanel(): SessionArtifactsPanelValue | null {
  return useContext(SessionArtifactsPanelContext);
}
