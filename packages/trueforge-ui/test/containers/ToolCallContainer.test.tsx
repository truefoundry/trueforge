// @vitest-environment jsdom
import { ThreadPrimitive, type ThreadMessage, type ThreadMessageLike } from '@assistant-ui/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { AskUserPromptProps } from '@/atoms/adapters/AskUserPromptAdapter.js';
import type { SandboxToolCallCardProps } from '@/atoms/SandboxToolCallCard.js';
import type { SubAgentCardProps } from '@/atoms/SubAgentCard.js';
import type { ToolCallCardProps } from '@/atoms/ToolCallCard.js';
import { AssistantMessageContainer } from '@/containers/AssistantMessageContainer.js';
import { SessionReplayContext } from '@/containers/sessionReplayContext.js';
import { SlotsProvider, type SlotOverrides } from '@/theme/SlotsProvider.js';
import { RuntimeHarness } from './RuntimeHarness.js';

const { respondToNestedApproval } = vi.hoisted(() => ({
  respondToNestedApproval: vi.fn(),
}));

vi.mock('@truefoundry/trueforge-assistant-ui-runtime', async importOriginal => {
  const actual = await importOriginal<typeof import('@truefoundry/trueforge-assistant-ui-runtime')>();
  return {
    ...actual,
    useTrueForgeRespondToToolApproval: () => respondToNestedApproval,
  };
});

function openApprovalMenu() {
  fireEvent.click(screen.getByRole('button', { name: 'More approval options' }));
}

function renderToolCallMessage(content: ThreadMessageLike['content'], overrides?: SlotOverrides) {
  const message: ThreadMessageLike = { role: 'assistant', content };
  return render(
    <SlotsProvider overrides={overrides}>
      <RuntimeHarness messages={[message]}>
        <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
      </RuntimeHarness>
    </SlotsProvider>,
  );
}

function createToolCallCardProbe() {
  return vi.fn(({ toolName }: ToolCallCardProps) => <div>{toolName}</div>);
}

function createSandboxToolCallCardProbe() {
  return vi.fn(({ name }: SandboxToolCallCardProps) => <div>{name}</div>);
}

function createAskUserPromptProbe() {
  return vi.fn(({ answeredQuestions }: AskUserPromptProps) => (
    <div>{answeredQuestions?.map(question => question.answer).join('|')}</div>
  ));
}

function createSubAgentCardProbe() {
  return vi.fn(({ agentName, children }: SubAgentCardProps) => (
    <section>
      <div>{agentName}</div>
      {children}
    </section>
  ));
}

/** Pending approvals only surface part-level "requires-action" when the whole message is flagged too. */
function renderPendingApprovalMessage(content: ThreadMessageLike['content']) {
  const message: ThreadMessageLike = {
    role: 'assistant',
    content,
    status: { type: 'requires-action', reason: 'tool-calls' },
  };
  return render(
    <RuntimeHarness messages={[message]}>
      <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
    </RuntimeHarness>,
  );
}

describe('ToolCallContainer', () => {
  it('renders a running tool call without a result', () => {
    renderToolCallMessage([{ type: 'tool-call', toolCallId: '1', toolName: 'search_docs', args: {} }]);
    expect(screen.getByText('search_docs')).toBeInTheDocument();
    expect(screen.queryByText('Result:')).not.toBeInTheDocument();
  });

  it('renders args and result for a completed tool call once expanded', () => {
    renderToolCallMessage([
      {
        type: 'tool-call',
        toolCallId: '1',
        toolName: 'fetch_timezone',
        args: {},
        argsText: '{"tz":"UTC"}',
        result: '2026-07-01T00:00:00Z',
      },
    ]);
    fireEvent.click(screen.getByText('fetch_timezone'));
    const blocks = screen.getAllByTestId('tfy-tool-call-content-block');
    expect(blocks[0]).toHaveAttribute('data-content', expect.stringContaining('"tz"'));
    expect(blocks[1]).toHaveAttribute('data-content', '2026-07-01T00:00:00Z');
  });

  it('renders an error result once expanded', () => {
    renderToolCallMessage([
      {
        type: 'tool-call',
        toolCallId: '1',
        toolName: 'flaky_tool',
        args: {},
        result: 'boom',
        isError: true,
      },
    ]);
    fireEvent.click(screen.getByText('flaky_tool'));
    const blocks = screen.getAllByTestId('tfy-tool-call-content-block');
    expect(blocks[1]).toHaveTextContent('boom');
  });

  it('routes sandbox calls with parsed command and result details', () => {
    const SandboxToolCallCard = createSandboxToolCallCardProbe();
    const args = {
      command: 'pnpm test',
      intent: 'Run focused tests',
    };
    const result = {
      response: {
        exitCode: 0,
        result: 'Tests passed',
      },
    };

    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'sandbox-1',
          toolName: 'sandbox_exec',
          args: {},
          argsText: JSON.stringify(args),
          result,
        },
      ],
      { SandboxToolCallCard },
    );

    expect(SandboxToolCallCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        name: 'sandbox_exec',
        intent: 'Run focused tests',
        status: 'success',
        command: 'pnpm test',
        exitCode: 0,
        argsJson: JSON.stringify(args, null, 2),
        resultText: 'Tests passed',
        resultJson: JSON.stringify(result, null, 2),
      }),
    );
  });

  it.each([
    { name: 'shows the saved time in session replay', isReplay: true, approved: undefined, expected: '3.2s' },
    { name: 'hides the final time in live chat', isReplay: false, approved: undefined, expected: undefined },
    { name: 'hides the time of a denied call', isReplay: true, approved: false, expected: undefined },
  ])('$name for a finished sandbox call', ({ isReplay, approved, expected }) => {
    const SandboxToolCallCard = createSandboxToolCallCardProbe();
    const startedAt = Date.parse('2026-07-01T00:00:00.000Z');
    const message: ThreadMessageLike = {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'sandbox-timed',
          toolName: 'exec',
          args: {},
          argsText: JSON.stringify({ command: 'ls', intent: 'List files' }),
          result: { success: true, response: { exitCode: 0, result: 'a.txt' } },
          timing: { startedAt, completedAt: startedAt + 3_200 },
          ...(approved === undefined ? {} : { approval: { id: 'sandbox-timed', approved } }),
        },
      ],
    };

    render(
      <SlotsProvider overrides={{ SandboxToolCallCard }}>
        <SessionReplayContext.Provider value={isReplay}>
          <RuntimeHarness messages={[message]}>
            <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
          </RuntimeHarness>
        </SessionReplayContext.Provider>
      </SlotsProvider>,
    );

    expect(SandboxToolCallCard.mock.calls[0]?.[0].durationText).toBe(expected);
  });

  it.each([{ isReplay: true }, { isReplay: false }])(
    'passes no elapsed time to a running sandbox call (session replay: $isReplay)',
    ({ isReplay }) => {
      const SandboxToolCallCard = createSandboxToolCallCardProbe();
      const message: ThreadMessageLike = {
        role: 'assistant',
        status: { type: 'running' },
        content: [
          {
            type: 'tool-call',
            toolCallId: 'sandbox-running',
            toolName: 'exec',
            args: {},
            argsText: JSON.stringify({ command: 'sleep 5', intent: 'Wait' }),
            timing: { startedAt: Date.now() - 5_000 },
          },
        ],
      };

      render(
        <SlotsProvider overrides={{ SandboxToolCallCard }}>
          <SessionReplayContext.Provider value={isReplay}>
            <RuntimeHarness messages={[message]}>
              <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
            </RuntimeHarness>
          </SessionReplayContext.Provider>
        </SlotsProvider>,
      );

      const props = SandboxToolCallCard.mock.calls[0]?.[0];
      expect(props?.status).toBe('running');
      expect(props?.durationText).toBeUndefined();
    },
  );

  it('marks sandbox calls with MCP error payloads as failed', () => {
    const SandboxToolCallCard = createSandboxToolCallCardProbe();
    const result = {
      error: [{ type: 'text', text: 'Sandbox initialization failed: Invalid credentials' }],
    };

    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'sandbox-error',
          toolName: 'sandbox_exec',
          args: {},
          argsText: JSON.stringify({ command: 'pwd', intent: 'Check sandbox' }),
          result,
        },
      ],
      { SandboxToolCallCard },
    );

    expect(SandboxToolCallCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        status: 'error',
      }),
    );
  });

  it('marks sandbox timeouts with success:false as failed', () => {
    const SandboxToolCallCard = createSandboxToolCallCardProbe();

    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'sandbox-timeout',
          toolName: 'exec',
          args: {},
          argsText: JSON.stringify({ command: 'sleep 600', intent: 'Long command' }),
          result: { success: false, error: 'Sandbox exec timed out after 300s' },
        },
      ],
      { SandboxToolCallCard },
    );

    expect(SandboxToolCallCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        status: 'error',
      }),
    );
  });

  it('keeps nonzero sandbox exit codes as success for the step icon', () => {
    const SandboxToolCallCard = createSandboxToolCallCardProbe();
    const result = {
      success: true,
      response: {
        exitCode: 1,
        result: 'command failed',
      },
    };

    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'sandbox-exit-1',
          toolName: 'sandbox_exec',
          args: {},
          argsText: JSON.stringify({ command: 'false', intent: 'Expect nonzero' }),
          result,
        },
      ],
      { SandboxToolCallCard },
    );

    expect(SandboxToolCallCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        status: 'success',
        exitCode: 1,
      }),
    );
  });

  it('passes error status to MCP and generic tool cards when result has top-level error', () => {
    const ToolCallCard = createToolCallCardProbe();
    const result = {
      error: [{ type: 'text', text: 'Tool failed' }],
    };

    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'mcp-error',
          toolName: 'call_tool',
          args: {},
          argsText: JSON.stringify({
            mcp_server: 'github',
            tool_name: 'search',
            input: { q: 'x' },
          }),
          result,
        },
      ],
      { ToolCallCard },
    );

    expect(ToolCallCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        status: 'error',
      }),
    );

    ToolCallCard.mockClear();
    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'generic-error',
          toolName: 'search_docs',
          args: {},
          argsText: '{"query":"example"}',
          result,
        },
      ],
      { ToolCallCard },
    );

    expect(ToolCallCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        status: 'error',
      }),
    );
  });

  it('replays a completed ask-user call with a custom answer', () => {
    const AskUserPrompt = createAskUserPromptProbe();

    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'question-1',
          toolName: 'ask_user_question',
          args: {},
          argsText: JSON.stringify({
            question: 'Choose a report format',
            options: ['Summary', 'Full report'],
          }),
          result: { content: 'Annotated report' },
        },
      ],
      { AskUserPrompt },
    );

    expect(AskUserPrompt.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        questions: [],
        answeredQuestions: [
          {
            id: 'question-1',
            question: 'Choose a report format',
            options: ['Summary', 'Full report'],
            answer: 'Annotated report',
            isCustom: true,
          },
        ],
        readOnly: true,
      }),
    );
  });

  it('hides pending ask_user in live chat so the composer owns the prompt', () => {
    const AskUserPrompt = createAskUserPromptProbe();

    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'question-pending',
          toolName: 'ask_user_question',
          args: {},
          argsText: JSON.stringify({
            question: 'Which environment?',
            options: ['staging', 'production'],
          }),
          interrupt: { type: 'human', payload: {} },
        },
      ],
      { AskUserPrompt },
    );

    expect(AskUserPrompt).not.toHaveBeenCalled();
  });

  it('hides streaming ask_user in live chat before interrupt is set', () => {
    const AskUserPrompt = createAskUserPromptProbe();

    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'question-streaming',
          toolName: 'ask_user_question',
          args: {},
          argsText: JSON.stringify({
            question: 'Which environment?',
            options: ['staging', 'production'],
          }),
        },
      ],
      { AskUserPrompt },
    );

    expect(AskUserPrompt).not.toHaveBeenCalled();
  });

  it('renders pending ask_user as read-only Unanswered in session replay', () => {
    const AskUserPrompt = createAskUserPromptProbe();
    const message: ThreadMessageLike = {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'question-pending',
          toolName: 'ask_user_question',
          args: {},
          argsText: JSON.stringify({
            question: 'Which environment?',
            options: ['staging', 'production'],
          }),
          interrupt: { type: 'human', payload: {} },
        },
      ],
    };

    render(
      <SlotsProvider overrides={{ AskUserPrompt }}>
        <SessionReplayContext.Provider value={true}>
          <RuntimeHarness messages={[message]}>
            <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
          </RuntimeHarness>
        </SessionReplayContext.Provider>
      </SlotsProvider>,
    );

    expect(AskUserPrompt.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        questions: [
          {
            id: 'question-pending',
            question: 'Which environment?',
            options: ['staging', 'production'],
          },
        ],
        currentQuestion: {
          id: 'question-pending',
          question: 'Which environment?',
          options: ['staging', 'production'],
        },
        currentAnswer: { radioValue: '', custom: '' },
        readOnly: true,
      }),
    );
  });

  it('routes sub-agent metadata and renders its nested assistant content', () => {
    const SubAgentCard = createSubAgentCardProbe();
    const nestedMessage: ThreadMessage = {
      id: 'nested-message-1',
      role: 'assistant',
      createdAt: new Date('2026-07-01T00:00:00Z'),
      content: [{ type: 'text', text: 'Nested agent response' }],
      status: { type: 'complete', reason: 'stop' },
      metadata: {
        unstable_state: null,
        unstable_annotations: [],
        unstable_data: [],
        steps: [],
        custom: {
          subAgent: {
            title: 'Research specialist',
            input: 'Find primary sources',
          },
        },
      },
    };

    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'sub-agent-1',
          toolName: 'create_sub_agent',
          args: {},
          messages: [nestedMessage],
        },
      ],
      { SubAgentCard },
    );

    expect(SubAgentCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        agentName: 'Research specialist',
        instruction: 'Find primary sources',
        stepCount: 1,
        status: 'success',
      }),
    );
    expect(screen.getByText('Nested agent response')).toBeInTheDocument();
  });

  it('routes Allow inside a sub-agent to the nested tool approval id', () => {
    respondToNestedApproval.mockClear();
    const SubAgentCard = createSubAgentCardProbe();
    const nestedMessage: ThreadMessage = {
      id: 'nested-message-1',
      role: 'assistant',
      createdAt: new Date('2026-07-01T00:00:00Z'),
      content: [
        {
          type: 'tool-call',
          toolCallId: 'nested-tool-1',
          toolName: 'delete_file',
          args: {},
          argsText: '{}',
          interrupt: { type: 'human', payload: {} },
          approval: { id: 'nested-approval-1', approved: undefined },
        },
      ],
      status: { type: 'requires-action', reason: 'tool-calls' },
      metadata: {
        unstable_state: null,
        unstable_annotations: [],
        unstable_data: [],
        steps: [],
        custom: {
          subAgent: {
            title: 'Research specialist',
            input: 'Clean up temp files',
          },
        },
      },
    };

    render(
      <SlotsProvider overrides={{ SubAgentCard }}>
        <RuntimeHarness
          messages={[
            {
              role: 'assistant',
              status: { type: 'requires-action', reason: 'tool-calls' },
              content: [
                {
                  type: 'tool-call',
                  toolCallId: 'sub-agent-1',
                  toolName: 'create_sub_agent',
                  args: {},
                  // Parent create_sub_agent has no approval — only the nested tool does.
                  messages: [nestedMessage],
                },
              ],
            },
          ]}
        >
          <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
        </RuntimeHarness>
      </SlotsProvider>,
    );

    openApprovalMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Approve once' }));
    expect(respondToNestedApproval).toHaveBeenCalledWith(
      expect.objectContaining({ approvalId: 'nested-approval-1', approved: true }),
    );
  });

  it('auto-expands and shows the approval bar while an approval is pending', () => {
    renderPendingApprovalMessage([
      {
        type: 'tool-call',
        toolCallId: '1',
        toolName: 'delete_file',
        args: {},
        interrupt: { type: 'human', payload: {} },
        approval: { id: 'approval-1', approved: undefined },
      },
    ]);
    expect(screen.getByRole('button', { name: 'Approve once' })).toBeInTheDocument();
    openApprovalMenu();
    expect(screen.getByRole('menuitem', { name: 'Deny' })).toBeInTheDocument();
  });

  it('shows the approval bar for a pending sandbox call', () => {
    renderPendingApprovalMessage([
      {
        type: 'tool-call',
        toolCallId: 'sandbox-1',
        toolName: 'sandbox_exec',
        args: {},
        argsText: '{"command":"rm -rf output"}',
        interrupt: { type: 'human', payload: {} },
        approval: { id: 'sandbox-approval', approved: undefined },
      },
    ]);

    expect(screen.getByRole('button', { name: 'Approve once' })).toBeInTheDocument();
    openApprovalMenu();
    expect(screen.getByRole('menuitem', { name: 'Deny' })).toBeInTheDocument();
  });

  it('shows the approval bar for a pending list_tools call', () => {
    renderPendingApprovalMessage([
      {
        type: 'tool-call',
        toolCallId: 'list-tools-1',
        toolName: 'list_tools',
        args: {},
        argsText: '{"mcp_server":"github-team"}',
        interrupt: { type: 'human', payload: {} },
        approval: { id: 'list-tools-approval', approved: undefined },
      },
    ]);

    expect(screen.getByRole('button', { name: 'Approve once' })).toBeInTheDocument();
    openApprovalMenu();
    expect(screen.getByRole('menuitem', { name: 'Deny' })).toBeInTheDocument();
  });

  it('calls onRespondToToolApproval when Allow is clicked', async () => {
    respondToNestedApproval.mockClear();
    renderPendingApprovalMessage([
      {
        type: 'tool-call',
        toolCallId: '1',
        toolName: 'delete_file',
        args: {},
        interrupt: { type: 'human', payload: {} },
        approval: { id: 'approval-1', approved: undefined },
      },
    ]);
    openApprovalMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Approve once' }));
    await waitFor(() =>
      expect(respondToNestedApproval).toHaveBeenCalledWith(
        expect.objectContaining({ approvalId: 'approval-1', approved: true }),
      ),
    );
  });

  it('includes the denial reason when Deny is submitted', async () => {
    respondToNestedApproval.mockClear();
    renderPendingApprovalMessage([
      {
        type: 'tool-call',
        toolCallId: '1',
        toolName: 'delete_file',
        args: {},
        interrupt: { type: 'human', payload: {} },
        approval: { id: 'approval-1', approved: undefined },
      },
    ]);
    openApprovalMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Deny' }));
    fireEvent.change(screen.getByPlaceholderText('Enter reason for denial (optional)'), {
      target: { value: 'Denied by user' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() =>
      expect(respondToNestedApproval).toHaveBeenCalledWith(
        expect.objectContaining({
          approvalId: 'approval-1',
          approved: false,
          reason: 'Denied by user',
        }),
      ),
    );
  });

  it('denies without a reason when Submit is clicked empty', async () => {
    respondToNestedApproval.mockClear();
    renderPendingApprovalMessage([
      {
        type: 'tool-call',
        toolCallId: '1',
        toolName: 'delete_file',
        args: {},
        interrupt: { type: 'human', payload: {} },
        approval: { id: 'approval-1', approved: undefined },
      },
    ]);
    openApprovalMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Deny' }));
    expect(screen.getByPlaceholderText('Enter reason for denial (optional)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await waitFor(() =>
      expect(respondToNestedApproval).toHaveBeenCalledWith(
        expect.objectContaining({
          approvalId: 'approval-1',
          approved: false,
        }),
      ),
    );
    expect(respondToNestedApproval.mock.calls[0]?.[0]).not.toHaveProperty('reason');
  });

  it('renders declared approval options with their labels', () => {
    renderPendingApprovalMessage([
      {
        type: 'tool-call',
        toolCallId: '1',
        toolName: 'run_migration',
        args: {},
        interrupt: { type: 'human', payload: {} },
        approval: {
          id: 'approval-1',
          approved: undefined,
          options: [
            { id: 'opt-allow', kind: 'allow-once' },
            { id: 'opt-deny', kind: 'reject-once' },
          ],
        },
      },
    ]);
    expect(screen.getByRole('button', { name: 'Approve once' })).toBeInTheDocument();
    openApprovalMenu();
    expect(screen.getByRole('menuitem', { name: 'Deny' })).toBeInTheDocument();
  });

  it('opens the denial reason field from the menu', () => {
    renderPendingApprovalMessage([
      {
        type: 'tool-call',
        toolCallId: '1',
        toolName: 'run_migration',
        args: {},
        interrupt: { type: 'human', payload: {} },
        approval: { id: 'approval-1', approved: undefined },
      },
    ]);
    openApprovalMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Deny' }));
    expect(screen.getByPlaceholderText('Enter reason for denial (optional)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
  });

  it.each([
    ['list_tools', '{"mcp_server":"github-team"}', 'github-team'],
    ['call_tool', '{"mcp_server":"slack-workspace","tool_name":"send_message","input":{}}', 'slack-workspace'],
    ['get_tool_info', '{"mcp_server":"linear-integration","tool_name":"create_issue"}', 'linear-integration'],
  ])('passes mcpServerName for %s', (toolName, argsText, mcpServerName) => {
    const ToolCallCard = createToolCallCardProbe();
    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: '1',
          toolName,
          args: {},
          argsText,
        },
      ],
      { ToolCallCard },
    );

    expect(ToolCallCard.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ mcpServerName }));
  });

  it('does not pass mcpServerName for non-MCP tools', () => {
    const ToolCallCard = createToolCallCardProbe();
    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: '1',
          toolName: 'search_docs',
          args: {},
          argsText: '{"query":"example"}',
        },
      ],
      { ToolCallCard },
    );

    expect(ToolCallCard).toHaveBeenCalledOnce();
    const [call] = ToolCallCard.mock.calls;
    if (!call) throw new Error('Expected ToolCallCard to render');
    expect(call[0].mcpServerName).toBeUndefined();
  });

  it('pretty-prints web_search and web_fetch objectives like sandbox exec', () => {
    const ToolCallCard = createToolCallCardProbe();
    const startedAt = Date.parse('2026-07-01T00:00:00.000Z');
    const message: ThreadMessageLike = {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'ws-1',
          toolName: 'web_search',
          args: {},
          argsText: JSON.stringify({
            objective: 'Find Depot docs on pnpm cache mounts',
            search_queries: ['depot pnpm cache mount'],
          }),
          result: { hits: [] },
          timing: { startedAt, completedAt: startedAt + 800 },
        },
        {
          type: 'tool-call',
          toolCallId: 'wf-1',
          toolName: 'web_fetch',
          args: {},
          argsText: JSON.stringify({
            objective: 'Extract pnpm mount flags from Depot docs',
            urls: ['https://depot.dev/docs'],
          }),
          result: { pages: [] },
          timing: { startedAt, completedAt: startedAt + 1200 },
        },
        {
          type: 'tool-call',
          toolCallId: 'ws-2',
          toolName: 'web_search',
          args: {},
          argsText: JSON.stringify({ search_queries: ['buildkit shared cache'] }),
          result: { hits: [] },
        },
      ],
    };

    render(
      <SlotsProvider overrides={{ ToolCallCard }}>
        <SessionReplayContext.Provider value={true}>
          <RuntimeHarness messages={[message]}>
            <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
          </RuntimeHarness>
        </SessionReplayContext.Provider>
      </SlotsProvider>,
    );

    expect(ToolCallCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        toolName: 'Find Depot docs on pnpm cache mounts',
        icon: 'searchGlobe',
        iconVariant: 'primary',
        awaiting: false,
        status: 'success',
        finishedText: '0.8s',
      }),
    );
    expect(ToolCallCard.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        toolName: 'Extract pnpm mount flags from Depot docs',
        icon: 'searchGlobe',
        iconVariant: 'primary',
        awaiting: false,
        status: 'success',
        finishedText: '1.2s',
      }),
    );
    expect(ToolCallCard.mock.calls[2]?.[0]).toEqual(
      expect.objectContaining({
        toolName: 'buildkit shared cache',
        icon: 'searchGlobe',
        iconVariant: 'primary',
      }),
    );
  });

  it('shows Searching and Fetching awaiting text while web tools are running', () => {
    const ToolCallCard = createToolCallCardProbe();
    const message: ThreadMessageLike = {
      role: 'assistant',
      status: { type: 'running' },
      content: [
        {
          type: 'tool-call',
          toolCallId: 'ws-run',
          toolName: 'web_search',
          args: {},
          argsText: JSON.stringify({ objective: 'Check pnpm 11 store path', search_queries: ['pnpm 11 store'] }),
        },
      ],
    };

    render(
      <SlotsProvider overrides={{ ToolCallCard }}>
        <RuntimeHarness messages={[message]}>
          <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
        </RuntimeHarness>
      </SlotsProvider>,
    );

    expect(ToolCallCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        toolName: 'Check pnpm 11 store path',
        icon: 'searchGlobe',
        awaiting: true,
        awaitingText: 'Searching…',
        finishedText: undefined,
      }),
    );
  });

  it('falls back to the raw tool name when web_search args are unparseable', () => {
    const ToolCallCard = createToolCallCardProbe();
    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'ws-bad',
          toolName: 'web_search',
          args: {},
          argsText: '{malformed json',
          result: { hits: [] },
        },
      ],
      { ToolCallCard },
    );

    const callProps = ToolCallCard.mock.calls[0]?.[0];
    expect(callProps).toEqual(
      expect.objectContaining({
        toolName: 'web_search',
        status: 'success',
      }),
    );
    expect(callProps?.icon).toBeUndefined();
    expect(callProps?.iconVariant).toBeUndefined();
  });

  it('pretty-prints memory, artifact, and utility built-in tools with reused feature icons', () => {
    const ToolCallCard = createToolCallCardProbe();
    const startedAt = Date.parse('2026-07-01T00:00:00.000Z');
    const message: ThreadMessageLike = {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          toolCallId: 'mem-search',
          toolName: 'memory_search',
          args: {},
          argsText: JSON.stringify({ query: 'dietary preferences' }),
          result: { facts: [] },
          timing: { startedAt, completedAt: startedAt + 300 },
        },
        {
          type: 'tool-call',
          toolCallId: 'mem-add',
          toolName: 'memory_add',
          args: {},
          argsText: JSON.stringify({ content: 'Prefer concise PR descriptions' }),
          result: { saved: true },
          timing: { startedAt, completedAt: startedAt + 400 },
        },
        {
          type: 'tool-call',
          toolCallId: 'art-push',
          toolName: 'push_artifact',
          args: {},
          argsText: JSON.stringify({ name: 'Q3 Report.pdf', path: '/workspace/q3.pdf' }),
          result: { artifact_id: 'art-1', name: 'Q3 Report.pdf' },
          timing: { startedAt, completedAt: startedAt + 600 },
        },
        {
          type: 'tool-call',
          toolCallId: 'art-pull',
          toolName: 'pull_artifact',
          args: {},
          argsText: JSON.stringify({ artifact_id: 'art-1' }),
          result: { entry_point: 'q3.pdf', downloaded_dir: '/tmp/art-1' },
          timing: { startedAt, completedAt: startedAt + 500 },
        },
        {
          type: 'tool-call',
          toolCallId: 'art-list',
          toolName: 'list_artifacts',
          args: {},
          argsText: '{}',
          result: { artifacts: [] },
          timing: { startedAt, completedAt: startedAt + 200 },
        },
        {
          type: 'tool-call',
          toolCallId: 'art-update',
          toolName: 'update_artifact',
          args: {},
          argsText: JSON.stringify({ artifact_id: 'art-1', name: 'Q4 Report.pdf' }),
          result: { data: { id: 'art-1', name: 'Q4 Report.pdf' } },
          timing: { startedAt, completedAt: startedAt + 250 },
        },
        {
          type: 'tool-call',
          toolCallId: 'dt-1',
          toolName: 'get_current_datetime',
          args: {},
          argsText: '{}',
          result: { iso: '2026-07-01T00:00:00.000Z', unixEpochMS: startedAt },
          timing: { startedAt, completedAt: startedAt + 100 },
        },
        {
          type: 'tool-call',
          toolCallId: 'openui-1',
          toolName: 'get_openui_instructions',
          args: {},
          argsText: '{}',
          result: 'OpenUI syntax...',
          timing: { startedAt, completedAt: startedAt + 150 },
        },
      ],
    };

    render(
      <SlotsProvider overrides={{ ToolCallCard }}>
        <SessionReplayContext.Provider value={true}>
          <RuntimeHarness messages={[message]}>
            <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
          </RuntimeHarness>
        </SessionReplayContext.Provider>
      </SlotsProvider>,
    );

    const calls = ToolCallCard.mock.calls.map(c => c[0]);
    expect(calls[0]).toEqual(
      expect.objectContaining({
        toolName: 'dietary preferences',
        icon: 'brain',
        iconVariant: 'primary',
        finishedText: '0.3s',
      }),
    );
    expect(calls[1]).toEqual(
      expect.objectContaining({
        toolName: 'Prefer concise PR descriptions',
        icon: 'brain',
        iconVariant: 'primary',
        finishedText: '0.4s',
      }),
    );
    expect(calls[2]).toEqual(
      expect.objectContaining({
        toolName: 'Save artifact · Q3 Report.pdf',
        icon: 'gallery-horizontal-end',
        iconVariant: 'primary',
        finishedText: '0.6s',
      }),
    );
    expect(calls[3]).toEqual(
      expect.objectContaining({
        toolName: 'Pull artifact · q3.pdf',
        icon: 'gallery-horizontal-end',
        iconVariant: 'primary',
        finishedText: '0.5s',
      }),
    );
    expect(calls[4]).toEqual(
      expect.objectContaining({
        toolName: 'Listing artifacts',
        icon: 'gallery-horizontal-end',
        iconVariant: 'primary',
        finishedText: '0.2s',
      }),
    );
    expect(calls[5]).toEqual(
      expect.objectContaining({
        toolName: 'Rename artifact · Q4 Report.pdf',
        icon: 'gallery-horizontal-end',
        iconVariant: 'primary',
        finishedText: '0.2s',
      }),
    );
    expect(calls[6]).toEqual(
      expect.objectContaining({
        toolName: 'Checking current time',
        icon: 'clock',
        iconVariant: 'primary',
        finishedText: '0.1s',
      }),
    );
    expect(calls[7]).toEqual(
      expect.objectContaining({
        toolName: 'Loading OpenUI instructions',
        icon: 'book-open',
        iconVariant: 'primary',
        finishedText: '0.1s',
      }),
    );
  });

  it('shows running awaitingText for memory and artifact built-ins', () => {
    const ToolCallCard = createToolCallCardProbe();
    const message: ThreadMessageLike = {
      role: 'assistant',
      status: { type: 'running' },
      content: [
        {
          type: 'tool-call',
          toolCallId: 'mem-search-run',
          toolName: 'memory_search',
          args: {},
          argsText: JSON.stringify({ query: 'deploy preferences' }),
        },
        {
          type: 'tool-call',
          toolCallId: 'mem-add-run',
          toolName: 'memory_add',
          args: {},
          argsText: JSON.stringify({ content: 'Keep PRs small' }),
        },
        {
          type: 'tool-call',
          toolCallId: 'art-push-run',
          toolName: 'push_artifact',
          args: {},
          argsText: JSON.stringify({ name: 'report.pdf', path: '/tmp/report.pdf' }),
        },
      ],
    };

    render(
      <SlotsProvider overrides={{ ToolCallCard }}>
        <RuntimeHarness messages={[message]}>
          <ThreadPrimitive.Messages>{() => <AssistantMessageContainer />}</ThreadPrimitive.Messages>
        </RuntimeHarness>
      </SlotsProvider>,
    );

    expect(ToolCallCard.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        toolName: 'deploy preferences',
        icon: 'brain',
        awaiting: true,
        awaitingText: 'Searching memory…',
      }),
    );
    expect(ToolCallCard.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        toolName: 'Keep PRs small',
        icon: 'brain',
        awaiting: true,
        awaitingText: 'Saving memory…',
      }),
    );
    expect(ToolCallCard.mock.calls[2]?.[0]).toEqual(
      expect.objectContaining({
        toolName: 'Save artifact · report.pdf',
        icon: 'gallery-horizontal-end',
        awaiting: true,
        awaitingText: 'Saving…',
      }),
    );
  });

  it('falls back to the generic ToolCallCard when memory, artifact, or utility args are unparseable', () => {
    const ToolCallCard = createToolCallCardProbe();
    renderToolCallMessage(
      [
        {
          type: 'tool-call',
          toolCallId: 'mem-bad',
          toolName: 'memory_search',
          args: {},
          argsText: '{malformed json',
          result: { facts: [] },
        },
        {
          type: 'tool-call',
          toolCallId: 'art-bad',
          toolName: 'push_artifact',
          args: {},
          argsText: '{malformed json',
          result: { artifact_id: 'art-1', name: 'Ignored' },
        },
        {
          type: 'tool-call',
          toolCallId: 'dt-bad',
          toolName: 'get_current_datetime',
          args: {},
          argsText: '{malformed json',
          result: '2026-07-01T00:00:00Z',
        },
        {
          type: 'tool-call',
          toolCallId: 'openui-bad',
          toolName: 'get_openui_instructions',
          args: {},
          argsText: '{malformed json',
          result: 'instructions',
        },
      ],
      { ToolCallCard },
    );

    const expectedNames = ['memory_search', 'push_artifact', 'get_current_datetime', 'get_openui_instructions'];
    expectedNames.forEach((toolName, index) => {
      const callProps = ToolCallCard.mock.calls[index]?.[0];
      expect(callProps).toEqual(expect.objectContaining({ toolName, status: 'success' }));
      expect(callProps?.icon).toBeUndefined();
      expect(callProps?.iconVariant).toBeUndefined();
    });
  });
});
