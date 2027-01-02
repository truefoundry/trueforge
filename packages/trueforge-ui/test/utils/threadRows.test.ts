import { describe, expect, it } from 'vitest';

import {
  buildThreadRows,
  createThreadRowsBuilder,
  createThreadRowsStabilizer,
  findRowTargetForApproval,
  type ThreadRowMessage,
} from '@/utils/threadRows.js';

type UserMessageState = Extract<ThreadRowMessage, { role: 'user' }>;
type AssistantMessageState = Extract<ThreadRowMessage, { role: 'assistant' }>;

const baseComposer: ThreadRowMessage['composer'] = {
  text: '',
  role: 'user',
  attachments: [],
  runConfig: {},
  isEditing: false,
  canCancel: false,
  canSend: false,
  attachmentAccept: '*',
  isEmpty: true,
  type: 'edit',
  dictation: undefined,
  quote: undefined,
  queue: [],
};

const baseShared = {
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  parentId: null,
  isLast: false,
  branchNumber: 1,
  branchCount: 1,
  speech: undefined,
  composer: baseComposer,
  isCopied: false,
  isHovering: false,
  index: 0,
};

function makeUserMessage(id: string, text: string): UserMessageState {
  const part = { type: 'text' as const, text };
  return {
    ...baseShared,
    id,
    role: 'user',
    content: [part],
    attachments: [],
    metadata: { custom: {} },
    parts: [{ ...part, status: { type: 'complete' as const } }],
  };
}

function makeAssistantMessage(
  overrides: Partial<AssistantMessageState> & Pick<AssistantMessageState, 'id' | 'parts'>,
): AssistantMessageState {
  return {
    ...baseShared,
    role: 'assistant',
    content: [],
    status: { type: 'complete', reason: 'stop' },
    metadata: {
      unstable_state: null,
      unstable_annotations: [],
      unstable_data: [],
      steps: [],
      custom: {},
    },
    ...overrides,
  };
}

describe('buildThreadRows', () => {
  it('emits individual step rows for an expanded running coding turn', () => {
    const toolParts = Array.from({ length: 5 }, (_, i) => ({
      type: 'tool-call' as const,
      toolCallId: `tc-${i}`,
      toolName: 'exec',
      args: {},
      argsText: '{}',
      status: { type: 'complete' as const },
    }));
    const messages: ThreadRowMessage[] = [
      makeUserMessage('u1', 'build it'),
      makeAssistantMessage({
        id: 'a1',
        status: { type: 'running' },
        parts: toolParts,
      }),
    ];

    const rows = buildThreadRows({ messages, expandedOverrides: new Map() });
    expect(rows.map(r => r.type)).toEqual([
      'message',
      'agent-steps-header',
      'step-part',
      'step-part',
      'step-part',
      'step-part',
      'step-part',
      'assistant-footer',
    ]);
    const header = rows[1];
    expect(header?.type === 'agent-steps-header' && header.expanded).toBe(true);
    expect(header?.type === 'agent-steps-header' && header.toolCount).toBe(5);
  });

  it('auto-collapses Agent steps once a final answer is confirmed and expands on override', () => {
    const messages: ThreadRowMessage[] = [
      makeAssistantMessage({
        id: 'a1',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'tc-1',
            toolName: 'exec',
            args: {},
            argsText: '{}',
            status: { type: 'complete' },
          },
          { type: 'text', text: 'Done.', status: { type: 'complete' } },
        ],
      }),
    ];

    const collapsed = buildThreadRows({ messages, expandedOverrides: new Map() });
    expect(collapsed.map(r => r.type)).toEqual(['agent-steps-header', 'body-part', 'assistant-footer']);

    const header = collapsed[0];
    if (header?.type !== 'agent-steps-header') throw new Error('expected header');
    expect(header.expanded).toBe(false);

    const expanded = buildThreadRows({
      messages,
      expandedOverrides: new Map([[header.stepsKey, true]]),
    });
    expect(expanded.map(r => r.type)).toEqual(['agent-steps-header', 'step-part', 'body-part', 'assistant-footer']);
  });

  it('groups adjacent reasoning and parallel tool calls into single step rows', () => {
    const messages: ThreadRowMessage[] = [
      makeAssistantMessage({
        id: 'a1',
        status: { type: 'running' },
        metadata: {
          unstable_state: null,
          unstable_annotations: [],
          unstable_data: [],
          steps: [],
          custom: {
            parallelToolGroups: { 'tc-1': 'm1', 'tc-2': 'm1' },
          },
        },
        parts: [
          { type: 'reasoning', text: 'think 1', status: { type: 'complete' } },
          { type: 'reasoning', text: 'think 2', status: { type: 'complete' } },
          {
            type: 'tool-call',
            toolCallId: 'tc-1',
            toolName: 'read',
            args: {},
            argsText: '{}',
            status: { type: 'complete' },
          },
          {
            type: 'tool-call',
            toolCallId: 'tc-2',
            toolName: 'read',
            args: {},
            argsText: '{}',
            status: { type: 'complete' },
          },
        ],
      }),
    ];

    const rows = buildThreadRows({ messages, expandedOverrides: new Map() });
    expect(rows.map(r => r.type)).toEqual([
      'agent-steps-header',
      'step-reasoning',
      'step-parallel',
      'assistant-footer',
    ]);
  });
});

describe('createThreadRowsStabilizer', () => {
  it('returns the same array reference while tokens stream into an existing part', () => {
    const stabilize = createThreadRowsStabilizer();
    const first = stabilize(
      buildThreadRows({
        messages: [
          makeAssistantMessage({
            id: 'a1',
            status: { type: 'running' },
            parts: [{ type: 'text', text: 'Hel', status: { type: 'running' } }],
          }),
        ],
        expandedOverrides: new Map(),
      }),
    );
    const second = stabilize(
      buildThreadRows({
        messages: [
          makeAssistantMessage({
            id: 'a1',
            status: { type: 'running' },
            parts: [{ type: 'text', text: 'Hello world', status: { type: 'running' } }],
          }),
        ],
        expandedOverrides: new Map(),
      }),
    );

    expect(second).toBe(first);
  });
});

describe('createThreadRowsBuilder', () => {
  it('reuses row references for unchanged messages while a later message streams', () => {
    const buildRows = createThreadRowsBuilder();
    const overrides = new Map<string, boolean>();
    const firstUser = makeUserMessage('u1', 'first');
    const firstAssistant = makeAssistantMessage({
      id: 'a1',
      parts: [{ type: 'text', text: 'done', status: { type: 'complete' } }],
    });

    const firstPass = buildRows({
      messages: [
        firstUser,
        firstAssistant,
        makeAssistantMessage({
          id: 'a2',
          status: { type: 'running' },
          parts: [{ type: 'text', text: 'Hel', status: { type: 'running' } }],
        }),
      ],
      expandedOverrides: overrides,
    });
    const secondPass = buildRows({
      messages: [
        firstUser,
        firstAssistant,
        makeAssistantMessage({
          id: 'a2',
          status: { type: 'running' },
          parts: [{ type: 'text', text: 'Hello', status: { type: 'running' } }],
        }),
      ],
      expandedOverrides: overrides,
    });

    expect(secondPass).toBe(firstPass);
  });
});

describe('findRowTargetForApproval', () => {
  it('targets a collapsed Agent steps header with stepsKeyToExpand, then targets the step row once expanded', () => {
    const messages: ThreadRowMessage[] = [
      makeAssistantMessage({
        id: 'a1',
        parts: [
          {
            type: 'tool-call',
            toolCallId: 'tc-approval',
            toolName: 'exec',
            args: {},
            argsText: '{}',
            status: { type: 'requires-action', reason: 'interrupt' },
          },
          { type: 'text', text: 'Waiting.', status: { type: 'complete' } },
        ],
      }),
    ];

    const collapsed = buildThreadRows({ messages, expandedOverrides: new Map() });
    const collapsedTarget = findRowTargetForApproval({
      rows: collapsed,
      messageIndex: 0,
      messageId: 'a1',
      toolCallId: 'tc-approval',
    });
    expect(collapsedTarget?.rowIndex).toBe(0);
    expect(collapsedTarget?.stepsKeyToExpand).toBeDefined();

    const expanded = buildThreadRows({
      messages,
      expandedOverrides: new Map([[collapsedTarget?.stepsKeyToExpand ?? '', true]]),
    });
    const expandedTarget = findRowTargetForApproval({
      rows: expanded,
      messageIndex: 0,
      messageId: 'a1',
      toolCallId: 'tc-approval',
    });
    expect(expandedTarget).toEqual({ rowIndex: 1 });
  });
});
