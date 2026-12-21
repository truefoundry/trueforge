'use client';

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

type SessionArtifactsPanelValue = {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Saved `push_artifact` ids already handled for this session; outlives the thread view so returning mid-run does not reopen a closed panel. */
  seenSavedToolCallIdsFor: (sessionId: string | null) => Set<string>;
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
  const seenRef = useRef<{ sessionId: string | null; ids: Set<string> }>({ sessionId: null, ids: new Set() });
  const seenSavedToolCallIdsFor = useCallback((sessionId: string | null) => {
    const seen = seenRef.current;
    // A new chat gets its remote id mid-run (null to id), which keeps the ids it already handled.
    if (seen.sessionId != null && seen.sessionId !== sessionId) seenRef.current = { sessionId, ids: new Set() };
    else seen.sessionId = sessionId;
    return seenRef.current.ids;
  }, []);
  const value = useMemo(() => ({ open, setOpen, seenSavedToolCallIdsFor }), [open, seenSavedToolCallIdsFor]);
  return <SessionArtifactsPanelContext.Provider value={value}>{children}</SessionArtifactsPanelContext.Provider>;
}

/** Null when the host mounts the thread without the shell; the card then stays always shown, with no toggle. */
export function useOptionalSessionArtifactsPanel(): SessionArtifactsPanelValue | null {
  return useContext(SessionArtifactsPanelContext);
}
