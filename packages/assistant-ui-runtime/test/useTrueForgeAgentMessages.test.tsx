// @vitest-environment jsdom
import type { ThreadMessage } from '@assistant-ui/core';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentChatServer, Turn } from '../src/server/index.js';
import { TOOL_APPROVAL_POLICY_ACTION_TYPE } from '../src/server/index.js';

import { collectPendingApprovals, collectPendingToolResponses } from '../src/collectPending.js';
import { ROOT_THREAD_ID } from '../src/constants.js';
import { prependOlderSessionHistory } from '../src/convertTurnMessages.js';
import { buildRootAssistantContent, ingestTurnEvent, PeerThreadFoldState } from '../src/foldPeerThreads.js';
import { loadSessionSnapshot } from '../src/loadSessionSnapshot.js';
import { MESSAGE_CUSTOM_KEY } from '../src/messageCustomMetadata.js';
import { createEmptySessionSnapshot, replaceSessionSnapshot, type SessionSnapshot } from '../src/sessionSnapshot.js';
import { delayReconnect } from '../src/streamReconnect.js';
import { resumeTurnStream, streamTurnContent } from '../src/streamTurn.js';
import { messageHasPendingApprovals } from '../src/toolApproval.js';
import { messageHasPendingResponses, toolResponseMessageCustom, toolResponseStatus } from '../src/toolResponse.js';
import { useTrueForgeAgentMessages } from '../src/useTrueForgeAgentMessages.js';

vi.mock('../src/loadSessionSnapshot.js', () => ({
  loadSessionSnapshot: vi.fn(),
}));

vi.mock('../src/streamTurn.js', () => ({
  streamTurnContent: vi.fn(),
  resumeTurnStream: vi.fn(),
}));

vi.mock('../src/streamReconnect.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/streamReconnect.js')>();
  return {
    ...actual,
    delayReconnect: vi.fn(async (signal: AbortSignal) => {
      if (signal.aborted) {
        const error = new Error('Aborted');
        error.name = 'AbortError';
        throw error;
      }
    }),
  };
});

vi.mock('../src/convertTurnMessages.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/convertTurnMessages.js')>();
  // Wrapped so tests can stub older-history paging; defaults to the real one.
  return {
    ...actual,
    prependOlderSessionHistory: vi.fn(actual.prependOlderSessionHistory),
  };
});

const mockServer = {
  cancelSession: vi.fn().mockResolvedValue(undefined),
  sendTurnEvents: vi.fn().mockResolvedValue([]),
  listTurns: vi.fn(),
  getTurn: vi.fn(),
  // Present so resume-capable paths are exercised; resumeTurnStream is mocked.
  subscribeToTurn: vi.fn(),
} as unknown as AgentChatServer;

function snapshotWithAssistantMessage(
  message: Extract<ThreadMessage, { role: 'assistant' }>,
  extra?: Partial<SessionSnapshot>,
): SessionSnapshot {
  const turnId = message.id.replace(/-assistant$/, '');
  return replaceSessionSnapshot(createEmptySessionSnapshot(), {
    activeStream: {
      turnId,
      segmentStatus: 'paused',
      update: {
        content: [...message.content],
        status: message.status,
        metadata: { custom: message.metadata.custom },
      },
    },
    ...extra,
  });
}

function snapshotWithUserTurn(userText: string): SessionSnapshot {
  const createdAt = new Date().toISOString();
  return replaceSessionSnapshot(createEmptySessionSnapshot(), {
    turns: [
      {
        id: 'turn-1',
        userText,
        createdAt,
        state: {
          status: 'done',
          requiredActions: [],
          completedAt: createdAt,
        },
        input: [{ type: 'user.message', content: userText }],
      },
    ],
  });
}

function snapshotWithAskUserPendingInFold(): SessionSnapshot {
  const fold = new PeerThreadFoldState();
  const turnId = 'turn-ask';

  ingestTurnEvent(fold, {
    type: 'model.message',
    id: 'model-1',
    createdAt: new Date().toISOString(),
    threadId: ROOT_THREAD_ID,
    toolCalls: [
      {
        id: 'question-1',
        type: 'function',
        function: {
          name: 'ask_user_question',
          arguments: JSON.stringify({
            question: 'Pick one',
            options: ['A', 'B'],
          }),
        },
        toolInfo: { type: 'trueforge-system', name: 'ask_user_question' },
      },
    ],
  });

  ingestTurnEvent(fold, {
    type: 'tool.response_required',
    id: 'resp-req-1',
    createdAt: new Date().toISOString(),
    threadId: ROOT_THREAD_ID,
    toolCalls: [{ id: 'question-1', sourceEventId: 'model-1' }],
  });

  const content = buildRootAssistantContent(fold);

  return replaceSessionSnapshot(createEmptySessionSnapshot(), {
    fold,
    pendingUser: {
      turnId,
      content: 'ask me a question',
      createdAt: new Date(),
    },
    activeStream: {
      turnId,
      segmentStatus: 'paused',
      update: {
        content,
        status: toolResponseStatus(),
        metadata: { custom: toolResponseMessageCustom(ROOT_THREAD_ID) },
      },
    },
  });
}

function snapshotWithMcpApprovals(toolCallIds: readonly string[]): SessionSnapshot {
  const fold = new PeerThreadFoldState();
  ingestTurnEvent(fold, {
    type: 'model.message',
    id: 'model-approval',
    createdAt: new Date().toISOString(),
    threadId: ROOT_THREAD_ID,
    toolCalls: toolCallIds.map(id => ({
      id,
      type: 'function' as const,
      function: { name: 'create_issue', arguments: '{}' },
      toolInfo: {
        type: 'mcp' as const,
        name: 'create_issue',
        serverId: 'github-id',
        serverName: 'github',
      },
    })),
  });
  ingestTurnEvent(fold, {
    type: 'tool.approval_required',
    id: 'approval-required-1',
    createdAt: new Date().toISOString(),
    threadId: ROOT_THREAD_ID,
    toolCalls: toolCallIds.map(id => ({ id, sourceEventId: 'model-approval' })),
  });
  const content = buildRootAssistantContent(fold);
  return replaceSessionSnapshot(createEmptySessionSnapshot(), {
    fold,
    activeStream: {
      turnId: 'turn-1',
      segmentStatus: 'paused',
      update: {
        content,
        status: { type: 'requires-action', reason: 'tool-calls' },
        metadata: { custom: { [MESSAGE_CUSTOM_KEY.TOOL_APPROVAL_THREAD_ID]: ROOT_THREAD_ID } },
      },
    },
  });
}

function snapshotWithMcpApproval(): SessionSnapshot {
  return snapshotWithMcpApprovals(['approval-1']);
}

function assistantMessageWithPendingApproval() {
  return {
    id: 'turn-1-assistant',
    role: 'assistant' as const,
    content: [
      {
        type: 'tool-call' as const,
        toolCallId: 'approval-1',
        toolName: 'bash',
        args: {},
        argsText: '{}',
        approval: { id: 'approval-1' },
      },
    ],
    status: { type: 'requires-action' as const, reason: 'tool-calls' as const },
    createdAt: new Date(),
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      steps: [],
      custom: { [MESSAGE_CUSTOM_KEY.TOOL_APPROVAL_THREAD_ID]: ROOT_THREAD_ID },
    },
  };
}

function assistantMessageWithPendingApprovalAndResponse() {
  return {
    id: 'turn-1-assistant',
    role: 'assistant' as const,
    content: [
      {
        type: 'tool-call' as const,
        toolCallId: 'approval-1',
        toolName: 'bash',
        args: {},
        argsText: '{}',
        approval: { id: 'approval-1' },
      },
      {
        type: 'tool-call' as const,
        toolCallId: 'question-1',
        toolName: 'ask_user_question',
        args: {},
        argsText: '{}',
        interrupt: {
          type: 'human' as const,
          payload: { question: 'Pick one', options: ['A', 'B'] },
        },
      },
    ],
    status: { type: 'requires-action' as const, reason: 'tool-calls' as const },
    createdAt: new Date(),
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      steps: [],
      custom: {
        [MESSAGE_CUSTOM_KEY.TOOL_APPROVAL_THREAD_ID]: ROOT_THREAD_ID,
        [MESSAGE_CUSTOM_KEY.TOOL_RESPONSE_THREAD_ID]: ROOT_THREAD_ID,
      },
    },
  };
}

function assistantMessageWithMultiThreadPendingActions() {
  return {
    id: 'turn-1-assistant',
    role: 'assistant' as const,
    content: [
      {
        type: 'tool-call' as const,
        toolCallId: 'spawn-1',
        toolName: 'create_sub_agent',
        args: {},
        argsText: '{}',
        messages: [
          {
            id: 'child-assistant',
            role: 'assistant' as const,
            content: [
              {
                type: 'tool-call' as const,
                toolCallId: 'question-sub',
                toolName: 'ask_user_question',
                args: {},
                argsText: '{}',
                interrupt: {
                  type: 'human' as const,
                  payload: { question: 'Sub?' },
                },
              },
            ],
            status: {
              type: 'requires-action' as const,
              reason: 'tool-calls' as const,
            },
            createdAt: new Date(),
            metadata: {
              unstable_state: null,
              unstable_annotations: [],
              unstable_data: [],
              steps: [],
              custom: { [MESSAGE_CUSTOM_KEY.TOOL_RESPONSE_THREAD_ID]: 'child-1' },
            },
          },
        ],
      },
      {
        type: 'tool-call' as const,
        toolCallId: 'approval-root',
        toolName: 'bash',
        args: {},
        argsText: '{}',
        approval: { id: 'approval-root' },
      },
    ],
    status: { type: 'requires-action' as const, reason: 'tool-calls' as const },
    createdAt: new Date(),
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      steps: [],
      custom: { [MESSAGE_CUSTOM_KEY.TOOL_APPROVAL_THREAD_ID]: ROOT_THREAD_ID },
    },
  };
}

async function* singleUpdateStream() {
  yield { content: [{ type: 'text' as const, text: 'streamed reply' }] };
}

describe('useTrueForgeAgentMessages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(delayReconnect).mockImplementation(async (signal: AbortSignal) => {
      if (signal.aborted) {
        const error = new Error('Aborted');
        error.name = 'AbortError';
        throw error;
      }
    });
    vi.mocked(mockServer.cancelSession).mockResolvedValue(undefined);
    vi.mocked(mockServer.sendTurnEvents).mockImplementation(async ({ events }) =>
      events.map(event => ({
        ...event,
        id: 'toolCallId' in event ? `inbound-${event.toolCallId}` : 'inbound-mcp',
        createdAt: new Date().toISOString(),
      })),
    );
    vi.mocked(mockServer.listTurns).mockResolvedValue({ data: [] });
    vi.mocked(loadSessionSnapshot).mockResolvedValue(createEmptySessionSnapshot());
    vi.mocked(streamTurnContent).mockReturnValue(singleUpdateStream());
    vi.mocked(resumeTurnStream).mockReturnValue((async function* () {})());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears messages when sessionId is undefined', async () => {
    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: undefined }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.messages).toEqual([]);
    expect(loadSessionSnapshot).not.toHaveBeenCalled();
  });

  it('loads the initial URL session before it is marked as the main thread', async () => {
    const { rerender } = renderHook(
      ({ isMain }: { isMain: boolean }) =>
        useTrueForgeAgentMessages({
          server: mockServer,
          sessionId: 'session-from-url',
          isMain,
          isInitialSession: true,
        }),
      { initialProps: { isMain: false } },
    );

    await waitFor(() =>
      expect(loadSessionSnapshot).toHaveBeenCalledWith(mockServer, 'session-from-url', expect.any(Function)),
    );

    rerender({ isMain: true });
    await act(async () => Promise.resolve());
    expect(loadSessionSnapshot).toHaveBeenCalledTimes(1);

    rerender({ isMain: false });
    rerender({ isMain: true });
    await waitFor(() => expect(loadSessionSnapshot).toHaveBeenCalledTimes(2));
  });

  it('does not load an inactive background thread', async () => {
    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'background-session',
        isMain: false,
        isInitialSession: false,
      }),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(loadSessionSnapshot).not.toHaveBeenCalled();
  });

  it('retries a failed URL early load before the thread is promoted to main', async () => {
    vi.mocked(loadSessionSnapshot)
      .mockRejectedValueOnce(new Error('load failed'))
      .mockResolvedValueOnce(snapshotWithUserTurn('Hello'));

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'session-from-url',
        isMain: false,
        isInitialSession: true,
      }),
    );

    await waitFor(() => expect(loadSessionSnapshot).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      result.current.retryLoad();
    });

    await waitFor(() => expect(loadSessionSnapshot).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(result.current.messages[0]).toMatchObject({
        role: 'user',
        content: [{ type: 'text', text: 'Hello' }],
      }),
    );
  });

  it('sendTurn lazily initializes a session when sessionId is undefined', async () => {
    const initializeSession = vi.fn().mockResolvedValue({
      remoteId: 'session-new',
      externalId: undefined,
    });

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: undefined,
        initializeSession,
      }),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'hello there' });
    });

    expect(initializeSession).toHaveBeenCalledOnce();
    expect(streamTurnContent).toHaveBeenCalled();
    expect(loadSessionSnapshot).not.toHaveBeenCalled();
  });

  it('sendTurn forwards getTurnHeaders only when they resolve to a value', async () => {
    const getTurnHeaders = vi
      .fn()
      .mockResolvedValueOnce({
        'x-tfy-session-last-updated-at': '2026-06-30T12:00:00.000Z',
      })
      .mockResolvedValueOnce(undefined);

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'session-1',
        getTurnHeaders,
      }),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'first' });
    });

    expect(getTurnHeaders).toHaveBeenCalledTimes(1);
    expect(streamTurnContent).toHaveBeenCalledWith(
      mockServer,
      'session-1',
      expect.any(PeerThreadFoldState),
      {
        userMessage: 'first',
        previousTurnId: 'none',
        headers: {
          'x-tfy-session-last-updated-at': '2026-06-30T12:00:00.000Z',
        },
      },
      expect.any(AbortSignal),
      expect.any(Array),
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
    );

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'second' });
    });

    expect(getTurnHeaders).toHaveBeenCalledTimes(2);
    expect(streamTurnContent).toHaveBeenLastCalledWith(
      mockServer,
      'session-1',
      expect.any(PeerThreadFoldState),
      { userMessage: 'second' },
      expect.any(AbortSignal),
      expect.any(Array),
      expect.any(Function),
      expect.any(Function),
      expect.any(Function),
    );
  });

  it('clears isLoading from the progress snapshot before load resolves', async () => {
    const progress = snapshotWithUserTurn('painted early');
    let resolveLoad: (snapshot: SessionSnapshot) => void = () => undefined;
    vi.mocked(loadSessionSnapshot).mockImplementation((_server, _sessionId, onProgress) => {
      onProgress?.(progress);
      return new Promise(resolve => {
        resolveLoad = resolve;
      });
    });

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      role: 'user',
      content: [{ type: 'text', text: 'painted early' }],
    });
    expect(resumeTurnStream).not.toHaveBeenCalled();

    const runningTurn: Turn = {
      id: 'turn-1',
      sessionId: 'session-1',
      input: [{ type: 'user.message', content: 'painted early' }],
      state: { status: 'running' },
      createdAt: new Date().toISOString(),
    };
    await act(async () => {
      resolveLoad(
        replaceSessionSnapshot(progress, {
          runningTurn,
          unstable_resume: true,
        }),
      );
    });

    await waitFor(() => expect(resumeTurnStream).toHaveBeenCalled());
  });

  it('does not apply a late load over a send started after paint', async () => {
    const progress = snapshotWithUserTurn('painted early');
    let resolveLoad: (snapshot: SessionSnapshot) => void = () => undefined;
    vi.mocked(loadSessionSnapshot).mockImplementation((_server, _sessionId, onProgress) => {
      onProgress?.(progress);
      return new Promise(resolve => {
        resolveLoad = resolve;
      });
    });

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'also check' });
    });

    const runningTurn: Turn = {
      id: 'turn-old',
      sessionId: 'session-1',
      input: [{ type: 'user.message', content: 'painted early' }],
      state: { status: 'running' },
      createdAt: new Date().toISOString(),
    };
    await act(async () => {
      resolveLoad(
        replaceSessionSnapshot(progress, {
          runningTurn,
          unstable_resume: true,
        }),
      );
    });

    expect(resumeTurnStream).not.toHaveBeenCalled();
    const texts = result.current.messages.flatMap(message =>
      message.content.flatMap(part => (part.type === 'text' ? [part.text] : [])),
    );
    expect(texts).toContain('also check');
  });

  it('keeps the in-flight load when a send fails before applying a message', async () => {
    const createdAt = new Date();
    const progress = replaceSessionSnapshot(createEmptySessionSnapshot(), {
      pendingUser: {
        turnId: 'turn-open',
        content: 'what is 2+2',
        createdAt,
      },
    });
    let resolveLoad: (snapshot: SessionSnapshot) => void = () => undefined;
    vi.mocked(loadSessionSnapshot).mockImplementation((_server, _sessionId, onProgress) => {
      onProgress?.(progress);
      return new Promise(resolve => {
        resolveLoad = resolve;
      });
    });
    const runningTurn: Turn = {
      id: 'turn-open',
      sessionId: 'session-1',
      input: [{ type: 'user.message', content: 'what is 2+2' }],
      state: { status: 'running' },
      createdAt: createdAt.toISOString(),
    };
    const getTurnHeaders = vi.fn(async () => {
      resolveLoad(
        replaceSessionSnapshot(progress, {
          runningTurn,
          unstable_resume: true,
        }),
      );
      throw new Error('headers failed');
    });

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'session-1',
        getTurnHeaders,
      }),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'also check' }).catch(() => undefined);
    });

    expect(resumeTurnStream).toHaveBeenCalled();
    expect(
      result.current.messages.some(
        message =>
          message.role === 'assistant' && message.status.type === 'incomplete' && message.status.reason === 'cancelled',
      ),
    ).toBe(false);
    const texts = result.current.messages.flatMap(message =>
      message.content.flatMap(part => (part.type === 'text' ? [part.text] : [])),
    );
    expect(texts).toContain('what is 2+2');
    expect(texts).not.toContain('also check');
  });

  it('loads converted session history on mount', async () => {
    vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithUserTurn('hello'));

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(loadSessionSnapshot).toHaveBeenCalledWith(mockServer, 'session-1', expect.any(Function));
    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]?.role).toBe('user');
  });

  it('keeps the loaded transcript when the thread is selected again', async () => {
    let hang = false;
    vi.mocked(loadSessionSnapshot).mockImplementation(() =>
      hang ? new Promise<SessionSnapshot>(() => undefined) : Promise.resolve(snapshotWithUserTurn('hello')),
    );

    const { result, rerender } = renderHook(
      ({ isMain }: { isMain: boolean }) =>
        useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1', isMain }),
      { initialProps: { isMain: true } },
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    hang = true;
    rerender({ isMain: false });
    rerender({ isMain: true });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.messages.some(message => message.role === 'user')).toBe(true);
  });

  it('clears the previous server transcript when a replacement server rejects the reload', async () => {
    const replacementServer = { ...mockServer } as AgentChatServer;
    vi.mocked(loadSessionSnapshot).mockImplementation(server =>
      server === mockServer
        ? Promise.resolve(snapshotWithUserTurn('account A secret'))
        : Promise.reject(new Error('access denied')),
    );

    const { result, rerender } = renderHook(
      ({ server }: { server: AgentChatServer }) => useTrueForgeAgentMessages({ server, sessionId: 'session-1' }),
      { initialProps: { server: mockServer } },
    );
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    rerender({ server: replacementServer });

    await waitFor(() =>
      expect(loadSessionSnapshot).toHaveBeenCalledWith(replacementServer, 'session-1', expect.any(Function)),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.messages).toEqual([]);
  });

  it('resumes a running turn after load', async () => {
    vi.mocked(resumeTurnStream).mockReturnValue(singleUpdateStream());
    const fold = new PeerThreadFoldState();
    ingestTurnEvent(fold, {
      type: 'model.message',
      id: 'model-resumed',
      createdAt: new Date().toISOString(),
      threadId: ROOT_THREAD_ID,
      content: 'streamed reply',
    });
    const runningTurn: Turn = {
      id: 'turn-running',
      sessionId: 'session-1',
      input: [{ type: 'user.message', content: 'continue' }],
      state: { status: 'running' },
      createdAt: new Date().toISOString(),
    };
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      replaceSessionSnapshot(createEmptySessionSnapshot(), {
        fold,
        turns: [
          {
            id: runningTurn.id,
            userText: 'continue',
            createdAt: new Date().toISOString(),
            state: { status: 'running' },
            input: [{ type: 'user.message', content: 'continue' }],
          },
        ],
        runningTurn: runningTurn,
        groupRootBaseline: [],
        unstable_resume: true,
      }),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));

    await waitFor(() => expect(result.current.isRunning).toBe(false));
    expect(resumeTurnStream).toHaveBeenCalled();
    await waitFor(() =>
      expect(result.current.messages.at(-1)).toMatchObject({
        role: 'assistant',
        content: [{ type: 'text', text: 'streamed reply' }],
        status: { type: 'running' },
      }),
    );
  });

  it('shows loaded history as running when the server cannot resume the turn', async () => {
    const onError = vi.fn();
    const runningTurn = {
      id: 'turn-running',
      input: [{ type: 'user.message', content: 'keep going' }],
      createdAt: new Date().toISOString(),
    } as Turn;
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      replaceSessionSnapshot(createEmptySessionSnapshot(), {
        runningTurn,
        unstable_resume: true,
        pendingUser: {
          turnId: runningTurn.id,
          content: 'keep going',
          createdAt: new Date(runningTurn.createdAt),
        },
      }),
    );
    const serverWithoutSubscribe = {
      cancelSession: vi.fn().mockResolvedValue(undefined),
      listTurns: vi.fn().mockResolvedValue({ data: [] }),
    } as unknown as AgentChatServer;

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: serverWithoutSubscribe,
        sessionId: 'session-1',
        onError,
      }),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(resumeTurnStream).not.toHaveBeenCalled();
    // The turn keeps running server-side, so history renders with a
    // pending indicator rather than an endless skeleton.
    await waitFor(() => expect(result.current.isRunning).toBe(true));
    expect(result.current.messages[0]).toMatchObject({
      role: 'user',
      content: [{ type: 'text', text: 'keep going' }],
    });
    // Waiting, not failing: hosts render this as state, not an error.
    expect(result.current.resumeUnavailable).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('clears the running state when cancelling a turn it could not resume', async () => {
    const onError = vi.fn();
    const runningTurn: Turn = {
      id: 'turn-running',
      sessionId: 'session-1',
      input: [{ type: 'user.message', content: 'keep going' }],
      state: { status: 'running' },
      createdAt: new Date().toISOString(),
    };
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      replaceSessionSnapshot(createEmptySessionSnapshot(), {
        runningTurn,
        unstable_resume: true,
        pendingUser: {
          turnId: runningTurn.id,
          content: 'keep going',
          createdAt: new Date(runningTurn.createdAt),
        },
        activeStream: {
          turnId: runningTurn.id,
          segmentStatus: 'disconnected',
          update: {
            content: [{ type: 'text', text: 'partial reply' }],
            status: { type: 'running' },
            turnState: { status: 'running' },
          },
        },
      }),
    );
    const serverWithoutSubscribe = {
      cancelSession: vi.fn().mockResolvedValue(undefined),
      listTurns: vi.fn().mockResolvedValue({ data: [] }),
    } as unknown as AgentChatServer;

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: serverWithoutSubscribe,
        sessionId: 'session-1',
        onError,
      }),
    );

    await waitFor(() => expect(result.current.isRunning).toBe(true));
    await waitFor(() => expect(result.current.messages.some(message => message.status?.type === 'running')).toBe(true));

    await act(async () => {
      await result.current.cancel();
    });

    expect(serverWithoutSubscribe.cancelSession).toHaveBeenCalledWith({
      sessionId: 'session-1',
    });
    // No stream was attached, so nothing else would release the composer.
    expect(result.current.isRunning).toBe(false);
    expect(result.current.resumeUnavailable).toBe(false);
    // Snapshot must not keep a running tip — otherwise clearing resumeUnavailable
    // would bring the activity loader back on the last assistant message.
    expect(result.current.messages.some(message => message.status?.type === 'running')).toBe(false);
    expect(result.current.messages.at(-1)).toMatchObject({
      role: 'assistant',
      status: { type: 'incomplete', reason: 'cancelled' },
    });
  });

  it('stays in the waiting state instead of resuming when resumeRun has no subscribeToTurn', async () => {
    const onError = vi.fn();
    const runningTurn = { id: 'turn-running' } as Turn;
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      replaceSessionSnapshot(createEmptySessionSnapshot(), {
        runningTurn,
        unstable_resume: true,
      }),
    );
    const serverWithoutSubscribe = {
      cancelSession: vi.fn().mockResolvedValue(undefined),
      listTurns: vi.fn().mockResolvedValue({ data: [] }),
    } as unknown as AgentChatServer;

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: serverWithoutSubscribe,
        sessionId: 'session-1',
        onError,
      }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    onError.mockClear();

    await act(async () => {
      await result.current.resumeRun();
    });

    expect(resumeTurnStream).not.toHaveBeenCalled();
    expect(result.current.resumeUnavailable).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('keeps running with resumeUnavailable when create-turn reconnect has no subscribeToTurn', async () => {
    const onError = vi.fn();
    const serverWithoutSubscribe = {
      cancelSession: vi.fn().mockResolvedValue(undefined),
      listTurns: vi.fn().mockResolvedValue({ data: [] }),
      sendTurnEvents: vi.fn().mockResolvedValue([]),
    } as unknown as AgentChatServer;
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        callback(performance.now());
        return 1;
      }),
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.mocked(streamTurnContent).mockImplementation(
      (_server, _sessionId, _fold, _options, _signal, _baseline, onTurnIdAvailable) =>
        (async function* () {
          onTurnIdAvailable?.('turn-1');
          yield {
            content: [{ type: 'text' as const, text: 'partial' }],
            turnState: { status: 'running' as const },
          };
          throw new Error('SSE dropped');
        })(),
    );

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: serverWithoutSubscribe,
        sessionId: 'session-1',
        onError,
      }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'hello' });
    });

    await waitFor(() => expect(result.current.resumeUnavailable).toBe(true));
    expect(result.current.isRunning).toBe(true);
    expect(resumeTurnStream).not.toHaveBeenCalled();
    // Waiting state, not a hard stream failure: the turn still runs server-side.
    expect(onError).not.toHaveBeenCalled();
  });

  it('does not empty-complete when ensureTurnSubscription has no subscribeToTurn', async () => {
    const pausedSnapshot = snapshotWithAssistantMessage(assistantMessageWithPendingApproval(), {
      runningTurn: {
        id: 'turn-1',
        sessionId: 'session-1',
        input: [{ type: 'user.message', content: 'run it' }],
        state: { status: 'paused' },
        createdAt: new Date().toISOString(),
      },
    });
    vi.mocked(loadSessionSnapshot).mockResolvedValue(pausedSnapshot);
    const serverWithoutSubscribe = {
      cancelSession: vi.fn().mockResolvedValue(undefined),
      sendTurnEvents: vi.fn().mockResolvedValue([]),
      listTurns: vi.fn().mockResolvedValue({ data: [] }),
    } as unknown as AgentChatServer;

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: serverWithoutSubscribe,
        sessionId: 'session-1',
      }),
    );
    await waitFor(() => expect(result.current.resumeUnavailable).toBe(true));
    expect(result.current.isRunning).toBe(true);

    await act(async () => {
      await result.current.respondToToolApproval({ approvalId: 'approval-1', approved: true });
    });

    expect(resumeTurnStream).not.toHaveBeenCalled();
    expect(result.current.resumeUnavailable).toBe(true);
    expect(result.current.isRunning).toBe(true);
  });

  it('clears isLoading while a resumed turn is still streaming', async () => {
    let releaseStream: (() => void) | undefined;
    vi.mocked(resumeTurnStream).mockReturnValue(
      (async function* () {
        await new Promise<void>(resolve => {
          releaseStream = resolve;
        });
        yield { content: [{ type: 'text' as const, text: 'streamed reply' }] };
      })(),
    );

    const runningTurn = {
      id: 'turn-running',
      sessionId: 'session-1',
      input: [{ type: 'user.message', content: 'keep going' }],
      state: { status: 'running' },
      createdAt: new Date().toISOString(),
    } satisfies Turn;
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      replaceSessionSnapshot(createEmptySessionSnapshot(), {
        runningTurn: runningTurn,
        unstable_resume: true,
        pendingUser: {
          turnId: runningTurn.id,
          content: 'keep going',
          createdAt: new Date(runningTurn.createdAt),
        },
      }),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(resumeTurnStream).toHaveBeenCalled();
    await waitFor(() => expect(result.current.isRunning).toBe(true));
    expect(result.current.messages[0]).toMatchObject({
      role: 'user',
      content: [{ type: 'text', text: 'keep going' }],
    });

    await act(async () => {
      releaseStream?.();
    });
    await waitFor(() => expect(result.current.isRunning).toBe(false));
  });

  it('sendTurn appends a user message and streams the assistant reply', async () => {
    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'hello there' });
    });

    expect(streamTurnContent).toHaveBeenCalled();
    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[0]).toMatchObject({
      role: 'user',
      content: [{ type: 'text', text: 'hello there' }],
    });
    expect(result.current.messages[1]).toMatchObject({
      role: 'assistant',
      content: [{ type: 'text', text: 'streamed reply' }],
      status: { type: 'running' },
    });
  });

  it('editFromTurn drops prior turns before showing the edited user message', async () => {
    const createdAt = new Date().toISOString();
    const rootTurn = {
      id: 'turn-1',
      sessionId: 'session-1',
      createdAt,
      previousTurnId: null,
      state: {
        status: 'done' as const,
        requiredActions: [],
        completedAt: createdAt,
      },
      input: [{ type: 'user.message' as const, content: 'Hello' }],
    } as Turn;
    vi.mocked(mockServer.listTurns).mockResolvedValue({
      data: [rootTurn],
    });
    vi.mocked(mockServer.getTurn).mockResolvedValue(rootTurn);
    const fold = new PeerThreadFoldState();
    ingestTurnEvent(fold, {
      type: 'model.message',
      id: 'model-1',
      createdAt,
      threadId: ROOT_THREAD_ID,
      role: 'assistant',
      content: 'How are you',
    } as never);

    vi.mocked(loadSessionSnapshot).mockResolvedValue({
      ...replaceSessionSnapshot(createEmptySessionSnapshot(), {
        turns: [
          {
            id: 'turn-1',
            userText: 'Hello',
            createdAt,
            state: {
              status: 'done',
              requiredActions: [],
              completedAt: createdAt,
            },
            input: [{ type: 'user.message', content: 'Hello' }],
            rootModelMessageIds: ['model-1'],
          },
        ],
      }),
      fold,
    });
    let releaseStream: (() => void) | undefined;
    vi.mocked(streamTurnContent).mockReturnValue(
      (async function* () {
        yield {
          content: [{ type: 'text' as const, text: 'sunny' }],
        };
        await new Promise<void>(resolve => {
          releaseStream = resolve;
        });
      })(),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.messages.map(m => m.role)).toEqual(['user', 'assistant']);
    expect(result.current.messages[0]).toMatchObject({
      content: [{ type: 'text', text: 'Hello' }],
    });

    let editPromise: Promise<void>;
    await act(async () => {
      editPromise = result.current.editFromTurn('turn-1', 'what is the weather like?');
      await Promise.resolve();
    });

    await waitFor(() => {
      const texts = result.current.messages
        .filter(m => m.role === 'user')
        .map(m =>
          m.content
            .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
            .map(p => p.text)
            .join(''),
        );
      expect(texts).toEqual(['what is the weather like?']);
    });
    expect(
      result.current.messages.some(
        m => m.role === 'user' && m.content.some(p => p.type === 'text' && p.text === 'Hello'),
      ),
    ).toBe(false);
    expect(
      result.current.messages.some(
        m => m.role === 'assistant' && m.content.some(p => p.type === 'text' && p.text.includes('How are you')),
      ),
    ).toBe(false);
    expect(mockServer.cancelSession).not.toHaveBeenCalled();

    await act(async () => {
      releaseStream?.();
      await editPromise!;
    });
  });

  it('restores history when edit fails before turn.created', async () => {
    const createdAt = new Date().toISOString();
    const onError = vi.fn();
    const original = snapshotWithUserTurn('Hello');
    vi.mocked(loadSessionSnapshot).mockResolvedValue(original);
    const rootTurn = {
      id: 'turn-1',
      sessionId: 'session-1',
      createdAt,
      previousTurnId: null,
      state: {
        status: 'done' as const,
        requiredActions: [],
        completedAt: createdAt,
      },
      input: [{ type: 'user.message' as const, content: 'Hello' }],
    } as Turn;
    vi.mocked(mockServer.listTurns).mockResolvedValue({
      data: [rootTurn],
    });
    vi.mocked(mockServer.getTurn).mockResolvedValue(rootTurn);
    vi.mocked(streamTurnContent).mockImplementation(async function* () {
      throw new Error('Turn preparation failed');
    });

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'session-1',
        onError,
      }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await expect(result.current.editFromTurn('turn-1', 'Edited')).rejects.toThrow('Turn preparation failed');
    });

    expect(result.current.messages).toHaveLength(1);
    expect(result.current.messages[0]).toMatchObject({
      role: 'user',
      content: [{ type: 'text', text: 'Hello' }],
    });
    // runStream reports once; callers must not double-toast.
    expect(onError).toHaveBeenCalledOnce();
  });

  it('does not let a superseded stream complete the current stream', async () => {
    let releaseFirstStream: (() => void) | undefined;
    let releaseSecondStream: (() => void) | undefined;
    let nextAnimationFrame = 1;
    const animationFrames = new Map<number, FrameRequestCallback>();
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        const frame = nextAnimationFrame++;
        animationFrames.set(frame, callback);
        return frame;
      }),
    );
    vi.stubGlobal(
      'cancelAnimationFrame',
      vi.fn((frame: number) => animationFrames.delete(frame)),
    );
    vi.mocked(streamTurnContent)
      .mockReturnValueOnce(
        (async function* () {
          yield { content: [{ type: 'text' as const, text: 'first reply' }] };
          await new Promise<void>(resolve => {
            releaseFirstStream = resolve;
          });
        })(),
      )
      .mockReturnValueOnce(
        (async function* () {
          yield { content: [{ type: 'text' as const, text: 'second reply' }] };
          await new Promise<void>(resolve => {
            releaseSecondStream = resolve;
          });
        })(),
      );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const firstSend = result.current.sendTurn({ userMessage: 'first' });
    await waitFor(() => expect(streamTurnContent).toHaveBeenCalledTimes(1));

    const secondSend = result.current.sendTurn({ userMessage: 'second' });
    await waitFor(() => expect(streamTurnContent).toHaveBeenCalledTimes(2));

    await act(async () => {
      releaseFirstStream?.();
      await firstSend;
    });

    expect(result.current.isRunning).toBe(true);

    await act(async () => {
      animationFrames.get(2)?.(performance.now());
    });
    expect(result.current.messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: [{ type: 'text', text: 'second reply' }],
    });
    expect(result.current.messages.at(-1)?.status).not.toMatchObject({
      type: 'complete',
    });

    await act(async () => {
      releaseSecondStream?.();
      await secondSend;
    });
  });

  it('restores isRunning when turn.update running and content land in the same frame after a pause', async () => {
    let resumeStream: (() => void) | undefined;
    let releaseStream: (() => void) | undefined;
    let nextAnimationFrame = 1;
    const animationFrames = new Map<number, FrameRequestCallback>();
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        const frame = nextAnimationFrame++;
        animationFrames.set(frame, callback);
        return frame;
      }),
    );
    vi.stubGlobal(
      'cancelAnimationFrame',
      vi.fn((frame: number) => animationFrames.delete(frame)),
    );
    const flushFrames = async () => {
      const callbacks = [...animationFrames.values()];
      animationFrames.clear();
      await act(async () => {
        for (const callback of callbacks) {
          callback(performance.now());
        }
      });
    };
    vi.mocked(streamTurnContent).mockReturnValueOnce(
      (async function* () {
        yield { content: [], turnState: { status: 'paused' as const } };
        await new Promise<void>(resolve => {
          resumeStream = resolve;
        });
        yield { content: [], turnState: { status: 'running' as const } };
        // Model content follows the running update with no turnState of its own.
        yield { content: [{ type: 'text' as const, text: 'Good pick.' }] };
        await new Promise<void>(resolve => {
          releaseStream = resolve;
        });
      })(),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const send = result.current.sendTurn({ userMessage: 'Ask me a question' });
    await waitFor(() => expect(streamTurnContent).toHaveBeenCalledTimes(1));
    await flushFrames();
    expect(result.current.isRunning).toBe(false);

    await act(async () => {
      resumeStream?.();
    });
    await waitFor(() => expect(animationFrames.size).toBeGreaterThan(0));
    await flushFrames();

    expect(result.current.isRunning).toBe(true);

    await act(async () => {
      releaseStream?.();
      await send;
    });
  });

  it('aborts the prior client stream on a new user send without cancelSession', async () => {
    let firstSignal: AbortSignal | undefined;
    let releaseFirstStream: (() => void) | undefined;
    let releaseSecondStream: (() => void) | undefined;
    const runningValues: boolean[] = [];

    vi.mocked(streamTurnContent)
      .mockImplementationOnce(async function* (_server, _sessionId, _fold, _options, signal) {
        firstSignal = signal;
        yield { content: [{ type: 'text' as const, text: 'first reply' }] };
        await new Promise<void>(resolve => {
          releaseFirstStream = resolve;
        });
      })
      .mockImplementationOnce(async function* () {
        yield { content: [{ type: 'text' as const, text: 'second reply' }] };
        await new Promise<void>(resolve => {
          releaseSecondStream = resolve;
        });
      });

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const firstSend = result.current.sendTurn({ userMessage: 'first' });
    await waitFor(() => expect(streamTurnContent).toHaveBeenCalledTimes(1));
    expect(result.current.isRunning).toBe(true);
    runningValues.push(result.current.isRunning);

    const secondSend = result.current.sendTurn({ userMessage: 'second' });
    await waitFor(() => expect(streamTurnContent).toHaveBeenCalledTimes(2));
    runningValues.push(result.current.isRunning);

    expect(firstSignal?.aborted).toBe(true);
    expect(mockServer.cancelSession).not.toHaveBeenCalled();
    expect(runningValues.every(value => value)).toBe(true);

    await act(async () => {
      releaseFirstStream?.();
      await firstSend.catch(() => undefined);
    });
    expect(result.current.isRunning).toBe(true);

    await act(async () => {
      releaseSecondStream?.();
      await secondSend;
    });
  });

  it('keeps mid-stream user and assistant content when a later user message supersedes', async () => {
    let releaseFirstStream: (() => void) | undefined;
    let releaseSecondStream: (() => void) | undefined;
    const runningValues: boolean[] = [];

    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        callback(performance.now());
        return 1;
      }),
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    vi.mocked(streamTurnContent)
      .mockImplementationOnce(async function* () {
        yield { content: [{ type: 'text' as const, text: 'first partial' }] };
        await new Promise<void>(resolve => {
          releaseFirstStream = resolve;
        });
      })
      .mockImplementationOnce(async function* () {
        yield { content: [{ type: 'text' as const, text: 'second reply' }] };
        await new Promise<void>(resolve => {
          releaseSecondStream = resolve;
        });
      });

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const firstSend = result.current.sendTurn({ userMessage: 'first' });
    await waitFor(() =>
      expect(
        result.current.messages.some(
          message =>
            message.role === 'assistant' &&
            message.content.some(part => part.type === 'text' && part.text === 'first partial'),
        ),
      ).toBe(true),
    );
    runningValues.push(result.current.isRunning);

    const secondSend = result.current.sendTurn({ userMessage: 'second' });
    await waitFor(() => expect(streamTurnContent).toHaveBeenCalledTimes(2));
    runningValues.push(result.current.isRunning);

    expect(mockServer.cancelSession).not.toHaveBeenCalled();
    expect(runningValues.every(value => value)).toBe(true);

    const userTexts = result.current.messages
      .filter(message => message.role === 'user')
      .map(message =>
        message.content
          .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
          .map(part => part.text)
          .join(''),
      );
    expect(userTexts).toEqual(['first', 'second']);

    const cancelledAssistant = result.current.messages.find(
      message =>
        message.role === 'assistant' &&
        message.content.some(part => part.type === 'text' && part.text === 'first partial'),
    );
    expect(cancelledAssistant).toMatchObject({
      role: 'assistant',
      status: { type: 'incomplete', reason: 'cancelled' },
    });

    await act(async () => {
      releaseFirstStream?.();
      await firstSend.catch(() => undefined);
    });
    expect(result.current.isRunning).toBe(true);

    await act(async () => {
      releaseSecondStream?.();
      await secondSend;
    });
  });

  it('keeps the first user message when a later send arrives before any assistant token', async () => {
    let releaseFirstStream: (() => void) | undefined;
    let releaseSecondStream: (() => void) | undefined;

    vi.mocked(streamTurnContent)
      .mockImplementationOnce(async function* () {
        await new Promise<void>(resolve => {
          releaseFirstStream = resolve;
        });
        yield { content: [{ type: 'text' as const, text: 'late first reply' }] };
      })
      .mockImplementationOnce(async function* () {
        yield { content: [{ type: 'text' as const, text: 'second reply' }] };
        await new Promise<void>(resolve => {
          releaseSecondStream = resolve;
        });
      });

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const firstSend = result.current.sendTurn({ userMessage: 'first before tokens' });
    await waitFor(() => expect(streamTurnContent).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        result.current.messages.some(
          message =>
            message.role === 'user' &&
            message.content.some(part => part.type === 'text' && part.text === 'first before tokens'),
        ),
      ).toBe(true),
    );

    const secondSend = result.current.sendTurn({ userMessage: 'second' });
    await waitFor(() => expect(streamTurnContent).toHaveBeenCalledTimes(2));

    expect(mockServer.cancelSession).not.toHaveBeenCalled();
    const userTexts = result.current.messages
      .filter(message => message.role === 'user')
      .map(message =>
        message.content
          .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
          .map(part => part.text)
          .join(''),
      );
    expect(userTexts).toEqual(['first before tokens', 'second']);
    expect(result.current.isRunning).toBe(true);

    await act(async () => {
      releaseFirstStream?.();
      await firstSend.catch(() => undefined);
    });
    expect(result.current.isRunning).toBe(true);

    await act(async () => {
      releaseSecondStream?.();
      await secondSend;
    });
  });

  it('does not let a slower earlier send overwrite a later turn', async () => {
    let releaseFirstHeaders: (() => void) | undefined;
    const getTurnHeaders = vi.fn();
    getTurnHeaders.mockImplementationOnce(
      () =>
        new Promise<Record<string, string> | undefined>(resolve => {
          releaseFirstHeaders = () => resolve(undefined);
        }),
    );
    getTurnHeaders.mockResolvedValue(undefined);

    let releaseSecondStream: (() => void) | undefined;
    vi.mocked(streamTurnContent).mockImplementation(async function* () {
      yield { content: [{ type: 'text' as const, text: 'second reply' }] };
      await new Promise<void>(resolve => {
        releaseSecondStream = resolve;
      });
    });

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'session-1',
        getTurnHeaders,
      }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let firstSend: Promise<void> | undefined;
    await act(async () => {
      firstSend = result.current.sendTurn({ userMessage: 'first' });
    });
    await waitFor(() => expect(getTurnHeaders).toHaveBeenCalledTimes(1));
    expect(streamTurnContent).not.toHaveBeenCalled();

    let secondSend: Promise<void> | undefined;
    await act(async () => {
      secondSend = result.current.sendTurn({ userMessage: 'second' });
    });
    await waitFor(() => expect(streamTurnContent).toHaveBeenCalledTimes(1));

    await act(async () => {
      releaseFirstHeaders?.();
      await firstSend;
    });

    expect(streamTurnContent).toHaveBeenCalledTimes(1);
    const userTexts = result.current.messages
      .filter(message => message.role === 'user')
      .map(message =>
        message.content
          .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
          .map(part => part.text)
          .join(''),
      );
    expect(userTexts).toEqual(['second']);

    await act(async () => {
      releaseSecondStream?.();
      await secondSend;
    });
  });

  it('drops ask-user pause chrome after a superseding user send', async () => {
    vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithAskUserPendingInFold());
    vi.mocked(streamTurnContent).mockReturnValue(
      (async function* () {
        yield { content: [{ type: 'text' as const, text: 'new reply' }] };
      })(),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(collectPendingToolResponses(result.current.messages)).toHaveLength(1));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'ignore the question' });
    });

    expect(collectPendingToolResponses(result.current.messages)).toHaveLength(0);
    expect(mockServer.cancelSession).not.toHaveBeenCalled();
    const paused = result.current.messages.find(message => message.role === 'assistant' && message.id.includes('ask'));
    if (paused?.role === 'assistant') {
      expect(paused.status.type).not.toBe('requires-action');
    }
  });

  it('carries a streamed sandboxId through commit so it survives after the stream completes', async () => {
    vi.mocked(streamTurnContent).mockReturnValue(
      (async function* () {
        yield {
          content: [{ type: 'text' as const, text: 'streamed reply' }],
          metadata: { custom: { sandboxId: 'sbx-123' } },
        };
      })(),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'hello there' });
    });

    expect(result.current.messages[1]).toMatchObject({
      role: 'assistant',
      metadata: { custom: { sandboxId: 'sbx-123' } },
    });
  });

  it('resolveSandboxIdForTurn returns the sandbox current as of that turn', async () => {
    const createdAt = new Date().toISOString();
    const doneState = {
      status: 'done' as const,
      requiredActions: [],
      completedAt: createdAt,
    };
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      replaceSessionSnapshot(createEmptySessionSnapshot(), {
        turns: [
          { id: 'turn-1', createdAt, state: doneState, sandboxId: 'sbx-1' },
          { id: 'turn-2', createdAt, state: doneState },
          { id: 'turn-3', createdAt, state: doneState, sandboxId: 'sbx-2' },
        ],
      }),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // turn-2's artifacts came from the sandbox created at turn-1, not the
    // session-wide latest (turn-3's).
    await expect(result.current.resolveSandboxIdForTurn('turn-2')).resolves.toBe('sbx-1');
    await expect(result.current.resolveSandboxIdForTurn('turn-3')).resolves.toBe('sbx-2');
    // Unknown turn falls back to the latest sandbox in the loaded window.
    await expect(result.current.resolveSandboxIdForTurn('turn-unknown')).resolves.toBe('sbx-2');
  });

  it('resolveSandboxIdForTurn pages in older history when the sandbox reference is not loaded', async () => {
    const createdAt = new Date().toISOString();
    const doneState = {
      status: 'done' as const,
      requiredActions: [],
      completedAt: createdAt,
    };
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      replaceSessionSnapshot(createEmptySessionSnapshot(), {
        turns: [{ id: 'turn-9', createdAt, state: doneState }],
        historyPagination: { hasOlder: true, olderPageToken: 'tok-1' },
      }),
    );
    vi.mocked(prependOlderSessionHistory).mockResolvedValueOnce(
      replaceSessionSnapshot(createEmptySessionSnapshot(), {
        turns: [
          { id: 'turn-1', createdAt, state: doneState, sandboxId: 'sbx-old' },
          { id: 'turn-9', createdAt, state: doneState },
        ],
        historyPagination: { hasOlder: false },
      }),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let resolved: string | undefined;
    await act(async () => {
      resolved = await result.current.resolveSandboxIdForTurn('turn-9');
    });

    expect(resolved).toBe('sbx-old');
    expect(prependOlderSessionHistory).toHaveBeenCalledTimes(1);
  });

  it('does not merge session A older history onto session B after a switch', async () => {
    // Bugbot: a stale resolveSandboxIdForTurn / loadOlderHistory closed over
    // session A can run after switch, capture B's loadGeneration, and commit
    // A's pages onto B's snapshot — or return B's sandboxId for A's turn.
    const createdAt = new Date().toISOString();
    const doneState = {
      status: 'done' as const,
      requiredActions: [],
      completedAt: createdAt,
    };

    vi.mocked(loadSessionSnapshot)
      .mockResolvedValueOnce(
        replaceSessionSnapshot(createEmptySessionSnapshot(), {
          turns: [{ id: 'turn-a', createdAt, state: doneState }],
          historyPagination: { hasOlder: true, olderPageToken: 'tok-a' },
        }),
      )
      .mockResolvedValueOnce(
        replaceSessionSnapshot(createEmptySessionSnapshot(), {
          turns: [
            {
              id: 'turn-b',
              createdAt,
              state: doneState,
              sandboxId: 'sbx-b',
            },
          ],
          historyPagination: { hasOlder: false },
        }),
      );

    vi.mocked(prependOlderSessionHistory).mockImplementation(async (_server, _sessionId, snapshot) =>
      replaceSessionSnapshot(snapshot, {
        turns: [
          {
            id: 'turn-old-a',
            createdAt,
            state: doneState,
            sandboxId: 'sbx-a-pollute',
          },
          ...snapshot.turns,
        ],
        historyPagination: { hasOlder: false },
      }),
    );

    const { result, rerender } = renderHook(
      ({ sessionId }: { sessionId: string }) => useTrueForgeAgentMessages({ server: mockServer, sessionId }),
      { initialProps: { sessionId: 'session-a' } },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // Capture the session-A closures, then switch so later calls are stale.
    const resolveFromA = result.current.resolveSandboxIdForTurn;
    const loadOlderFromA = result.current.loadOlderHistory;

    rerender({ sessionId: 'session-b' });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await waitFor(() => expect(result.current.resolveSandboxIdForTurn).not.toBe(resolveFromA));

    let staleResolved: string | undefined = 'sentinel';
    await act(async () => {
      staleResolved = await resolveFromA('turn-a');
      await loadOlderFromA();
    });

    // Stale resolve must not read B's sandbox; stale load must not commit.
    expect(staleResolved).toBeUndefined();
    expect(prependOlderSessionHistory).not.toHaveBeenCalled();
    await expect(result.current.resolveSandboxIdForTurn('turn-b')).resolves.toBe('sbx-b');
    expect(
      result.current.messages.some(
        message => (message.metadata.custom as { turnId?: string } | undefined)?.turnId === 'turn-old-a',
      ),
    ).toBe(false);
  });

  it('respondToToolApproval records approval decisions on the pending tool call', async () => {
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      snapshotWithAssistantMessage(assistantMessageWithPendingApproval()),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    await act(async () => {
      await result.current.respondToToolApproval({
        approvalId: 'approval-1',
        approved: true,
      });
    });

    await waitFor(() => {
      const assistant = result.current.messages[0];
      expect(assistant?.role).toBe('assistant');
      if (assistant?.role !== 'assistant') {
        return;
      }
      expect(messageHasPendingApprovals(assistant)).toBe(false);
      const toolCall = assistant.content[0];
      if (toolCall?.type !== 'tool-call') {
        return;
      }
      expect(toolCall.approval?.approved).toBe(true);
    });

    expect(mockServer.sendTurnEvents).toHaveBeenCalledWith({
      sessionId: 'session-1',
      turnId: 'turn-1',
      events: [
        {
          type: 'user.tool_approval',
          threadId: ROOT_THREAD_ID,
          toolCallId: 'approval-1',
          approval: { status: 'allow' },
        },
      ],
    });
    expect(streamTurnContent).not.toHaveBeenCalled();
    expect(resumeTurnStream).toHaveBeenCalled();
  });

  it('sends only MCP session policy when a policy target resolves', async () => {
    vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithMcpApproval());
    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    await act(async () => {
      await result.current.respondToToolApproval({
        approvalId: 'approval-1',
        approved: true,
        policy: {
          type: TOOL_APPROVAL_POLICY_ACTION_TYPE.ALLOW_SESSION,
          expireAt: '2026-09-24T12:10:00.000Z',
        },
      });
    });

    expect(mockServer.sendTurnEvents).toHaveBeenCalledWith({
      sessionId: 'session-1',
      turnId: 'turn-1',
      events: [
        {
          type: 'user.tool_approval_policy',
          policies: [
            {
              serverName: 'github',
              name: 'create_issue',
              policy: {
                type: TOOL_APPROVAL_POLICY_ACTION_TYPE.ALLOW_SESSION,
                expireAt: '2026-09-24T12:10:00.000Z',
              },
            },
          ],
        },
      ],
    });
  });

  it('sends allow-once when a policy is requested without an MCP target', async () => {
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      snapshotWithAssistantMessage(assistantMessageWithPendingApproval()),
    );
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1', onError }),
    );
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    await act(async () => {
      await result.current.respondToToolApproval({
        approvalId: 'approval-1',
        approved: true,
        policy: { type: TOOL_APPROVAL_POLICY_ACTION_TYPE.ALLOW_SESSION },
      });
    });

    expect(mockServer.sendTurnEvents).toHaveBeenCalledWith({
      sessionId: 'session-1',
      turnId: 'turn-1',
      events: [
        {
          type: 'user.tool_approval',
          threadId: ROOT_THREAD_ID,
          toolCallId: 'approval-1',
          approval: { status: 'allow' },
        },
      ],
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it('submits each required action immediately on the same turn', async () => {
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      snapshotWithAssistantMessage(assistantMessageWithPendingApprovalAndResponse()),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    await act(async () => {
      await result.current.respondToToolApproval({
        approvalId: 'approval-1',
        approved: true,
      });
    });

    expect(mockServer.sendTurnEvents).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.respondToToolResponse({
        toolCallId: 'question-1',
        content: 'A',
      });
    });

    expect(mockServer.sendTurnEvents).toHaveBeenNthCalledWith(2, {
      sessionId: 'session-1',
      turnId: 'turn-1',
      events: [
        {
          type: 'user.tool_response',
          threadId: ROOT_THREAD_ID,
          toolCallId: 'question-1',
          content: 'A',
        },
      ],
    });
    expect(streamTurnContent).not.toHaveBeenCalled();

    const assistant = result.current.messages[0];
    expect(assistant?.role).toBe('assistant');
    if (assistant?.role !== 'assistant') {
      return;
    }
    expect(messageHasPendingApprovals(assistant)).toBe(false);
    expect(messageHasPendingResponses(assistant)).toBe(false);
  });

  it('keeps ask-user resolved after respond and stream completion clears overlay', async () => {
    vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithAskUserPendingInFold());

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    expect(collectPendingToolResponses(result.current.messages)).toHaveLength(1);

    await act(async () => {
      await result.current.respondToToolResponse({
        toolCallId: 'question-1',
        content: 'A',
      });
    });

    await waitFor(() => expect(mockServer.sendTurnEvents).toHaveBeenCalled());
    await waitFor(() => expect(result.current.isRunning).toBe(false));

    expect(collectPendingToolResponses(result.current.messages)).toHaveLength(0);
    const assistant = result.current.messages.find(m => m.role === 'assistant');
    expect(assistant).toBeDefined();
    expect(messageHasPendingResponses(assistant)).toBe(false);
  });

  describe('same-turn action submissions', () => {
    it('preserves root and sub-agent thread ids in independent events', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(
        snapshotWithAssistantMessage(assistantMessageWithMultiThreadPendingActions()),
      );

      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.messages).toHaveLength(1));

      await act(async () => {
        await result.current.respondToToolResponse({
          toolCallId: 'question-sub',
          content: 'sub-answer',
        });
      });

      await act(async () => {
        await result.current.respondToToolApproval({
          approvalId: 'approval-root',
          approved: true,
        });
      });

      expect(mockServer.sendTurnEvents).toHaveBeenNthCalledWith(1, {
        sessionId: 'session-1',
        turnId: 'turn-1',
        events: [
          {
            type: 'user.tool_response',
            threadId: 'child-1',
            toolCallId: 'question-sub',
            content: 'sub-answer',
          },
        ],
      });
      expect(mockServer.sendTurnEvents).toHaveBeenNthCalledWith(2, {
        sessionId: 'session-1',
        turnId: 'turn-1',
        events: [
          {
            type: 'user.tool_approval',
            threadId: ROOT_THREAD_ID,
            toolCallId: 'approval-root',
            approval: { status: 'allow' },
          },
        ],
      });
    });

    it('keeps other actions pending after a partial submission', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(
        snapshotWithAssistantMessage(assistantMessageWithPendingApprovalAndResponse()),
      );

      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.messages).toHaveLength(1));

      await act(async () => {
        await result.current.respondToToolResponse({
          toolCallId: 'question-1',
          content: 'A',
        });
      });

      expect(streamTurnContent).not.toHaveBeenCalled();
      expect(mockServer.sendTurnEvents).toHaveBeenCalledTimes(1);
      const message = result.current.messages[0];
      expect(message).toBeDefined();
      expect(messageHasPendingApprovals(message)).toBe(true);
      expect(messageHasPendingResponses(message)).toBe(false);
    });
  });

  it('submits MCP auth continuation and clears Connect only after the request succeeds', async () => {
    let resolveSend: (() => void) | undefined;
    vi.mocked(mockServer.sendTurnEvents).mockImplementation(
      () =>
        new Promise(resolve => {
          resolveSend = () => resolve([]);
        }),
    );
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      snapshotWithAssistantMessage({
        id: 'turn-1-assistant',
        role: 'assistant',
        content: [{ type: 'text', text: 'Connect the required service.' }],
        status: { type: 'requires-action', reason: 'interrupt' },
        createdAt: new Date(),
        metadata: {
          unstable_state: null,
          unstable_annotations: [],
          unstable_data: [],
          steps: [],
          custom: {
            turnId: 'turn-1',
            pendingMcpAuth: true,
            mcpServers: [{ id: 'github', name: 'GitHub', authUrl: 'https://example.com/auth' }],
          },
        },
      }),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    let continued: Promise<void> | undefined;
    act(() => {
      continued = result.current.continueMcpAuth();
    });
    await waitFor(() => expect(mockServer.sendTurnEvents).toHaveBeenCalledTimes(1));
    expect(mockServer.sendTurnEvents).toHaveBeenCalledWith({
      sessionId: 'session-1',
      turnId: 'turn-1',
      events: [{ type: 'user.mcp_auth_continue' }],
    });
    expect(result.current.messages[0]?.metadata.custom?.['pendingMcpAuth']).toBe(true);

    await act(async () => {
      resolveSend?.();
      await continued;
    });

    expect(result.current.messages[0]?.metadata.custom?.['pendingMcpAuth']).toBeUndefined();
    expect(result.current.messages[0]?.status).toEqual({ type: 'running' });
  });

  it('uses the stored event-id cursor when subscribing before an action', async () => {
    const base = snapshotWithAssistantMessage(assistantMessageWithPendingApproval());
    const active = base.activeStream;
    if (active == null) {
      throw new Error('Expected active stream fixture');
    }
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      replaceSessionSnapshot(base, {
        activeStream: { ...active, subscribeCursor: { afterEventId: 'approval-required-1' } },
      }),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    await act(async () => {
      await result.current.respondToToolApproval({ approvalId: 'approval-1', approved: true });
    });

    expect(resumeTurnStream).toHaveBeenCalledWith(
      mockServer,
      'session-1',
      'turn-1',
      expect.any(PeerThreadFoldState),
      expect.any(AbortSignal),
      { afterEventId: 'approval-required-1' },
      undefined,
      expect.any(Function),
      expect.any(Function),
    );
  });

  it('queues a subscription when an action arrives while the paused segment is finishing', async () => {
    let releasePausedSegment: (() => void) | undefined;
    vi.mocked(streamTurnContent).mockImplementation(
      (
        _server,
        _sessionId,
        _fold,
        _options,
        _signal,
        _baseline,
        onTurnIdAvailable,
        _onSequenceNumber,
        onSubscribeCursor,
      ) =>
        (async function* () {
          onTurnIdAvailable?.('turn-paused');
          onSubscribeCursor?.({ afterEventId: 'approval-required-1' });
          yield {
            content: [...assistantMessageWithPendingApproval().content],
            status: { type: 'requires-action', reason: 'tool-calls' },
            sequenceNumber: 4,
            turnState: {
              status: 'paused',
            },
          };
          await new Promise<void>(resolve => {
            releasePausedSegment = resolve;
          });
        })(),
    );

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let sendPromise: Promise<void> | undefined;
    await act(async () => {
      sendPromise = result.current.sendTurn({ userMessage: 'run it' });
    });
    await waitFor(() => expect(collectPendingApprovals(result.current.messages)).toHaveLength(1));

    await act(async () => {
      await result.current.respondToToolApproval({ approvalId: 'approval-1', approved: true });
      releasePausedSegment?.();
      await sendPromise;
    });

    await waitFor(() => expect(resumeTurnStream).toHaveBeenCalledTimes(1));
    expect(resumeTurnStream).toHaveBeenCalledWith(
      mockServer,
      'session-1',
      'turn-paused',
      expect.any(PeerThreadFoldState),
      expect.any(AbortSignal),
      { afterEventId: 'approval-required-1' },
      expect.any(Array),
      expect.any(Function),
      expect.any(Function),
    );
  });

  it('restores a pending action when event submission fails', async () => {
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      snapshotWithAssistantMessage(assistantMessageWithPendingApproval()),
    );
    vi.mocked(mockServer.sendTurnEvents).mockRejectedValueOnce(new Error('event rejected'));
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1', onError }),
    );
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    await act(async () => {
      await expect(result.current.respondToToolApproval({ approvalId: 'approval-1', approved: true })).rejects.toThrow(
        'event rejected',
      );
    });

    expect(messageHasPendingApprovals(result.current.messages[0])).toBe(true);
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
  });

  it('reports a terminal turn error once while preserving its message projection', async () => {
    const onError = vi.fn();
    vi.mocked(streamTurnContent).mockImplementation(
      (_server, _sessionId, _fold, _options, _signal, _baseline, onTurnIdAvailable) =>
        (async function* () {
          onTurnIdAvailable?.('turn-error');
          yield {
            content: [{ type: 'text', text: 'partial output' }],
            status: { type: 'incomplete', reason: 'error', error: 'model failed' },
            turnState: {
              status: 'error',
              message: 'model failed',
              completedAt: new Date().toISOString(),
            },
          };
        })(),
    );
    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1', onError }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'fail' });
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toMatchObject({ message: 'model failed' });
    expect(result.current.messages.at(-1)).toMatchObject({
      role: 'assistant',
      status: { type: 'incomplete', reason: 'error', error: 'model failed' },
    });
  });

  it('cancel drains the stream gracefully and calls cancelSession', async () => {
    let resolveStream: (() => void) | undefined;
    vi.mocked(streamTurnContent).mockReturnValue(
      (async function* () {
        yield { content: [{ type: 'text' as const, text: 'partial' }] };
        await new Promise<void>(resolve => {
          resolveStream = resolve;
        });
      })(),
    );
    // cancelSession makes the backend close the SSE stream gracefully,
    // which ends the active iterator on its own.
    vi.mocked(mockServer.cancelSession).mockImplementation(async () => {
      resolveStream?.();
    });

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let sendPromise: Promise<void> | undefined;
    await act(async () => {
      sendPromise = result.current.sendTurn({ userMessage: 'hello' });
    });
    await waitFor(() => expect(result.current.isRunning).toBe(true));

    await act(async () => {
      await result.current.cancel();
      await sendPromise;
    });

    expect(mockServer.cancelSession).toHaveBeenCalledWith({ sessionId: 'session-1' });
    expect(result.current.isRunning).toBe(false);
    // No reconcile is triggered by cancel; the session was only loaded once
    // on mount and reconciles against the event log on the next page load.
    expect(loadSessionSnapshot).toHaveBeenCalledTimes(1);
  });

  it('subscribes before cancelling a paused turn and applies the terminal event', async () => {
    const pausedSnapshot = snapshotWithAssistantMessage(assistantMessageWithPendingApproval(), {
      runningTurn: {
        id: 'turn-1',
        sessionId: 'session-1',
        input: [{ type: 'user.message', content: 'run it' }],
        state: {
          status: 'paused',
        },
        createdAt: new Date().toISOString(),
      },
    });
    vi.mocked(loadSessionSnapshot).mockResolvedValue(pausedSnapshot);
    let releaseCancellation: (() => void) | undefined;
    vi.mocked(resumeTurnStream).mockReturnValue(
      (async function* () {
        await new Promise<void>(resolve => {
          releaseCancellation = resolve;
        });
        yield {
          content: [...assistantMessageWithPendingApproval().content],
          status: { type: 'incomplete', reason: 'cancelled' },
          turnState: {
            status: 'cancelled',
            reason: 'client-cancelled',
            completedAt: new Date().toISOString(),
          },
        };
      })(),
    );
    vi.mocked(mockServer.cancelSession).mockImplementation(async () => {
      releaseCancellation?.();
    });

    const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
    await waitFor(() => expect(resumeTurnStream).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.cancel();
    });

    expect(mockServer.cancelSession).toHaveBeenCalledWith({ sessionId: 'session-1' });
    expect(result.current.messages.at(-1)).toMatchObject({
      role: 'assistant',
      status: { type: 'incomplete', reason: 'cancelled' },
    });
  });

  it('clears isRunning when a supersede send fails before runStream starts', async () => {
    let resolveFirstStream: (() => void) | undefined;
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((callback: FrameRequestCallback) => {
        callback(performance.now());
        return 1;
      }),
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.mocked(streamTurnContent).mockReturnValue(
      (async function* () {
        yield { content: [{ type: 'text' as const, text: 'partial' }] };
        await new Promise<void>(resolve => {
          resolveFirstStream = resolve;
        });
      })(),
    );

    const getTurnHeaders = vi.fn();
    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'session-1',
        getTurnHeaders,
      }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // First turn starts running
    let firstTurnPromise: Promise<void> | undefined;
    await act(async () => {
      firstTurnPromise = result.current.sendTurn({ userMessage: 'turn 1' });
    });
    await waitFor(() =>
      expect(
        result.current.messages.some(
          message =>
            message.role === 'assistant' &&
            message.content.some(part => part.type === 'text' && part.text === 'partial'),
        ),
      ).toBe(true),
    );

    // A second send supersedes the first one, but getTurnHeaders rejects
    getTurnHeaders.mockRejectedValue(new Error('Auth token expired'));

    await act(async () => {
      await expect(result.current.sendTurn({ userMessage: 'turn 2' })).rejects.toThrow('Auth token expired');
    });

    // The first stream was aborted by the supersede, and wait for it to complete
    resolveFirstStream?.();
    await act(async () => {
      await firstTurnPromise?.catch(() => undefined);
    });

    expect(result.current.isRunning).toBe(false);
    const userTexts = result.current.messages
      .filter(message => message.role === 'user')
      .map(message =>
        message.content
          .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
          .map(part => part.text)
          .join(''),
      );
    expect(userTexts).toEqual(['turn 1']);
    // Failed send never installed a message, so the open tip stays painted.
    expect(result.current.messages.find(message => message.role === 'assistant')).toMatchObject({
      role: 'assistant',
      content: [{ type: 'text', text: 'partial' }],
    });
    expect(
      result.current.messages.some(
        message =>
          message.role === 'assistant' && message.status.type === 'incomplete' && message.status.reason === 'cancelled',
      ),
    ).toBe(false);
  });

  it('restores a paused tip when createTurn fails before turn.created', async () => {
    const onPreTurnFailure = vi.fn();
    const pausedSnapshot = snapshotWithAssistantMessage(assistantMessageWithPendingApproval(), {
      pendingUser: {
        turnId: 'turn-1',
        content: 'run it',
        createdAt: new Date(),
      },
      runningTurn: {
        id: 'turn-1',
        sessionId: 'session-1',
        input: [{ type: 'user.message', content: 'run it' }],
        state: { status: 'paused' },
        createdAt: new Date().toISOString(),
      },
    });
    vi.mocked(loadSessionSnapshot).mockResolvedValue(pausedSnapshot);
    vi.mocked(resumeTurnStream).mockReturnValue(
      (async function* () {
        // Keep the load-time subscribe open until send aborts it.
        await new Promise<void>(() => undefined);
      })(),
    );
    vi.mocked(streamTurnContent).mockImplementation(async function* () {
      throw new Error('Turn preparation failed');
    });

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'session-1',
      }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await waitFor(() => expect(collectPendingApprovals(result.current.messages).length).toBe(1));

    await act(async () => {
      await expect(
        result.current.sendTurn({
          userMessage: 'never mind',
          onPreTurnFailure,
        }),
      ).rejects.toThrow('Turn preparation failed');
    });

    expect(onPreTurnFailure).toHaveBeenCalledOnce();
    expect(
      result.current.messages.some(
        message =>
          message.role === 'user' && message.content.some(part => part.type === 'text' && part.text === 'never mind'),
      ),
    ).toBe(false);
    expect(collectPendingApprovals(result.current.messages)).toMatchObject([{ approvalId: 'approval-1' }]);
    expect(result.current.messages.find(message => message.role === 'assistant')).toMatchObject({
      status: { type: 'requires-action', reason: 'tool-calls' },
    });
    expect(result.current.isRunning).toBe(false);
  });

  it('keeps paused state when the backend rejects cancellation', async () => {
    vi.mocked(loadSessionSnapshot).mockResolvedValue(
      snapshotWithAssistantMessage(assistantMessageWithPendingApproval(), {
        runningTurn: {
          id: 'turn-1',
          sessionId: 'session-1',
          input: [{ type: 'user.message', content: 'run it' }],
          state: {
            status: 'paused',
          },
          createdAt: new Date().toISOString(),
        },
      }),
    );
    vi.mocked(resumeTurnStream).mockReturnValue(
      (async function* () {
        await new Promise<void>(() => undefined);
      })(),
    );
    vi.mocked(mockServer.cancelSession).mockRejectedValueOnce(new Error('paused cancellation unavailable'));
    const onError = vi.fn();
    const { result, unmount } = renderHook(() =>
      useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1', onError }),
    );
    await waitFor(() => expect(resumeTurnStream).toHaveBeenCalledTimes(1));

    await act(async () => {
      await expect(result.current.cancel()).rejects.toThrow('paused cancellation unavailable');
    });

    expect(onError).toHaveBeenCalledWith(expect.any(Error));
    expect(result.current.messages.at(-1)).toMatchObject({
      role: 'assistant',
      status: { type: 'requires-action', reason: 'tool-calls' },
    });
    unmount();
  });

  it('cancel clears isRunning even after a failed supersede', async () => {
    let resolveFirstStream: (() => void) | undefined;
    vi.mocked(streamTurnContent).mockReturnValue(
      (async function* () {
        yield { content: [{ type: 'text' as const, text: 'partial' }] };
        await new Promise<void>(resolve => {
          resolveFirstStream = resolve;
        });
      })(),
    );

    const getTurnHeaders = vi.fn();
    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'session-1',
        getTurnHeaders,
      }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    // First turn starts running
    let firstTurnPromise: Promise<void> | undefined;
    await act(async () => {
      firstTurnPromise = result.current.sendTurn({ userMessage: 'turn 1' });
    });
    await waitFor(() => expect(result.current.isRunning).toBe(true));

    // Second turn supersedes and fails
    getTurnHeaders.mockRejectedValue(new Error('Failed header resolution'));
    await act(async () => {
      await expect(result.current.sendTurn({ userMessage: 'turn 2' })).rejects.toThrow('Failed header resolution');
    });

    // User triggers cancel
    vi.mocked(mockServer.cancelSession).mockImplementation(async () => {
      resolveFirstStream?.();
    });

    await act(async () => {
      await result.current.cancel();
      await firstTurnPromise?.catch(() => undefined);
    });

    expect(result.current.isRunning).toBe(false);
  });

  describe('pre-turn failure rollback', () => {
    it('reports and restores a user message when initializeSession fails', async () => {
      const onError = vi.fn();
      const onPreTurnFailure = vi.fn();
      const initializeSession = vi.fn().mockRejectedValue(new Error('Draft session creation failed'));

      const { result } = renderHook(() =>
        useTrueForgeAgentMessages({
          server: mockServer,
          sessionId: undefined,
          initializeSession,
          onError,
        }),
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));
      expect(result.current.messages).toEqual([]);

      await act(async () => {
        await expect(
          result.current.sendTurn({
            userMessage: 'test message',
            onPreTurnFailure,
          }),
        ).rejects.toThrow('Draft session creation failed');
      });

      expect(result.current.messages).toEqual([]);
      expect(onPreTurnFailure).toHaveBeenCalledOnce();
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
      expect(initializeSession).toHaveBeenCalledOnce();
      expect(streamTurnContent).not.toHaveBeenCalled();
    });

    it('rolls back when the turns stream fails before turn.created', async () => {
      const onError = vi.fn();
      const onPreTurnFailure = vi.fn();
      vi.mocked(streamTurnContent).mockImplementation(async function* () {
        throw new Error('Turn preparation failed');
      });

      const { result } = renderHook(() =>
        useTrueForgeAgentMessages({
          server: mockServer,
          sessionId: 'session-1',
          onError,
        }),
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await expect(
          result.current.sendTurn({
            userMessage: 'test message',
            onPreTurnFailure,
          }),
        ).rejects.toThrow('Turn preparation failed');
      });

      expect(result.current.messages).toEqual([]);
      expect(onPreTurnFailure).toHaveBeenCalledOnce();
      expect(onError).toHaveBeenCalledWith(expect.any(Error));
    });

    it('does not roll back after turn.created registers the user message', async () => {
      const onError = vi.fn();
      const onPreTurnFailure = vi.fn();
      vi.mocked(streamTurnContent).mockImplementation(
        async function* (
          _server,
          _sessionId,
          _fold,
          _options,
          _signal,
          _baseline,
          onTurnIdAvailable,
          _onSequenceNumber,
          onSubscribeCursor,
        ) {
          onTurnIdAvailable?.('gateway-turn-123');
          onSubscribeCursor?.({ fromEventId: 'model-partial' });
          yield { content: [{ type: 'text' as const, text: 'partial' }], sequenceNumber: 4 };
          throw new Error('Mid-stream error');
        },
      );

      const { result } = renderHook(() =>
        useTrueForgeAgentMessages({
          server: mockServer,
          sessionId: 'session-1',
          onError,
        }),
      );

      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(async () => {
        await result.current.sendTurn({
          userMessage: 'test message',
          onPreTurnFailure,
        });
      });

      const userMessages = result.current.messages.filter(m => m.role === 'user');
      expect(userMessages).toHaveLength(1);
      expect(userMessages[0]?.content[0]).toMatchObject({
        type: 'text',
        text: 'test message',
      });
      expect(onPreTurnFailure).not.toHaveBeenCalled();
      // Reconnect via subscribe recovers; create-stream error is not surfaced.
      expect(onError).not.toHaveBeenCalled();
      expect(resumeTurnStream).toHaveBeenCalledWith(
        mockServer,
        'session-1',
        'gateway-turn-123',
        expect.anything(),
        expect.any(AbortSignal),
        { fromEventId: 'model-partial' },
        expect.anything(),
        expect.any(Function),
        expect.any(Function),
      );
    });
  });

  it('does not produce duplicate assistant message IDs when turn ends on mcp.auth_required with zero model messages', async () => {
    const mcpServers = [
      {
        id: 'linear-mcp',
        name: 'linear-mcp',
        authUrl: 'https://internal.test/oauth',
      },
    ];

    vi.mocked(streamTurnContent).mockImplementation(
      async function* (_server, _sessionId, _fold, _options, _signal, _baseline, onTurnIdAvailable) {
        const turnId = 'gateway-turn-mcp-1';
        onTurnIdAvailable?.(turnId);
        yield {
          content: [
            { type: 'text' as const, text: 'This agent needs access to external services before it can continue.' },
          ],
          status: { type: 'requires-action' as const, reason: 'interrupt' as const },
          metadata: { custom: { pendingMcpAuth: true, mcpServers } },
        };
      },
    );

    const { result } = renderHook(() =>
      useTrueForgeAgentMessages({
        server: mockServer,
        sessionId: 'session-1',
      }),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await result.current.sendTurn({ userMessage: 'hello' });
    });

    const assistantMessages = result.current.messages.filter(m => m.role === 'assistant');
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0]?.id).toBe('gateway-turn-mcp-1-assistant');
    expect(assistantMessages[0]?.status).toEqual({ type: 'requires-action', reason: 'interrupt' });
    expect(assistantMessages[0]?.metadata.custom?.['pendingMcpAuth']).toBe(true);

    const ids = result.current.messages.map(m => m.id);
    const uniqueIds = new Set(ids);
    expect(ids.length).toBe(uniqueIds.size);
  });

  describe('syncLatestTurn', () => {
    function userTexts(messages: readonly ThreadMessage[]): string[] {
      return messages.flatMap(message =>
        message.role === 'user' ? message.content.flatMap(part => (part.type === 'text' ? [part.text] : [])) : [],
      );
    }

    function snapshotWithTurns(texts: readonly string[]): SessionSnapshot {
      return replaceSessionSnapshot(createEmptySessionSnapshot(), {
        turns: texts.map((text, index) => ({
          id: `turn-${index + 1}`,
          userText: text,
          createdAt: new Date().toISOString(),
          state: { status: 'done' as const, requiredActions: [], completedAt: new Date().toISOString() },
          input: [{ type: 'user.message' as const, content: text }],
        })),
      });
    }

    function snapshotWithRunningTurn(turnId: string, userText: string): SessionSnapshot {
      return replaceSessionSnapshot(snapshotWithUserTurn('hello'), {
        runningTurn: {
          id: turnId,
          sessionId: 'session-1',
          input: [{ type: 'user.message', content: userText }],
          state: { status: 'running' },
          createdAt: new Date().toISOString(),
        },
      });
    }

    it('loads a turn started elsewhere once the open chat is idle', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello', 'from slack']));
      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'done');
      });

      expect(userTexts(result.current.messages)).toEqual(['hello', 'from slack']);
    });

    it('streams a turn that is still running when the sync finds it', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithRunningTurn('turn-2', 'from slack'));
      vi.mocked(resumeTurnStream).mockReturnValue(singleUpdateStream());
      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'running');
      });

      await waitFor(() => expect(resumeTurnStream).toHaveBeenCalled());
      await waitFor(() =>
        expect(result.current.messages.at(-1)).toMatchObject({
          role: 'assistant',
          content: [{ type: 'text', text: 'streamed reply' }],
        }),
      );
    });

    it('syncs a session that was created in this tab', async () => {
      const initializeSession = vi.fn().mockResolvedValue({ remoteId: 'session-new', externalId: undefined });
      const { result, rerender } = renderHook(
        ({ sessionId }: { sessionId: string | undefined }) =>
          useTrueForgeAgentMessages({ server: mockServer, sessionId, initializeSession }),
        { initialProps: { sessionId: undefined as string | undefined } },
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      vi.mocked(streamTurnContent).mockImplementation(
        async function* (_server, _sessionId, _fold, _options, _signal, _baseline, onTurnIdAvailable) {
          onTurnIdAvailable?.('turn-1');
          yield {
            content: [{ type: 'text' as const, text: 'streamed reply' }],
            turnState: { status: 'done' as const, requiredActions: [], completedAt: new Date().toISOString() },
          };
        },
      );
      await act(async () => {
        await result.current.sendTurn({ userMessage: 'hello there' });
      });

      rerender({ sessionId: 'session-new' });
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello there', 'from slack']));
      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'done');
      });

      expect(loadSessionSnapshot).toHaveBeenCalledWith(mockServer, 'session-new');
      expect(userTexts(result.current.messages)).toContain('from slack');
    });

    it('does not reload when the turn is already on screen', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      vi.mocked(loadSessionSnapshot).mockClear();

      await act(async () => {
        await result.current.syncLatestTurn('turn-1', 'done');
      });

      expect(loadSessionSnapshot).not.toHaveBeenCalled();
    });

    it('does not sync while the last turn is paused', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(
        replaceSessionSnapshot(snapshotWithUserTurn('hello'), {
          runningTurn: {
            id: 'turn-paused',
            sessionId: 'session-1',
            input: [{ type: 'user.message', content: 'hello' }],
            state: { status: 'paused' },
            createdAt: new Date().toISOString(),
          },
        }),
      );
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      vi.mocked(loadSessionSnapshot).mockClear();

      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'done');
      });

      expect(loadSessionSnapshot).not.toHaveBeenCalled();
    });

    it('reloads a paused turn that was resolved elsewhere', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(
        replaceSessionSnapshot(snapshotWithUserTurn('hello'), {
          runningTurn: {
            id: 'turn-paused',
            sessionId: 'session-1',
            input: [{ type: 'user.message', content: 'hello' }],
            state: { status: 'paused' },
            createdAt: new Date().toISOString(),
          },
        }),
      );
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      vi.mocked(loadSessionSnapshot).mockClear();
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));

      await act(async () => {
        await result.current.syncLatestTurn('turn-paused', 'paused');
      });
      expect(loadSessionSnapshot).not.toHaveBeenCalled();

      await act(async () => {
        await result.current.syncLatestTurn('turn-paused', 'done');
      });
      expect(loadSessionSnapshot).toHaveBeenCalledTimes(1);
    });

    it('reloads a shown turn whose stream is gone and which has since finished', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithRunningTurn('turn-2', 'from slack'));
      // A stream that ended without a terminal state, as after a dropped connection.
      vi.mocked(resumeTurnStream).mockReturnValue((async function* () {})());
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      vi.mocked(loadSessionSnapshot).mockClear();
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello', 'from slack']));

      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'done');
      });

      expect(loadSessionSnapshot).toHaveBeenCalledTimes(1);
    });

    it('does not reload while a send is in progress', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));
      let releaseHeaders: (() => void) | undefined;
      const getTurnHeaders = vi.fn(
        () =>
          new Promise<Record<string, string> | undefined>(resolve => {
            releaseHeaders = () => resolve(undefined);
          }),
      );
      const { result } = renderHook(() =>
        useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1', getTurnHeaders }),
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      let send: Promise<void> | undefined;
      act(() => {
        send = result.current.sendTurn({ userMessage: 'from me' });
      });
      await waitFor(() => expect(getTurnHeaders).toHaveBeenCalled());
      vi.mocked(loadSessionSnapshot).mockClear();

      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'done');
      });
      expect(loadSessionSnapshot).not.toHaveBeenCalled();

      await act(async () => {
        releaseHeaders?.();
        await send;
      });
      expect(userTexts(result.current.messages)).toContain('from me');
    });

    it('keeps a send that starts while a sync is loading history', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      let releaseSync: ((snapshot: SessionSnapshot) => void) | undefined;
      vi.mocked(loadSessionSnapshot).mockImplementation(
        () =>
          new Promise<SessionSnapshot>(resolve => {
            releaseSync = resolve;
          }),
      );
      let sync: Promise<void> | undefined;
      act(() => {
        sync = result.current.syncLatestTurn('turn-2', 'done');
      });
      await waitFor(() => expect(loadSessionSnapshot).toHaveBeenCalledTimes(1));

      await act(async () => {
        await result.current.sendTurn({ userMessage: 'from me' });
      });
      await act(async () => {
        releaseSync?.(snapshotWithTurns(['hello', 'from slack']));
        await sync;
      });

      expect(userTexts(result.current.messages)).toContain('from me');
      expect(userTexts(result.current.messages)).not.toContain('from slack');
    });

    it('stays silent when a sync fails and leaves the transcript alone', async () => {
      const onError = vi.fn();
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));
      const { result } = renderHook(() =>
        useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1', onError }),
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      vi.mocked(loadSessionSnapshot).mockRejectedValue(new Error('offline'));
      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'done');
      });

      expect(onError).not.toHaveBeenCalled();
      expect(userTexts(result.current.messages)).toEqual(['hello']);
    });

    it('does not keep reloading a turn that history still does not contain', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      vi.mocked(loadSessionSnapshot).mockClear();
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));

      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'done');
      });
      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'done');
      });

      expect(loadSessionSnapshot).toHaveBeenCalledTimes(1);
    });
    it('drops a sync that finishes after the user left for a new chat', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));
      const { result, rerender } = renderHook(
        ({ sessionId }: { sessionId: string | undefined }) =>
          useTrueForgeAgentMessages({ server: mockServer, sessionId }),
        { initialProps: { sessionId: 'session-1' as string | undefined } },
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      let releaseSync: ((snapshot: SessionSnapshot) => void) | undefined;
      vi.mocked(loadSessionSnapshot).mockClear();
      vi.mocked(loadSessionSnapshot).mockImplementation(
        () =>
          new Promise<SessionSnapshot>(resolve => {
            releaseSync = resolve;
          }),
      );
      let sync: Promise<void> | undefined;
      act(() => {
        sync = result.current.syncLatestTurn('turn-2', 'done');
      });
      await waitFor(() => expect(loadSessionSnapshot).toHaveBeenCalledTimes(1));

      rerender({ sessionId: undefined });
      await act(async () => {
        releaseSync?.(snapshotWithTurns(['hello', 'from slack']));
        await sync;
      });

      expect(userTexts(result.current.messages)).toEqual([]);
    });

    it('looks for a turn history did not contain again once the miss is old', async () => {
      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello']));
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      vi.mocked(loadSessionSnapshot).mockClear();

      const now = vi.spyOn(Date, 'now');
      try {
        now.mockReturnValue(1_000_000);
        await act(async () => {
          await result.current.syncLatestTurn('turn-2', 'done');
        });
        now.mockReturnValue(1_000_000 + 10_000);
        await act(async () => {
          await result.current.syncLatestTurn('turn-2', 'done');
        });
        expect(loadSessionSnapshot).toHaveBeenCalledTimes(1);

        vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello', 'from slack']));
        now.mockReturnValue(1_000_000 + 31_000);
        await act(async () => {
          await result.current.syncLatestTurn('turn-2', 'done');
        });
        expect(loadSessionSnapshot).toHaveBeenCalledTimes(2);
        expect(userTexts(result.current.messages)).toEqual(['hello', 'from slack']);
      } finally {
        now.mockRestore();
      }
    });

    it('keeps a sync when an older-history page that started before it finishes afterwards', async () => {
      const before = replaceSessionSnapshot(snapshotWithTurns(['hello']), {
        historyPagination: { hasOlder: true, olderPageToken: 'tok-1' },
      });
      vi.mocked(loadSessionSnapshot).mockResolvedValue(before);
      const { result } = renderHook(() => useTrueForgeAgentMessages({ server: mockServer, sessionId: 'session-1' }));
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      let releaseOlder: ((snapshot: SessionSnapshot) => void) | undefined;
      vi.mocked(prependOlderSessionHistory).mockImplementationOnce(
        () =>
          new Promise<SessionSnapshot>(resolve => {
            releaseOlder = resolve;
          }),
      );
      let older: Promise<void> | undefined;
      act(() => {
        older = result.current.loadOlderHistory();
      });
      await waitFor(() => expect(prependOlderSessionHistory).toHaveBeenCalled());

      vi.mocked(loadSessionSnapshot).mockResolvedValue(snapshotWithTurns(['hello', 'from slack']));
      await act(async () => {
        await result.current.syncLatestTurn('turn-2', 'done');
      });
      await act(async () => {
        releaseOlder?.(replaceSessionSnapshot(before, { historyPagination: { hasOlder: false } }));
        await older;
      });

      expect(userTexts(result.current.messages)).toEqual(['hello', 'from slack']);
      expect(result.current.isLoadingOlderHistory).toBe(false);
    });
  });
});
