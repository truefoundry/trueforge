'use client';

import { AssistantRuntimeProvider, useAuiState } from '@assistant-ui/react';
import {
  trueForgeAttachmentAdapter,
  useTrueForgeAgentRuntime,
  type TrueForgeAgentConfig,
  type UseTrueForgeAgentRuntimeOptions,
} from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback, useMemo, type ReactNode } from 'react';

import { UI_SESSION_SOURCE_METADATA } from '../atoms/lib/sessionSource.js';
import { useComposerBusyFailureNotifier } from '../hooks/useComposerBusyState.js';
import { ActiveSessionPermissionsProvider } from '../hooks/useResourcePermissions.js';
import { useSyncSessionTitle } from '../hooks/useSyncSessionTitle.js';
import type { AgentUIServer } from '../server/types.js';
import { ToasterProvider, useToaster } from './ToasterContainer.js';

type RuntimeAdapters = NonNullable<UseTrueForgeAgentRuntimeOptions['adapters']>;

/** Mounted with the runtime, not the thread view: opening Settings or Sessions unmounts the thread mid-poll. */
function SessionTitleSync() {
  useSyncSessionTitle();
  return null;
}

function ActiveSessionPermissionScope({
  locallyCreatedSessionIds,
  children,
}: {
  locallyCreatedSessionIds: ReadonlySet<string>;
  children: ReactNode;
}) {
  const remoteId = useAuiState(state => state.threadListItem.remoteId);
  return (
    <ActiveSessionPermissionsProvider
      sessionId={remoteId}
      assumeManage={remoteId != null && locallyCreatedSessionIds.has(remoteId)}
    >
      {children}
    </ActiveSessionPermissionsProvider>
  );
}

function runtimeServer({
  server,
  locallyCreatedSessionIds,
}: {
  server: AgentUIServer;
  locallyCreatedSessionIds: Set<string>;
}): AgentUIServer {
  return {
    ...server,
    async createSession(request) {
      const session = await server.createSession({
        ...request,
        metadata: { ...request.metadata, ...UI_SESSION_SOURCE_METADATA },
      });
      locallyCreatedSessionIds.add(session.id);
      return session;
    },
    async listSessions(request) {
      // Keep builder (`tfg.is_create_agent`) sessions so history can reopen them in Agent Builder.
      return server.listSessions({
        ...request,
        metadata: { ...request?.metadata, ...UI_SESSION_SOURCE_METADATA },
      });
    },
  };
}

export type TrueForgeChatProviderProps = {
  server: AgentUIServer;
  initialSessionId?: string;
  adapters?: RuntimeAdapters;
  onError?: (error: unknown) => void;
  children: ReactNode;
  /** Discriminated agent source. Prefer over legacy `agentName`. */
  agent?: TrueForgeAgentConfig;
  /** Legacy named-agent shorthand. Prefer `agent: { mode: "named", agentName }`. */
  agentName?: string;
  /** Forwarded to `listSessions({ agentId })` for history filtering. */
  listSessionsAgentId?: string;
};

function ChatRuntimeScope({
  server,
  agent,
  agentName,
  listSessionsAgentId,
  initialSessionId,
  adapters,
  onError,
  children,
}: {
  server: AgentUIServer;
  agent?: TrueForgeAgentConfig;
  agentName?: string;
  listSessionsAgentId?: string;
  initialSessionId?: string;
  adapters?: RuntimeAdapters;
  onError?: (error: unknown) => void;
  children: ReactNode;
}) {
  const { showError } = useToaster();
  const reportError = onError ?? showError;
  const { Provider: ComposerBusyFailureProvider, notify: notifyBusyFailure } = useComposerBusyFailureNotifier();
  const localSessionState = useMemo(() => ({ server, ids: new Set<string>() }), [server]);
  const locallyCreatedSessionIds = localSessionState.ids;
  const historyServer = useMemo(
    () => runtimeServer({ server, locallyCreatedSessionIds }),
    [locallyCreatedSessionIds, server],
  );
  // composer.send() is void and swallows onNew rejections; clear optimistic
  // busy when the runtime reports a pre-stream failure (e.g. createSession).
  const resolvedOnError = useCallback(
    (error: unknown) => {
      notifyBusyFailure();
      reportError(error);
    },
    [notifyBusyFailure, reportError],
  );

  const runtime = useTrueForgeAgentRuntime({
    server: historyServer,
    agent,
    agentName,
    listSessionsAgentId,
    listSessionsCreatedByMe: true,
    initialSessionId,
    onError: resolvedOnError,
    adapters: {
      ...adapters,
      attachments: adapters?.attachments ?? trueForgeAttachmentAdapter,
    },
  });

  return (
    <ComposerBusyFailureProvider>
      <AssistantRuntimeProvider runtime={runtime}>
        <SessionTitleSync />
        <ActiveSessionPermissionScope locallyCreatedSessionIds={locallyCreatedSessionIds}>
          {children}
        </ActiveSessionPermissionScope>
      </AssistantRuntimeProvider>
    </ComposerBusyFailureProvider>
  );
}

/**
 * Chat shell: wires `useTrueForgeAgentRuntime` from `server` and provides
 * assistant-ui + error toasts.
 */
export function TrueForgeChatProvider(props: TrueForgeChatProviderProps) {
  const { server, initialSessionId, adapters, onError, children, agent, agentName, listSessionsAgentId } = props;

  return (
    <ToasterProvider>
      <ChatRuntimeScope
        server={server}
        agent={agent}
        agentName={agentName}
        listSessionsAgentId={listSessionsAgentId}
        initialSessionId={initialSessionId}
        adapters={adapters}
        onError={onError}
      >
        {children}
      </ChatRuntimeScope>
    </ToasterProvider>
  );
}
