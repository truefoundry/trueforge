'use client';

import { useAuiState } from '@assistant-ui/react';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

import type { Artifact, ArtifactFile } from '../server/types.js';
import { isNewChatView } from '../utils/isNewChatView.js';

/** Files of a folder artifact; paths are relative to the folder root and `''` is the top level. */
export type FilePreviewFolder = {
  list: (path: string) => Promise<ArtifactFile[]>;
  loadFile: (path: string) => Promise<Blob>;
  /** Identity of the folder's contents; listings are cached under it, so a new version never reuses old ones. */
  cacheKey: string;
  /** File opened when the folder opens, so it never starts on an empty preview; relative to the folder root. */
  entryPoint: string;
};

export type SandboxFilePreviewTarget = {
  name: string;
  path: string;
  turnId: string;
  /** For a folder target this reads the entry file; the panel itself previews files picked through `folder`. */
  load: () => Promise<Blob>;
  folder?: FilePreviewFolder;
  /** Present for versioned artifacts so the preview header can offer Share. */
  artifact?: Artifact;
};

export type FilePreviewPresentation = 'panel' | 'full';

export type OpenFilePreviewOptions = {
  /** Defaults to `panel`. Share deep links on the artifacts page open maximized. */
  presentation?: FilePreviewPresentation;
};

type FilePreviewContextValue = {
  target: SandboxFilePreviewTarget | null;
  presentation: FilePreviewPresentation;
  open: (target: SandboxFilePreviewTarget, options?: OpenFilePreviewOptions) => void;
  close: () => void;
  setPresentation: (presentation: FilePreviewPresentation) => void;
};

const FilePreviewContext = createContext<FilePreviewContextValue | null>(null);
const FilePreviewTurnContext = createContext<string | undefined>(undefined);
const FilePreviewLoaderContext = createContext<((path: string) => Promise<Blob>) | null>(null);

function useFilePreviewStore(): FilePreviewContextValue {
  const [target, setTarget] = useState<SandboxFilePreviewTarget | null>(null);
  const [presentation, setPresentation] = useState<FilePreviewPresentation>('panel');

  const open = useCallback((next: SandboxFilePreviewTarget, options?: OpenFilePreviewOptions) => {
    setTarget(next);
    setPresentation(options?.presentation ?? 'panel');
  }, []);
  const close = useCallback(() => {
    setTarget(null);
    setPresentation('panel');
  }, []);

  return useMemo(
    () => ({ target, presentation, open, close, setPresentation }),
    [target, presentation, open, close, setPresentation],
  );
}

/** Preview state without assistant-ui. Session detail uses this while Thread (and its host) is unmounted. */
export function StandaloneFilePreviewProvider({ children }: { children: ReactNode }) {
  const value = useFilePreviewStore();
  return <FilePreviewContext.Provider value={value}>{children}</FilePreviewContext.Provider>;
}

export function FilePreviewProvider({ children }: { children: ReactNode }) {
  const value = useFilePreviewStore();
  const { close } = value;
  const threadId = useAuiState(state => state.threadListItem.id);
  const isNewChat = useAuiState(isNewChatView);

  // Local id changes for unsaved threads too. remoteId stays null until the session is stored.
  const previousThreadId = useRef(threadId);
  if (previousThreadId.current !== threadId) {
    previousThreadId.current = threadId;
    close();
  }

  const previousIsNewChat = useRef(isNewChat);
  if (previousIsNewChat.current !== isNewChat) {
    previousIsNewChat.current = isNewChat;
    if (isNewChat) close();
  }

  return <FilePreviewContext.Provider value={value}>{children}</FilePreviewContext.Provider>;
}

export function useFilePreview(): FilePreviewContextValue {
  const value = useContext(FilePreviewContext);
  if (value == null) {
    throw new Error('File preview is only available inside FilePreviewProvider.');
  }
  return value;
}

export function useOptionalFilePreview(): FilePreviewContextValue | null {
  return useContext(FilePreviewContext);
}

/** Uses the layout provider when the sidebar already owns preview state. */
export function FilePreviewBoundary({ children }: { children: ReactNode }) {
  const existing = useOptionalFilePreview();
  if (existing != null) return children;
  return <FilePreviewProvider>{children}</FilePreviewProvider>;
}

/** Binds artifact chips in one assistant message to the turn that wrote them. */
export function FilePreviewTurnScope({ turnId, children }: { turnId: string | undefined; children: ReactNode }) {
  return <FilePreviewTurnContext.Provider value={turnId}>{children}</FilePreviewTurnContext.Provider>;
}

export function useFilePreviewTurnId(): string | undefined {
  return useContext(FilePreviewTurnContext);
}

/** Turn-scoped sandbox read for artifact chips. Not a markdown prop, so opening a preview does not remount the message. */
export function FilePreviewLoaderScope({
  load,
  children,
}: {
  load: (path: string) => Promise<Blob>;
  children: ReactNode;
}) {
  return <FilePreviewLoaderContext.Provider value={load}>{children}</FilePreviewLoaderContext.Provider>;
}

export function useFilePreviewLoader(): ((path: string) => Promise<Blob>) | null {
  return useContext(FilePreviewLoaderContext);
}
