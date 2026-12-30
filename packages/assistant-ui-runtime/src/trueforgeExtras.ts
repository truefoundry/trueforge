'use client';

import '@assistant-ui/core';
import type { AssistantClient, AssistantState } from '@assistant-ui/store';
import { useAuiState } from '@assistant-ui/store';
import type { McpAuthRequiredEvent, ModelMessageEvent } from './server/index.js';

import type { PendingApproval, PendingToolResponse } from './collectPending.js';
import type { AgentSpecUpdate } from './draft/agentSpec.js';
import type { AgentSpec } from './server/types.js';
import type { RespondToToolApprovalOptions } from './toolApproval.js';
import type { RespondToToolResponseOptions } from './toolResponse.js';

export type { PendingApproval, PendingToolResponse };

export interface TrueForgeDraftRuntimeExtras {
  agentSpec: AgentSpec | null;
  draftSessionId: string | undefined;
  isSpecLoading: boolean;
  isSpecSyncing: boolean;
  specError: unknown;
  /** True when the stored draft spec failed to load, so agentSpec is only the seed. */
  specLoadFailed: boolean;
  updateAgentSpec: (update: AgentSpecUpdate) => void;
  flushAgentSpec: () => Promise<void>;
  adoptAgentSpec: (request: { agentSpec: AgentSpec; updatedAt?: string }) => void;
}

export interface TrueForgeRuntimeExtras {
  pendingApprovals: PendingApproval[];
  pendingToolResponses: PendingToolResponse[];
  pendingMcpAuth: { mcpServers: McpAuthRequiredEvent['mcpServers'] } | null;
  /** True when a turn is running that this server cannot stream to the client. */
  resumeUnavailable: boolean;
  sandboxId: string | undefined;
  /** The model the conversation's latest model message ran on; undefined before any message reports one. */
  lastUsedModel: ModelMessageEvent['model'];
  respondToToolApproval: (response: RespondToToolApprovalOptions) => Promise<void>;
  respondToToolResponse: (response: RespondToToolResponseOptions) => Promise<void>;
  continueMcpAuth: () => Promise<void>;
  downloadSandboxFile: (req: { turnId: string; path: string }) => Promise<Blob>;
  cancel: () => Promise<void>;
  resetFromTurn: (turnId: string) => Promise<void>;
  reload: () => void;
  hasOlderHistory: boolean;
  isLoadingOlderHistory: boolean;
  loadOlderHistory: () => Promise<void>;
  draft: TrueForgeDraftRuntimeExtras | null;
}

const extrasBrandSymbol = Symbol('useTrueForgeAgentRuntime extras');

const isTrueForgeExtras = (extras: unknown): extras is TrueForgeRuntimeExtras =>
  typeof extras === 'object' && extras !== null && extrasBrandSymbol in extras;

const extrasBrand = {
  provide: (value: TrueForgeRuntimeExtras): TrueForgeRuntimeExtras => {
    Object.defineProperty(value, extrasBrandSymbol, {
      value: true,
      enumerable: false,
      configurable: true,
    });
    return value;
  },
  is: isTrueForgeExtras,
  tryGet: (extras: unknown): TrueForgeRuntimeExtras | undefined => (isTrueForgeExtras(extras) ? extras : undefined),
};

export const EMPTY_DRAFT_EXTRAS: TrueForgeDraftRuntimeExtras = {
  agentSpec: null,
  draftSessionId: undefined,
  isSpecLoading: false,
  isSpecSyncing: false,
  specError: null,
  specLoadFailed: false,
  updateAgentSpec: () => {
    throw new Error('Draft agent extras are only available in draft mode.');
  },
  flushAgentSpec: () => Promise.reject(new Error('Draft agent extras are only available in draft mode.')),
  adoptAgentSpec: () => {
    throw new Error('Draft agent extras are only available in draft mode.');
  },
};

function isCallable(value: unknown): value is (this: object, ...args: unknown[]) => unknown {
  return typeof value === 'function';
}

function readExtrasFromThreadClient(threadClient: unknown): TrueForgeRuntimeExtras | undefined {
  if (threadClient == null || (typeof threadClient !== 'object' && typeof threadClient !== 'function')) {
    return undefined;
  }
  const getState: unknown = Reflect.get(threadClient, 'getState');
  if (!isCallable(getState)) {
    return undefined;
  }
  const state: unknown = Reflect.apply(getState, threadClient, []);
  if (state == null || typeof state !== 'object') {
    return undefined;
  }
  return extrasBrand.tryGet(Reflect.get(state, 'extras'));
}

function resolveScopeClient(container: object, key: string): unknown {
  const accessor: unknown = Reflect.get(container, key);
  if (accessor == null) {
    return undefined;
  }
  // v0.15+ scope accessors expose methods as properties (and remain callable).
  if (typeof accessor === 'object' || typeof accessor === 'function') {
    if (isCallable(Reflect.get(accessor, 'getState'))) {
      return accessor;
    }
    if (isCallable(accessor)) {
      return Reflect.apply(accessor, container, []);
    }
  }
  return undefined;
}

function readMainThreadExtrasFromThreads(container: object): TrueForgeRuntimeExtras | undefined {
  const threadsClient = resolveScopeClient(container, 'threads');
  if (threadsClient == null || (typeof threadsClient !== 'object' && typeof threadsClient !== 'function')) {
    return undefined;
  }
  const getState: unknown = Reflect.get(threadsClient, 'getState');
  if (!isCallable(getState)) {
    return undefined;
  }
  const threadsState: unknown = Reflect.apply(getState, threadsClient, []);
  if (threadsState == null || typeof threadsState !== 'object') {
    return undefined;
  }
  const mainThread: unknown = Reflect.get(threadsState, 'main');
  if (mainThread == null || typeof mainThread !== 'object') {
    return undefined;
  }
  return extrasBrand.tryGet(Reflect.get(mainThread, 'extras'));
}

/**
 * Resolves TrueForge extras from the current thread or, inside nested readonly
 * sub-agent threads (`ReadonlyThreadProvider`, which shadows `thread` but not
 * `threads`), from `threads.main`. Falls back to prototype ancestors for
 * synthetic test clients that shadow `thread` via `Object.create(parent)`.
 */
export function tryGetTrueForgeExtras(client: AssistantClient): TrueForgeRuntimeExtras | undefined {
  try {
    const direct = readExtrasFromThreadClient(resolveScopeClient(client, 'thread'));
    if (direct != null) {
      return direct;
    }
  } catch {
    // Missing thread scope on root or partial clients.
  }

  try {
    const fromMain = readMainThreadExtrasFromThreads(client);
    if (fromMain != null) {
      return fromMain;
    }
  } catch {
    // Standalone thread clients without a thread list have no `threads` scope.
  }

  let current: object | null = Reflect.getPrototypeOf(client);
  const seen = new Set<object>([client]);
  while (current != null && current !== Object.prototype && !seen.has(current)) {
    seen.add(current);
    try {
      const fromAncestor = readExtrasFromThreadClient(resolveScopeClient(current, 'thread'));
      if (fromAncestor != null) {
        return fromAncestor;
      }
    } catch {
      // RootAssistantClient proxies throw on missing scope accessors.
    }
    current = Reflect.getPrototypeOf(current);
  }

  return undefined;
}

export function getTrueForgeExtras(client: AssistantClient): TrueForgeRuntimeExtras {
  const extras = tryGetTrueForgeExtras(client);
  if (extras == null) {
    throw new Error('The current thread is not backed by the useTrueForgeAgentRuntime runtime.');
  }
  return extras;
}

function resolveExtrasFromState(state: AssistantState): TrueForgeRuntimeExtras | undefined {
  return extrasBrand.tryGet(state.optional.thread?.extras) ?? extrasBrand.tryGet(state.optional.threads?.main.extras);
}

/**
 * Selects a slice of TrueForge extras through `useAuiState` so callers only
 * re-render when their selected value changes, including inside nested readonly
 * sub-agent threads where `thread` is shadowed but `threads.main` points to the root.
 */
export function useTrueForgeRuntimeExtrasSelector<S>(select: (extras: TrueForgeRuntimeExtras | undefined) => S): S {
  return useAuiState(state => select(resolveExtrasFromState(state)));
}

/**
 * Resolves TrueForge extras from the active thread or root thread list, including
 * inside nested readonly sub-agent renderers (`PartPrimitive.Messages`).
 */
export function useTrueForgeRuntimeExtras(): TrueForgeRuntimeExtras | undefined {
  return useAuiState(resolveExtrasFromState);
}

function useTrueForgeExtrasApi(): TrueForgeRuntimeExtras;
function useTrueForgeExtrasApi<S>(select: (extras: TrueForgeRuntimeExtras) => S, fallback?: S): S;
function useTrueForgeExtrasApi<S>(select?: (extras: TrueForgeRuntimeExtras) => S, fallback?: S): unknown {
  const hasFallback = arguments.length >= 2;
  return useAuiState(state => {
    const extras = resolveExtrasFromState(state);
    if (extras == null) {
      if (hasFallback) {
        return fallback;
      }
      throw new Error('The current thread is not backed by the useTrueForgeAgentRuntime runtime.');
    }
    return select != null ? select(extras) : extras;
  });
}

/**
 * Brand + provide/tryGet from assistant-ui; get/use resolve root TrueForge extras
 * even inside nested readonly sub-agent threads.
 */
export const trueForgeExtras = {
  provide: extrasBrand.provide,
  is: extrasBrand.is,
  tryGet: extrasBrand.tryGet,
  get: getTrueForgeExtras,
  use: useTrueForgeExtrasApi,
};
