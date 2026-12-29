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

export type FilePreviewTab = {
  key: string;
  target: SandboxFilePreviewTarget;
  /** File picked inside a folder target; `null` shows its entry file. */
  pickedPath: string | null;
};

/** Identity of an opened file, so opening it again returns to its tab instead of adding one. */
export function filePreviewKey({ turnId, path }: Pick<SandboxFilePreviewTarget, 'turnId' | 'path'>): string {
  return `${turnId}:${path}`;
}

type FilePreviewState = {
  tabs: FilePreviewTab[];
  activeKey: string | null;
  presentation: FilePreviewPresentation;
};

const CLOSED_STATE: FilePreviewState = { tabs: [], activeKey: null, presentation: 'panel' };

function withOpenedTab(state: FilePreviewState, target: SandboxFilePreviewTarget): FilePreviewTab[] {
  const key = filePreviewKey(target);
  if (!state.tabs.some(tab => tab.key === key)) return [...state.tabs, { key, target, pickedPath: null }];
  return state.tabs.map(tab => (tab.key === key ? { ...tab, target } : tab));
}

function withoutTab(state: FilePreviewState, key: string): FilePreviewState {
  const index = state.tabs.findIndex(tab => tab.key === key);
  if (index === -1) return state;
  const tabs = state.tabs.filter(tab => tab.key !== key);
  if (tabs.length === 0) return CLOSED_STATE;
  if (state.activeKey !== key) return { ...state, tabs };
  // Closing the tab on screen moves to the one that took its place, or the new last tab.
  return { ...state, tabs, activeKey: tabs[Math.min(index, tabs.length - 1)]?.key ?? null };
}

type FilePreviewContextValue = {
  /** File of the active tab; `null` when the preview is closed. */
  target: SandboxFilePreviewTarget | null;
  tabs: FilePreviewTab[];
  activeTab: FilePreviewTab | null;
  presentation: FilePreviewPresentation;
  /** Adds a tab for the file, or returns to its tab when it is already open. */
  open: (target: SandboxFilePreviewTarget, options?: OpenFilePreviewOptions) => void;
  /** Closes the preview and all its tabs. */
  close: () => void;
  selectTab: (key: string) => void;
  closeTab: (key: string) => void;
  selectFolderFile: (pick: { tabKey: string; path: string }) => void;
  setPresentation: (presentation: FilePreviewPresentation) => void;
};

const FilePreviewContext = createContext<FilePreviewContextValue | null>(null);
const FilePreviewTurnContext = createContext<string | undefined>(undefined);
const FilePreviewLoaderContext = createContext<((path: string) => Promise<Blob>) | null>(null);

function useFilePreviewStore(): FilePreviewContextValue {
  const [state, setState] = useState<FilePreviewState>(CLOSED_STATE);

  const open = useCallback((next: SandboxFilePreviewTarget, options?: OpenFilePreviewOptions) => {
    setState(current => ({
      tabs: withOpenedTab(current, next),
      activeKey: filePreviewKey(next),
      presentation: options?.presentation ?? 'panel',
    }));
  }, []);
  const close = useCallback(() => setState(CLOSED_STATE), []);
  const selectTab = useCallback((key: string) => setState(current => ({ ...current, activeKey: key })), []);
  const closeTab = useCallback((key: string) => setState(current => withoutTab(current, key)), []);
  const selectFolderFile = useCallback(({ tabKey, path }: { tabKey: string; path: string }) => {
    setState(current => ({
      ...current,
      tabs: current.tabs.map(tab => (tab.key === tabKey ? { ...tab, pickedPath: path } : tab)),
    }));
  }, []);
  const setPresentation = useCallback(
    (presentation: FilePreviewPresentation) => setState(current => ({ ...current, presentation })),
    [],
  );
  const activeTab = state.tabs.find(tab => tab.key === state.activeKey) ?? null;

  return useMemo(
    () => ({
      target: activeTab?.target ?? null,
      tabs: state.tabs,
      activeTab,
      presentation: state.presentation,
      open,
      close,
      selectTab,
      closeTab,
      selectFolderFile,
      setPresentation,
    }),
    [state, activeTab, open, close, selectTab, closeTab, selectFolderFile, setPresentation],
  );
}

/** Preview state without assistant-ui. Session detail uses this while Thread (and its host) is unmounted. */
export function StandaloneFilePreviewProvider({ scopeKey, children }: { scopeKey: string; children: ReactNode }) {
  const value = useFilePreviewStore();
  // When the viewed session changes while this stays mounted, its tabs would otherwise list another session's files.
  const previousScopeKey = useRef(scopeKey);
  if (previousScopeKey.current !== scopeKey) {
    previousScopeKey.current = scopeKey;
    value.close();
  }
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
