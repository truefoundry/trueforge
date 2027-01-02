'use client';

import {
  MessageNotSentError,
  pickExternalStoreSharedOptions,
  type AppendMessage,
  type RemoteThreadListAdapter,
} from '@assistant-ui/core';
import { useExternalStoreRuntime, useRemoteThreadListRuntime, useRuntimeAdapters } from '@assistant-ui/core/react';
import { useAui, useAuiState } from '@assistant-ui/store';
import type { RefObject } from 'react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';

import {
  collectPendingToolResponses,
  derivePendingMcpAuth,
  deriveSandboxId,
  findLatestSessionSpecUpdate,
} from './collectPending.js';
import { buildUserMessageContent, extractEditedText, parseTurnIdFromMessageId } from './convertTurnMessages.js';
import { createDraftSessionBridge, DRAFT_SESSION_LAST_UPDATED_AT_HEADER } from './draft/draftSessionBridge.js';
import { createTrueForgeDraftThreadListAdapter } from './draft/trueforgeDraftThreadListAdapter.js';
import { useDraftAgentSpec } from './draft/useDraftAgentSpec.js';
import { buildSandboxDownloadRequest } from './sandboxDownload.js';
import { readDraftTrueforgeEnabled, type AgentChatServer, type AgentSpec } from './server/types.js';
import { trueForgeExtras } from './trueforgeExtras.js';
import { createTrueForgeThreadListAdapter } from './trueforgeThreadListAdapter.js';
import type { UseTrueForgeAgentRuntimeOptions } from './types.js';
import { resolveTrueForgeAgentRuntimeOptions } from './types.js';
import { useTrueForgeAgentMessages } from './useTrueForgeAgentMessages.js';

const TRUEFORGE_MCP_REQUEST_HEADER = 'x-tfg-trueforge-mcp';
const EMPTY_NAMED_DEFAULT_SPEC: AgentSpec = { model: { type: 'fixed', name: '' } };
const serverStoreIds = new WeakMap<AgentChatServer, number>();
let nextServerStoreId = 1;

function getServerStoreId(server: AgentChatServer): number {
  const existing = serverStoreIds.get(server);
  if (existing !== undefined) {
    return existing;
  }
  const id = nextServerStoreId;
  nextServerStoreId += 1;
  serverStoreIds.set(server, id);
  return id;
}

/**
 * Wraps the mode-specific adapter behind a stable object so assistant-ui does
 * not treat a draft/named mode switch as an adapter change (which would reset
 * loaded thread-list pages). Each call reads the ref, so behavior always
 * follows the current mode.
 */
function createDelegatingThreadListAdapter({
  adapterRef,
  storeKey,
}: {
  adapterRef: RefObject<RemoteThreadListAdapter>;
  storeKey: string;
}): RemoteThreadListAdapter {
  return {
    storeKey,
    list: params => adapterRef.current.list(params),
    initialize: threadId => adapterRef.current.initialize(threadId),
    fetch: threadId => adapterRef.current.fetch(threadId),
    rename: (remoteId, newTitle) => adapterRef.current.rename(remoteId, newTitle),
    updateCustom: (remoteId, custom) => adapterRef.current.updateCustom?.(remoteId, custom) ?? Promise.resolve(),
    archive: remoteId => adapterRef.current.archive(remoteId),
    delete: remoteId => adapterRef.current.delete(remoteId),
    generateTitle: (remoteId, messages) => adapterRef.current.generateTitle(remoteId, messages),
  };
}

function useTrueForgeAgentRuntimeImpl(
  options: ReturnType<typeof resolveTrueForgeAgentRuntimeOptions>,
  pendingAgentSpecRef: RefObject<AgentSpec | undefined>,
) {
  const { server, agent, adapters, onError, ...sharedOptions } = options;

  const draftBridgeRef = useRef(agent.mode === 'draft' ? createDraftSessionBridge(server) : null);
  if (agent.mode === 'draft' && draftBridgeRef.current == null) {
    draftBridgeRef.current = createDraftSessionBridge(server);
  }
  // Named sessions keep the same runtimeKey as New Chat; do not keep the draft
  // bridge armed or a fresh `{ model: { type: 'fixed', name: '' } }` will retrigger spec sync.
  const draftBridge = agent.mode === 'draft' ? draftBridgeRef.current : null;

  // Only attach a draftSessionId if the thread itself is mutable.
  // When browsing Chat History or switching to an immutable session, the shell
  // may still be in draft mode, but immutable chats have no draft spec to sync.
  const draftSessionId = useAuiState(state => {
    if (agent.mode !== 'draft') {
      return undefined;
    }
    const custom = state.threadListItem.custom;
    const isMutable = custom != null && typeof custom['isMutable'] === 'boolean' ? custom['isMutable'] : true;
    if (!isMutable) {
      return undefined;
    }
    return state.threadListItem.remoteId ?? undefined;
  });
  const sessionId = useAuiState(state => state.threadListItem.remoteId ?? undefined);
  const isMain = useAuiState(state => state.threads.mainThreadId === state.threadListItem.id);
  // On a hard refresh, the URL session runtime mounts before assistant-ui
  // promotes it to the main thread. Allow that one session to hydrate early.
  const isInitialSession = sessionId != null && sessionId === options.initialSessionId;

  const draftSpec = useDraftAgentSpec({
    draftSessionId,
    draftBridge,
    defaultAgentSpec: agent.mode === 'draft' ? agent.defaultAgentSpec : EMPTY_NAMED_DEFAULT_SPEC,
    onAgentSpecChange: agent.mode === 'draft' ? agent.onAgentSpecChange : undefined,
    onError,
  });

  const takeTurnHeaderTimestampRef = useRef(draftSpec.takeTurnHeaderTimestamp);
  const trueforgeEnabledRef = useRef(true);
  const draftTrueforgeEnabled = readDraftTrueforgeEnabled(draftSpec.agentSpec?.config) !== false;
  useLayoutEffect(() => {
    takeTurnHeaderTimestampRef.current = draftSpec.takeTurnHeaderTimestamp;
    trueforgeEnabledRef.current = draftTrueforgeEnabled;
  }, [draftSpec.takeTurnHeaderTimestamp, draftTrueforgeEnabled]);

  const getTurnHeaders = useCallback(async () => {
    if (agent.mode !== 'draft') {
      return undefined;
    }
    const updatedAt = await takeTurnHeaderTimestampRef.current();
    return {
      ...(trueforgeEnabledRef.current ? { [TRUEFORGE_MCP_REQUEST_HEADER]: 'true' } : {}),
      ...(updatedAt == null ? {} : { [DRAFT_SESSION_LAST_UPDATED_AT_HEADER]: updatedAt }),
    };
  }, [agent.mode]);

  const aui = useAui();
  const initializeSession = useCallback(() => aui.threadListItem.initialize(), [aui]);
  const runtimeAdapters = useRuntimeAdapters();

  const {
    messages,
    pendingApprovals,
    isRunning,
    resumeUnavailable,
    isLoading,
    isLoadingOlderHistory,
    hasOlderHistory,
    loadOlderHistory,
    sendTurn,
    cancel,
    respondToToolApproval,
    respondToToolResponse,
    continueMcpAuth,
    resumeRun,
    editFromTurn,
    resetFromTurn,
    resolveSandboxIdForTurn,
    lastUsedModel,
    retryLoad,
  } = useTrueForgeAgentMessages({
    server,
    sessionId,
    isMain,
    isInitialSession,
    onError,
    initializeSession,
    ...(agent.mode === 'draft' ? { getTurnHeaders } : {}),
  });

  useLayoutEffect(() => {
    if (agent.mode === 'draft' && draftSpec.agentSpec != null) {
      pendingAgentSpecRef.current = draftSpec.agentSpec;
    }
  }, [agent.mode, draftSpec.agentSpec, pendingAgentSpecRef]);

  const pendingToolResponses = useMemo(() => collectPendingToolResponses(messages), [messages]);
  const pendingMcpAuth = useMemo(() => derivePendingMcpAuth(messages), [messages]);
  const sandboxId = useMemo(() => deriveSandboxId(messages), [messages]);

  const sessionSpecUpdateId = useMemo(() => findLatestSessionSpecUpdate(messages), [messages]);
  const handledSessionSpecUpdateIdRef = useRef<string | undefined>(undefined);
  // Gate reloads on "has this session run in this mount", not on the current
  // isRunning flag. Stream teardown often applies the tool result and clears
  // isRunning in the same batch; marking the id handled while skipping reload
  // would drop that update permanently.
  const sawRunningInSessionRef = useRef(false);
  const trackedSessionIdRef = useRef(sessionId);
  const reloadAgentSpec = draftSpec.reloadAgentSpec;
  useEffect(() => {
    if (trackedSessionIdRef.current !== sessionId) {
      trackedSessionIdRef.current = sessionId;
      sawRunningInSessionRef.current = false;
      handledSessionSpecUpdateIdRef.current = undefined;
    }
    if (isRunning) {
      sawRunningInSessionRef.current = true;
    }
  }, [isRunning, sessionId]);
  useEffect(() => {
    if (sessionSpecUpdateId === undefined || sessionSpecUpdateId === handledSessionSpecUpdateIdRef.current) {
      return;
    }
    // Calls already in loaded history are reflected in the spec loaded with the session.
    if (!sawRunningInSessionRef.current) {
      handledSessionSpecUpdateIdRef.current = sessionSpecUpdateId;
      return;
    }
    handledSessionSpecUpdateIdRef.current = sessionSpecUpdateId;
    if (agent.mode === 'draft') {
      void reloadAgentSpec();
    }
  }, [agent.mode, reloadAgentSpec, sessionSpecUpdateId]);

  const downloadSandboxFile = useCallback(
    async ({ turnId, path }: { turnId: string; path: string }) => {
      if (server.downloadSandboxFile == null) {
        throw new Error('Downloading a sandbox file requires AgentChatServer.downloadSandboxFile.');
      }
      // Prefer the sandbox that was current as of this turn (paging in
      // older history if its reference predates the loaded window); the
      // session-wide latest covers turns projected without a record.
      // sandboxId stays best-effort — turn-scoped hosts resolve the
      // sandbox from turnId and need no sandboxId at all.
      const turnSandboxId = (await resolveSandboxIdForTurn(turnId)) ?? sandboxId;
      return await server.downloadSandboxFile(
        buildSandboxDownloadRequest({
          sessionId,
          turnId,
          path,
          ...(turnSandboxId != null ? { sandboxId: turnSandboxId } : {}),
        }),
      );
    },
    [server, sessionId, sandboxId, resolveSandboxIdForTurn],
  );

  const draftExtras = useMemo(() => {
    if (agent.mode !== 'draft') {
      return null;
    }
    return {
      agentSpec: draftSpec.agentSpec,
      draftSessionId: draftSpec.draftSessionId,
      isSpecLoading: draftSpec.isSpecLoading,
      isSpecSyncing: draftSpec.isSpecSyncing,
      specError: draftSpec.specError,
      specLoadFailed: draftSpec.specLoadFailed,
      updateAgentSpec: draftSpec.updateAgentSpec,
      flushAgentSpec: draftSpec.flushAgentSpec,
      adoptAgentSpec: draftSpec.adoptAgentSpec,
    };
  }, [agent.mode, draftSpec]);

  // resetFromTurn/branchFromTurn/sendTurn already report via onError.
  const resetFromTurnSafe = useCallback(
    (turnId: string) => resetFromTurn(turnId).catch(() => undefined),
    [resetFromTurn],
  );

  const refetchThread = useCallback(() => {
    retryLoad();
    return Promise.resolve();
  }, [retryLoad]);

  const extras = useMemo(
    () =>
      trueForgeExtras.provide({
        pendingApprovals,
        pendingToolResponses,
        pendingMcpAuth,
        resumeUnavailable,
        sandboxId,
        lastUsedModel,
        respondToToolApproval,
        respondToToolResponse,
        continueMcpAuth,
        downloadSandboxFile,
        cancel,
        resetFromTurn: resetFromTurnSafe,
        reload: retryLoad,
        hasOlderHistory,
        isLoadingOlderHistory,
        loadOlderHistory,
        draft: draftExtras,
      }),
    [
      cancel,
      continueMcpAuth,
      downloadSandboxFile,
      draftExtras,
      hasOlderHistory,
      isLoadingOlderHistory,
      lastUsedModel,
      loadOlderHistory,
      pendingApprovals,
      pendingMcpAuth,
      pendingToolResponses,
      resetFromTurnSafe,
      respondToToolApproval,
      respondToToolResponse,
      resumeUnavailable,
      retryLoad,
      sandboxId,
    ],
  );

  return useExternalStoreRuntime({
    ...pickExternalStoreSharedOptions(sharedOptions),
    messages,
    isRunning,
    isLoading,
    hasEarlier: hasOlderHistory,
    onLoadEarlier: loadOlderHistory,
    onRefetchThread: refetchThread,
    extras,
    adapters: {
      attachments: adapters?.attachments ?? runtimeAdapters?.attachments,
      speech: adapters?.speech,
      dictation: adapters?.dictation,
      voice: adapters?.voice,
      feedback: adapters?.feedback,
    },
    onNew: async (message: AppendMessage) => {
      if (!(message.startRun ?? message.role === 'user')) {
        return;
      }

      const userMessage = buildUserMessageContent(message);
      const preTurnFailed = { current: false };
      try {
        await sendTurn({
          userMessage,
          onPreTurnFailure: () => {
            preTurnFailed.current = true;
          },
        });
      } catch (error) {
        // When the turn fails before turn.created, MessageNotSentError tells
        // assistant-ui to restore text, quote, and attachments to the composer.
        if (preTurnFailed.current) {
          const notSent = new MessageNotSentError(error instanceof Error ? error.message : String(error));
          Object.assign(notSent, { cause: error });
          throw notSent;
        }
        throw error;
      }
    },
    onCancel: async () => {
      await cancel();
    },
    onRespondToToolApproval: respondToToolApproval,
    onResume: async () => {
      await resumeRun();
    },
    onEdit: async (message: AppendMessage) => {
      const sourceId = message.sourceId;
      if (sourceId == null) {
        throw new Error('Could not resolve edited user message.');
      }
      const turnId = parseTurnIdFromMessageId(sourceId);
      const editedText = extractEditedText(message);
      // editFromTurn/branchFromTurn/sendTurn already report via onError.
      await editFromTurn(turnId, editedText);
    },
  });
}

export function useTrueForgeAgentRuntime(options: UseTrueForgeAgentRuntimeOptions) {
  const resolved = resolveTrueForgeAgentRuntimeOptions(options);
  const { server, agent } = resolved;

  const pendingAgentSpecRef = useRef<AgentSpec | undefined>(
    agent.mode === 'draft' ? agent.defaultAgentSpec : undefined,
  );

  const listSessionsAgentId = resolved.listSessionsAgentId;
  const listSessionsCreatedByMe = resolved.listSessionsCreatedByMe;
  // Mode-specific adapter: rebuilt on draft/named switches, but never handed
  // to assistant-ui directly — it is reached through the delegating adapter below.
  const modeThreadListAdapter = useMemo(() => {
    if (agent.mode === 'draft') {
      return createTrueForgeDraftThreadListAdapter({
        server,
        defaultAgentSpec: agent.defaultAgentSpec,
        getAgentSpec: () => pendingAgentSpecRef.current ?? agent.defaultAgentSpec,
        ...(listSessionsAgentId == null ? {} : { listSessionsAgentId }),
        ...(listSessionsCreatedByMe == null ? {} : { listSessionsCreatedByMe }),
      });
    }
    return createTrueForgeThreadListAdapter({
      server,
      agentName: agent.agentName,
      ...(listSessionsAgentId == null ? {} : { listSessionsAgentId }),
      ...(listSessionsCreatedByMe == null ? {} : { listSessionsCreatedByMe }),
    });
  }, [agent, listSessionsAgentId, listSessionsCreatedByMe, server]);
  const modeThreadListAdapterRef = useRef(modeThreadListAdapter);
  useLayoutEffect(() => {
    modeThreadListAdapterRef.current = modeThreadListAdapter;
  }, [modeThreadListAdapter]);
  // Identity stays stable across mode switches; a new server or session
  // filter is a genuinely different list, so those do reset it.
  const threadListAdapter = useMemo(
    () =>
      createDelegatingThreadListAdapter({
        adapterRef: modeThreadListAdapterRef,
        storeKey: `trueforge:${String(getServerStoreId(server))}:${listSessionsAgentId ?? ''}:${String(Boolean(listSessionsCreatedByMe))}`,
      }),
    [listSessionsAgentId, listSessionsCreatedByMe, server],
  );

  return useRemoteThreadListRuntime({
    allowNesting: true,
    adapter: threadListAdapter,
    initialThreadId: resolved.initialSessionId,
    threadId: resolved.threadId,
    onThreadIdChange: resolved.onThreadIdChange,
    runtimeHook: () => useTrueForgeAgentRuntimeImpl(resolved, pendingAgentSpecRef),
  });
}
