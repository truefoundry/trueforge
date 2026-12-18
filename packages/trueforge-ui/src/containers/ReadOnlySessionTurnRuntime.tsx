'use client';

import { AssistantRuntimeProvider, useExternalStoreRuntime, type ThreadMessageLike } from '@assistant-ui/react';
import { trueForgeExtras } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useMemo, type ReactNode } from 'react';

import { useServer } from '../server/ServerContext.js';
import { SlotsProvider, type SlotOverrides } from '../theme/SlotsProvider.js';
import { SessionReplayContext } from './sessionReplayContext.js';

/** Read-only assistant-ui runtime for one turn's projected messages. */
export function ReadOnlySessionTurnRuntime({
  sessionId,
  messages,
  slotOverrides,
  children,
}: {
  sessionId: string;
  messages: ThreadMessageLike[];
  slotOverrides?: SlotOverrides;
  children: ReactNode;
}) {
  const server = useServer();
  const extras = useMemo(
    () =>
      trueForgeExtras.provide({
        pendingApprovals: [],
        pendingToolResponses: [],
        pendingMcpAuth: null,
        resumeUnavailable: false,
        sandboxId: undefined,
        lastUsedModel: undefined,
        respondToToolApproval: async () => {},
        respondToToolResponse: async () => {},
        continueMcpAuth: async () => {},
        // Session detail is read-only for chat actions, but preview still loads turn sandbox files when the API allows it.
        downloadSandboxFile: async ({ turnId, path }) => {
          if (server.downloadSandboxFile == null) {
            throw new Error('Downloading a sandbox file requires AgentChatServer.downloadSandboxFile.');
          }
          return server.downloadSandboxFile({ sessionId, turnId, path });
        },
        cancel: async () => {},
        resetFromTurn: async () => {},
        reload: () => {},
        hasOlderHistory: false,
        isLoadingOlderHistory: false,
        loadOlderHistory: async () => {},
        draft: null,
      }),
    [server, sessionId],
  );

  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages,
    isRunning: false,
    convertMessage: message => message,
    onNew: async () => {},
    extras,
  });

  const tree = (
    <SessionReplayContext.Provider value={true}>
      <AssistantRuntimeProvider runtime={runtime}>{children}</AssistantRuntimeProvider>
    </SessionReplayContext.Provider>
  );
  if (slotOverrides == null) {
    return tree;
  }
  return <SlotsProvider overrides={slotOverrides}>{tree}</SlotsProvider>;
}
