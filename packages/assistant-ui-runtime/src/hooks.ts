'use client';

import { useAui, useAuiState } from '@assistant-ui/store';
import { useCallback, useMemo } from 'react';

import { MESSAGE_CUSTOM_KEY } from './messageCustomMetadata.js';
import type { ModelMessageEvent } from './server/index.js';
import type { RespondToToolApprovalOptions } from './toolApproval.js';
import type { RespondToToolResponseOptions } from './toolResponse.js';
import {
  EMPTY_DRAFT_EXTRAS,
  getTrueForgeExtras,
  useTrueForgeRuntimeExtrasSelector,
  type PendingApproval,
  type PendingToolResponse,
  type TrueForgeDraftRuntimeExtras,
} from './trueforgeExtras.js';

const EMPTY_APPROVALS: PendingApproval[] = [];
const EMPTY_TOOL_RESPONSES: PendingToolResponse[] = [];

const notReadySync = (): never => {
  throw new Error('TrueForge runtime is not ready yet');
};

const notReadyAsync = (): Promise<never> => Promise.reject(new Error('TrueForge runtime is not ready yet'));

/** Pending tool approvals plus a respond action. */
export const useTrueForgeApprovals = () => {
  const pending = useTrueForgeRuntimeExtrasSelector(extras => extras?.pendingApprovals ?? EMPTY_APPROVALS);
  const respond = useTrueForgeRuntimeExtrasSelector(extras => extras?.respondToToolApproval ?? notReadySync);

  return useMemo(() => ({ pending, respond }), [pending, respond]);
};

/** Pending ask-user tool responses plus a respond action. */
export const useTrueForgeToolResponses = () => {
  const pending = useTrueForgeRuntimeExtrasSelector(extras => extras?.pendingToolResponses ?? EMPTY_TOOL_RESPONSES);
  const respond = useTrueForgeRuntimeExtrasSelector(extras => extras?.respondToToolResponse ?? notReadySync);

  return useMemo(() => ({ pending, respond }), [pending, respond]);
};

/** Pending MCP OAuth plus a continue action. */
export const useTrueForgeMcpAuth = () => {
  const pending = useTrueForgeRuntimeExtrasSelector(extras => extras?.pendingMcpAuth ?? null);
  const continueAuth = useTrueForgeRuntimeExtrasSelector(extras => extras?.continueMcpAuth ?? notReadyAsync);

  return useMemo(() => ({ pending, continue: continueAuth }), [pending, continueAuth]);
};

/** Returns a function to respond to a tool approval from any render context. */
export const useTrueForgeRespondToToolApproval = () => {
  const aui = useAui();
  return useCallback(
    (response: RespondToToolApprovalOptions) => getTrueForgeExtras(aui).respondToToolApproval(response),
    [aui],
  );
};

/** Returns a function to respond to a pending tool response from any render context. */
export const useTrueForgeRespondToToolResponse = () => {
  const aui = useAui();
  return useCallback(
    (response: RespondToToolResponseOptions) => getTrueForgeExtras(aui).respondToToolResponse(response),
    [aui],
  );
};

/** Returns a function to continue after MCP OAuth from any render context. */
export const useTrueForgeContinueMcpAuth = () => {
  const aui = useAui();
  return useCallback(() => getTrueForgeExtras(aui).continueMcpAuth(), [aui]);
};

/** Current sandboxId for this session, if a sandbox has been created. */
export const useTrueForgeSandboxId = (): string | undefined =>
  useTrueForgeRuntimeExtrasSelector(extras => extras?.sandboxId);

/** The model this conversation's latest model message ran on, whether Auto routed it or the agent fixed it. */
export const useTrueForgeLastUsedModel = (): ModelMessageEvent['model'] =>
  useTrueForgeRuntimeExtrasSelector(extras => extras?.lastUsedModel);

/** Turn that produced the message being rendered. Only defined inside a message scope. */
export const useTrueForgeTurnId = (): string | undefined =>
  useAuiState(state => {
    const turnId = state.message.metadata.custom[MESSAGE_CUSTOM_KEY.TURN_ID];
    return typeof turnId === 'string' ? turnId : undefined;
  });

/**
 * Returns a function to download a file the current turn wrote to its sandbox. Must be called
 * from a message scope, since the artifact belongs to the turn that rendered it.
 * Does not require extras `sandboxId` — turn-scoped hosts resolve the sandbox from `turnId`.
 */
export const useTrueForgeDownloadSandboxFile = () => {
  const aui = useAui();
  const turnId = useTrueForgeTurnId();
  return useCallback(
    (path: string) => {
      if (turnId == null) {
        throw new Error('Downloading a sandbox file requires a message scope to resolve its turn.');
      }
      return getTrueForgeExtras(aui).downloadSandboxFile({ turnId, path });
    },
    [aui, turnId],
  );
};

/** Returns a function to cancel the current run from any render context. */
export const useTrueForgeCancel = () => {
  const aui = useAui();
  return useCallback(() => getTrueForgeExtras(aui).cancel(), [aui]);
};

/** Returns a function to reload (retry) the current session from any render context. */
export const useTrueForgeReload = () => {
  const aui = useAui();
  return useCallback(() => {
    getTrueForgeExtras(aui).reload();
  }, [aui]);
};

/** Older history pagination state plus a load-more action for scroll-up. */
export const useTrueForgeHistoryPagination = () => {
  const hasOlderHistory = useTrueForgeRuntimeExtrasSelector(extras => extras?.hasOlderHistory ?? false);
  const isLoadingOlderHistory = useTrueForgeRuntimeExtrasSelector(extras => extras?.isLoadingOlderHistory ?? false);
  const loadOlderHistory = useTrueForgeRuntimeExtrasSelector(extras => extras?.loadOlderHistory ?? notReadyAsync);

  return useMemo(
    () => ({
      hasOlderHistory,
      isLoadingOlderHistory,
      loadOlderHistory,
    }),
    [hasOlderHistory, isLoadingOlderHistory, loadOlderHistory],
  );
};

/**
 * True while a turn runs that this server cannot stream, so its result will not
 * arrive in this client. Falls back to `false` on runtimes that predate the flag.
 */
export const useTrueForgeResumeUnavailable = () =>
  useTrueForgeRuntimeExtrasSelector(extras => extras?.resumeUnavailable ?? false);

/** Returns a function to reset (re-submit) a user turn from any render context. */
export const useTrueForgeResetFromTurn = () => {
  const aui = useAui();
  return useCallback((turnId: string) => getTrueForgeExtras(aui).resetFromTurn(turnId), [aui]);
};

/** Current draft agent spec and sync state (draft mode only). */
export const useTrueForgeAgentSpec = () => {
  const extras = useTrueForgeRuntimeExtrasSelector(value => value?.draft ?? null);

  return useMemo(() => ({ ...EMPTY_DRAFT_EXTRAS, ...extras }), [extras]);
};

/** Returns a draft spec updater from any render context. */
export const useTrueForgeUpdateAgentSpec = () => {
  const aui = useAui();
  return useCallback(
    (update: Parameters<TrueForgeDraftRuntimeExtras['updateAgentSpec']>[0]) =>
      getTrueForgeExtras(aui).draft?.updateAgentSpec(update),
    [aui],
  );
};

/** Flushes any pending draft-spec synchronization before a coordinated write. */
export const useTrueForgeFlushAgentSpec = () => {
  const aui = useAui();
  return useCallback(() => getTrueForgeExtras(aui).draft?.flushAgentSpec() ?? Promise.resolve(), [aui]);
};

/** Adopts a spec already persisted by another server operation without syncing again. */
export const useTrueForgeAdoptAgentSpec = () => {
  const aui = useAui();
  return useCallback(
    (request: Parameters<TrueForgeDraftRuntimeExtras['adoptAgentSpec']>[0]) =>
      getTrueForgeExtras(aui).draft?.adoptAgentSpec(request),
    [aui],
  );
};
