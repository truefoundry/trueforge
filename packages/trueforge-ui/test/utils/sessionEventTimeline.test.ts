import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import type { SessionEventItem } from '@/server/types.js';
import { buildSessionMetrics } from '@/utils/buildSessionMetrics.js';
import { buildSessionTimelineSegments, sessionHasOpenPause } from '@/utils/buildSessionTimelineSegments.js';
import {
  formatTimelineDuration,
  getSessionEventColor,
  type SessionEventTimelineSegment,
} from '@/utils/sessionEventTimeline.js';
import {
  buildTimelineAxisTicks,
  compressInterTurnGaps,
  compressIntraTurnPauses,
  formatTimelineAxisDuration,
  getActiveTimelineMs,
  getSubAgentHoverGroups,
  getSubAgentLanes,
  getTimelineTurnStretch,
  groupCoincidentTimelineMarkers,
  groupOverlappingToolCalls,
  mergeOverlappingSubAgentSegments,
  timelineChartMs,
} from '@/utils/sessionEventTimelineChart.js';
import { buildSessionTurnViews } from '@/utils/sessionTurnViews.js';

describe('session event colors', () => {
  it('uses dark overrides when present and otherwise falls back to the base color', () => {
    assert.equal(getSessionEventColor('model'), '#3b82f6');
    assert.equal(getSessionEventColor('model', true), '#6366f1');
    assert.equal(getSessionEventColor('sub_agent', true), '#3f3f46');
    assert.equal(getSessionEventColor('tool_call', true), '#f59e0b');
  });
});

function created({
  turnId,
  createdAt,
  content = 'hello',
}: {
  turnId: string;
  createdAt: string;
  content?: string;
}): SessionEventItem {
  return {
    turnId,
    event: {
      type: 'turn.created',
      id: `${turnId}-created`,
      turnId,
      previousTurnId: null,
      input: [{ type: 'user.message', content }],
      state: { status: 'running' },
      createdAt,
      threadId: null,
    },
  };
}

function done({
  turnId,
  createdAt,
  status = 'done',
  reason,
}: {
  turnId: string;
  createdAt: string;
  status?: 'done' | 'error' | 'cancelled';
  reason?: string;
}): SessionEventItem {
  return {
    turnId,
    event: {
      type: 'turn.done',
      id: `${turnId}-done`,
      state:
        status === 'error'
          ? { status: 'error', message: 'failed', completedAt: createdAt }
          : status === 'cancelled'
            ? {
                status: 'cancelled',
                reason: reason ?? 'client-cancelled',
                completedAt: createdAt,
              }
            : { status: 'done', completedAt: createdAt, output: null, requiredActions: [] },
      createdAt,
      threadId: null,
    },
  };
}

describe('buildSessionTimelineSegments', () => {
  it('draws one summary bar from compaction start to finish', () => {
    const trigger = { type: 'context_threshold_exceeded', contextTokens: 3460, thresholdTokens: 1000 } as const;
    const started = (id: string, createdAt: string): SessionEventItem => ({
      turnId: 't1',
      event: { type: 'thread.context_compaction_started', id, createdAt, threadId: 'main', trigger },
    });
    const finished = (id: string, createdAt: string): SessionEventItem => ({
      turnId: 't1',
      event: {
        type: 'thread.context_compaction_finished',
        id,
        createdAt,
        threadId: 'main',
        trigger,
        durationMs: 7000,
        usage: { inputTokens: 1, outputTokens: 1 },
      },
    });
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      started('c1', '2026-01-01T00:00:02.000Z'),
      finished('c2', '2026-01-01T00:00:09.000Z'),
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:10.000Z' }),
    ]);
    const summaries = buildSessionTimelineSegments(turns).filter(segment => segment.type === 'summary');
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0]?.startMs, 2000);
    assert.equal(summaries[0]?.endMs, 9000);
  });

  it('compresses idle time between turns and keeps per-turn duration', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      done({ turnId: 't1', createdAt: '2026-01-01T00:01:00.000Z' }),
      created({ turnId: 't2', createdAt: '2026-01-01T00:10:00.000Z', content: 'next' }),
      done({ turnId: 't2', createdAt: '2026-01-01T00:11:00.000Z' }),
    ]);
    const segments = buildSessionTimelineSegments(turns);
    const users = segments.filter(segment => segment.type === 'user');
    assert.equal(users[0]?.startMs, 0);
    assert.equal(users[1]?.startMs, 60_000);
    const systems = segments.filter(segment => segment.title === 'turn.done');
    assert.equal(systems[0]?.endMs, 60_000);
    assert.equal(systems[1]?.endMs, 120_000);
  });

  it('builds nested sub-agent and overlapping tool-call segments', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-1',
          threadId: 'main',
          content: 'calling tools',
          createdAt: '2026-01-01T00:00:01.000Z',
          toolCalls: [
            { id: 'call-a', type: 'function', function: { name: 'search', arguments: '{}' } },
            { id: 'call-b', type: 'function', function: { name: 'lookup', arguments: '{}' } },
            { id: 'call-sub', type: 'function', function: { name: 'create_sub_agent', arguments: '{}' } },
          ],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.created',
          id: 'thread-1',
          threadId: 'child',
          title: 'Researcher',
          createdAt: '2026-01-01T00:00:01.100Z',
          agentInfo: { type: 'dynamic', name: 'researcher', input: 'research' },
          parent: { threadId: 'main', toolCallId: 'call-sub' },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.response',
          id: 'resp-a',
          threadId: 'main',
          toolCallId: 'call-a',
          content: 'a',
          createdAt: '2026-01-01T00:00:03.000Z',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.response',
          id: 'resp-b',
          threadId: 'main',
          toolCallId: 'call-b',
          content: 'b',
          createdAt: '2026-01-01T00:00:02.500Z',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.done',
          id: 'thread-done',
          threadId: 'child',
          title: 'Researcher',
          createdAt: '2026-01-01T00:00:04.000Z',
          state: { status: 'completed' },
        },
      },
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:05.000Z' }),
    ]);

    const segments = buildSessionTimelineSegments(turns);
    assert.equal(
      segments.some(segment => segment.type === 'tool_call' && segment.description === 'search'),
      true,
    );
    assert.equal(
      segments.some(segment => segment.type === 'tool_call' && segment.description === 'lookup'),
      true,
    );
    assert.equal(
      segments.some(segment => segment.id.endsWith('call-sub')),
      false,
    );
    assert.deepEqual(
      segments
        .filter(segment => segment.type === 'system' && segment.title === 'system.waiting_for_sub_agent')
        .map(({ description, startMs, endMs, threadId }) => ({ description, startMs, endMs, threadId })),
      [
        {
          description: 'System waiting for sub-agent to start executing',
          startMs: 1_000,
          endMs: 1_100,
          threadId: 'main',
        },
      ],
    );
    const toolCalls = segments.filter(segment => segment.type === 'tool_call');
    assert.equal(toolCalls.length, 2);
    const groups = groupOverlappingToolCalls(toolCalls).filter(group => group.segments.length > 1);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]?.segments.length, 2);
  });

  it('excludes sub-agent thread tool calls from strip Tool calls', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-main',
          threadId: 'main',
          content: 'root',
          createdAt: '2026-01-01T00:00:01.000Z',
          toolCalls: [
            { id: 'call-main', type: 'function', function: { name: 'search', arguments: '{}' } },
            { id: 'call-sub', type: 'function', function: { name: 'create_sub_agent', arguments: '{}' } },
          ],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.created',
          id: 'thread-1',
          threadId: 'child',
          title: 'Researcher',
          createdAt: '2026-01-01T00:00:01.100Z',
          agentInfo: { type: 'dynamic', name: 'researcher', input: 'research' },
          parent: { threadId: 'main', toolCallId: 'call-sub' },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-child',
          threadId: 'child',
          content: 'child work',
          createdAt: '2026-01-01T00:00:02.000Z',
          toolCalls: [
            { id: 'call-child-a', type: 'function', function: { name: 'child_search', arguments: '{}' } },
            { id: 'call-child-b', type: 'function', function: { name: 'child_fetch', arguments: '{}' } },
          ],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.response',
          id: 'resp-main',
          threadId: 'main',
          toolCallId: 'call-main',
          content: 'ok',
          createdAt: '2026-01-01T00:00:03.000Z',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.response',
          id: 'resp-child-a',
          threadId: 'child',
          toolCallId: 'call-child-a',
          content: 'a',
          createdAt: '2026-01-01T00:00:03.500Z',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.response',
          id: 'resp-child-b',
          threadId: 'child',
          toolCallId: 'call-child-b',
          content: 'b',
          createdAt: '2026-01-01T00:00:04.000Z',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.done',
          id: 'thread-done',
          threadId: 'child',
          title: 'Researcher',
          createdAt: '2026-01-01T00:00:04.500Z',
          state: { status: 'completed' },
        },
      },
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:05.000Z' }),
    ]);

    const segments = buildSessionTimelineSegments(turns);
    assert.equal(segments.filter(segment => segment.type === 'tool_call').length, 3);
    assert.equal(buildSessionMetrics({ turns, segments }).toolCalls, 1);
    assert.equal(buildSessionMetrics({ turns, segments }).subAgents, 1);
  });

  it('counts pending ask-user tool calls waiting on tool.response_required', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-1',
          threadId: 'main',
          content: '',
          createdAt: '2026-01-01T00:00:01.000Z',
          toolCalls: [
            {
              id: 'call-ask',
              type: 'function',
              function: { name: 'ask_user_question', arguments: '{"question":"clarify?"}' },
            },
          ],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.response_required',
          id: 'required-1',
          threadId: 'main',
          createdAt: '2026-01-01T00:00:01.100Z',
          toolCalls: [{ id: 'call-ask', sourceEventId: 'model-1' }],
        },
      },
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:01.200Z' }),
    ]);

    const segments = buildSessionTimelineSegments(turns);
    const toolCalls = segments.filter(segment => segment.type === 'tool_call');
    assert.equal(toolCalls.length, 1);
    assert.equal(toolCalls[0]?.description, 'ask_user_question');
    assert.equal(toolCalls[0]?.startMs, 1_000);
    assert.equal(toolCalls[0]?.endMs, 1_100);
    assert.equal(buildSessionMetrics({ turns, segments }).toolCalls, 1);
  });

  it('labels deferred MCP meta-tool bars with the underlying tool name', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-1',
          threadId: 'main',
          content: 'calling deferred tool',
          createdAt: '2026-01-01T00:00:01.000Z',
          toolCalls: [
            {
              id: 'call-deferred',
              type: 'function',
              function: {
                name: 'call_tool',
                arguments: JSON.stringify({
                  mcp_server: 'github',
                  tool_name: 'search_issues',
                  input: { q: 'bug' },
                }),
              },
            },
          ],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.response',
          id: 'resp-deferred',
          threadId: 'main',
          toolCallId: 'call-deferred',
          content: 'ok',
          createdAt: '2026-01-01T00:00:02.000Z',
        },
      },
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:03.000Z' }),
    ]);

    const segments = buildSessionTimelineSegments(turns);
    assert.equal(
      segments.some(
        segment => segment.type === 'tool_call' && segment.description === 'call_tool: search_issues (github)',
      ),
      true,
    );
  });

  it('waits only for the first sub-agent in a concurrent batch', () => {
    const subAgentEvents: SessionEventItem[] = [
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-sub-agents',
          threadId: 'main',
          content: '',
          createdAt: '2026-01-01T00:00:00.005Z',
          toolCalls: ['a', 'b', 'c'].map(id => ({
            id: `call-${id}`,
            type: 'function',
            function: { name: 'create_sub_agent', arguments: '{}' },
          })),
        },
      },
      ...['a', 'b', 'c'].map((id, index): SessionEventItem => ({
        turnId: 't1',
        event: {
          type: 'thread.created',
          id: `thread-${id}`,
          threadId: `child-${id}`,
          title: `Agent ${id}`,
          createdAt: `2026-01-01T00:00:00.0${10 + index * 5}Z`,
          agentInfo: { type: 'dynamic', name: `agent-${id}`, input: id },
          parent: { threadId: 'main', toolCallId: `call-${id}` },
        },
      })),
      ...['a', 'b', 'c'].map((id, index): SessionEventItem => ({
        turnId: 't1',
        event: {
          type: 'thread.done',
          id: `thread-${id}-done`,
          threadId: `child-${id}`,
          title: `Agent ${id}`,
          createdAt: `2026-01-01T00:00:00.0${40 + index * 10}Z`,
          state: { status: 'completed' },
        },
      })),
    ];
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      ...subAgentEvents,
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:00.070Z' }),
    ]);

    const segments = buildSessionTimelineSegments(turns);
    assert.deepEqual(
      segments
        .filter(segment => segment.title === 'system.waiting_for_sub_agent')
        .map(segment => [segment.startMs, segment.endMs]),
      [[5, 10]],
    );
    assert.deepEqual(
      mergeOverlappingSubAgentSegments(segments.filter(segment => segment.type === 'sub_agent')).map(segment => [
        segment.startMs,
        segment.endMs,
      ]),
      [[10, 60]],
    );
  });
});

describe('sessionEventTimelineChart helpers', () => {
  const bars = (items: Array<[number, number, number]>): SessionEventTimelineSegment[] =>
    items.map(([startMs, endMs, turnIndex], index) => ({
      id: `s${index}`,
      type: 'tool_call',
      title: 'tool.call',
      description: `s${index}`,
      startMs,
      endMs,
      turnIndex,
      threadId: 'main',
    }));
  const marker = (
    id: string,
    type: SessionEventTimelineSegment['type'],
    startMs: number,
  ): SessionEventTimelineSegment => ({
    id,
    type,
    title: id,
    description: id,
    startMs,
    endMs: startMs,
    turnIndex: 0,
    threadId: 'main',
    isMarker: true,
  });

  it('merges overlapping sub-agent bars from the first start through the last end', () => {
    const selected = mergeOverlappingSubAgentSegments(
      bars([
        [10, 40, 0],
        [15, 50, 0],
        [20, 60, 0],
      ]),
    );
    assert.deepEqual(
      selected.map(segment => ({ id: segment.id, startMs: segment.startMs, endMs: segment.endMs })),
      [{ id: 's0', startMs: 10, endMs: 60 }],
    );
  });

  it('scopes each sub-agent tooltip to its merged visible bar', () => {
    const subAgents = bars([
      [0, 10, 0],
      [9, 11, 0],
      [10.5, 20, 0],
    ]).map((segment, index): SessionEventTimelineSegment => ({
      ...segment,
      type: 'sub_agent',
      threadId: `child-${index}`,
    }));
    const visibleBars = mergeOverlappingSubAgentSegments(subAgents);
    const groups = getSubAgentHoverGroups({
      bars: visibleBars,
      subAgentSegments: subAgents,
    });

    assert.deepEqual(
      visibleBars.map(segment => segment.id),
      ['s0'],
    );
    assert.deepEqual(
      groups.map(group => ({
        barId: group.barId,
        startMs: group.startMs,
        endMs: group.endMs,
        segments: group.segments.map(segment => segment.id),
      })),
      [{ barId: 's0', startMs: 0, endMs: 20, segments: ['s0', 's1', 's2'] }],
    );
  });

  it('assigns non-overlapping sub-agent lanes', () => {
    const lanes = getSubAgentLanes({
      subAgentSegments: [
        {
          id: 'a',
          type: 'sub_agent',
          title: 'thread.created',
          description: 'A',
          startMs: 0,
          endMs: 10,
          turnIndex: 0,
          threadId: 'a',
        },
        {
          id: 'b',
          type: 'sub_agent',
          title: 'thread.created',
          description: 'B',
          startMs: 2,
          endMs: 8,
          turnIndex: 0,
          threadId: 'b',
        },
        {
          id: 'c',
          type: 'sub_agent',
          title: 'thread.created',
          description: 'C',
          startMs: 10,
          endMs: 12,
          turnIndex: 0,
          threadId: 'c',
        },
      ],
      threadSegments: [],
      minWidthMs: 1,
    });
    assert.equal(lanes.find(lane => lane.threadId === 'a')?.lane, 0);
    assert.equal(lanes.find(lane => lane.threadId === 'b')?.lane, 1);
    assert.equal(lanes.find(lane => lane.threadId === 'c')?.lane, 0);
  });

  it('groups coincident point events into one marker', () => {
    assert.deepEqual(
      groupCoincidentTimelineMarkers([
        marker('user', 'user', 10),
        marker('system', 'system', 10),
        marker('error', 'error', 20),
        ...bars([[10, 30, 0]]),
      ]).map(group => ({
        startMs: group.startMs,
        ids: group.segments.map(segment => segment.id),
      })),
      [
        { startMs: 10, ids: ['user', 'system'] },
        { startMs: 20, ids: ['error'] },
      ],
    );
  });

  it('groups near-coincident markers within tolerance into one tooltip target', () => {
    assert.deepEqual(
      groupCoincidentTimelineMarkers(
        [marker('auth', 'waiting_on_human', 10), marker('done', 'system', 14), marker('later', 'user', 40)],
        { toleranceMs: 5 },
      ).map(group => ({
        startMs: group.startMs,
        ids: group.segments.map(segment => segment.id),
      })),
      [
        { startMs: 10, ids: ['auth', 'done'] },
        { startMs: 40, ids: ['later'] },
      ],
    );
  });

  it('maps clean active-time ticks around fixed turn separators', () => {
    const gaps = [{ startMs: 42_000, endMs: 43_000 }];
    const ticks = buildTimelineAxisTicks({
      activeTotalMs: 96_000,
      turnStartsMs: [0, 42_000],
      turnGapMs: 1_000,
    });
    assert.deepEqual(
      ticks.map(tick => getActiveTimelineMs(tick.value, gaps)),
      [0, 15_000, 30_000, 45_000, 60_000, 75_000, 90_000, 96_000],
    );
    assert.deepEqual(
      ticks.map(tick => formatTimelineAxisDuration(getActiveTimelineMs(tick.value, gaps))),
      ['0ms', '15s', '30s', '45s', '1m', '1.25m', '1.5m', '1.6m'],
    );
    assert.equal(formatTimelineAxisDuration(813_292), '13.55m');
  });

  it('changes axis units at one second, one minute, and one hour', () => {
    assert.deepEqual([999, 1_000, 60_000, 3_600_000].map(formatTimelineAxisDuration), ['999ms', '1s', '1m', '1h']);
  });

  it('drops a regular tick that would overlap the exact endpoint', () => {
    assert.deepEqual(
      buildTimelineAxisTicks({
        activeTotalMs: 121_000,
        turnStartsMs: [0],
        turnGapMs: 0,
      }).map(tick => tick.value),
      [0, 30_000, 60_000, 90_000, 121_000],
    );
  });

  it('keeps the default tick density until the chart is wider than about 120px per label', () => {
    const narrow = buildTimelineAxisTicks({ activeTotalMs: 960_000, turnStartsMs: [0], turnGapMs: 0 });
    assert.deepEqual(
      buildTimelineAxisTicks({ activeTotalMs: 960_000, turnStartsMs: [0], turnGapMs: 0, chartWidthPx: 400 }),
      narrow,
    );
    const wide = buildTimelineAxisTicks({
      activeTotalMs: 960_000,
      turnStartsMs: [0],
      turnGapMs: 0,
      chartWidthPx: 2_400,
    });
    assert.ok(wide.length > narrow.length);
  });

  it('stretches a short turn to the minimum width and shifts the next turn', () => {
    const msPerPx = 100;
    const stretch = getTimelineTurnStretch({
      durationsMs: [500, 10_000],
      msPerPx,
      minTurnBarPx: 32,
      markerPx: 4,
    });
    assert.deepEqual(stretch.extraPx, [23, 0]);
    assert.equal(stretch.scale[1], 1);
    assert.equal(
      timelineChartMs({
        realMs: 500,
        turnStartMs: 0,
        turnEndMs: 500,
        ordinal: 0,
        stretch,
        msPerPx,
        turnGapPx: 12,
      }),
      2_800,
    );
    assert.equal(
      timelineChartMs({
        realMs: 500,
        turnStartMs: 500,
        turnEndMs: 10_500,
        ordinal: 1,
        stretch,
        msPerPx,
        turnGapPx: 12,
      }),
      4_000,
    );
    assert.equal(
      timelineChartMs({
        realMs: 1_000,
        turnStartMs: 0,
        turnEndMs: 1_000,
        ordinal: 1,
        stretch: { extraPx: [0, 0], scale: [1, 1], leadingExtraPx: [0, 0] },
        msPerPx,
        turnGapPx: 12,
      }),
      2_200,
    );
  });

  it('compresses inter-turn gaps onto a contiguous axis', () => {
    const compressed = compressInterTurnGaps([
      {
        id: 'u1',
        type: 'user',
        title: 'user.message',
        description: '',
        startMs: 0,
        endMs: 0,
        turnIndex: 0,
        threadId: 'main',
        isMarker: true,
      },
      {
        id: 'd1',
        type: 'system',
        title: 'turn.done',
        description: '',
        startMs: 50,
        endMs: 50,
        turnIndex: 0,
        threadId: 'main',
        isMarker: true,
      },
      {
        id: 'u2',
        type: 'user',
        title: 'user.message',
        description: '',
        startMs: 500,
        endMs: 500,
        turnIndex: 1,
        threadId: 'main',
        isMarker: true,
      },
    ]);
    assert.equal(compressed.find(segment => segment.id === 'u2')?.startMs, 50);
  });

  it('collapses pause wall time and preserves wallDurationMs', () => {
    const compressed = compressIntraTurnPauses([
      {
        id: 'pause',
        type: 'waiting_on_human',
        title: 'turn.paused',
        description: 'Paused',
        startMs: 10_000,
        endMs: 10_000 + 2 * 86_400_000,
        turnIndex: 0,
        threadId: 'main',
        isPauseChip: true,
        wallDurationMs: 2 * 86_400_000,
      },
      {
        id: 'approval',
        type: 'approval',
        title: 'tool.approval_required',
        description: 'Approval required',
        startMs: 10_000,
        endMs: 10_000,
        turnIndex: 0,
        threadId: 'main',
        isMarker: true,
      },
      {
        id: 'later',
        type: 'model',
        title: 'model.message',
        description: 'done',
        startMs: 10_000 + 2 * 86_400_000 + 5_000,
        endMs: 10_000 + 2 * 86_400_000 + 8_000,
        turnIndex: 0,
        threadId: 'main',
      },
    ]);
    const pause = compressed.find(segment => segment.id === 'pause');
    assert.equal(pause?.startMs, 10_000);
    assert.equal(pause?.endMs, 10_000);
    assert.equal(pause?.wallDurationMs, 2 * 86_400_000);
    assert.equal(compressed.find(segment => segment.id === 'approval')?.startMs, 10_000);
    assert.equal(compressed.find(segment => segment.id === 'later')?.startMs, 15_000);
    assert.equal(compressed.find(segment => segment.id === 'later')?.endMs, 18_000);
  });
});

describe('pause chips in buildSessionTimelineSegments', () => {
  it('emits a collapsed pause chip with approval and policy markers', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'm1',
          content: 'calling',
          toolCalls: [
            {
              id: 'call-1',
              type: 'function',
              function: {
                name: 'call_tool',
                arguments: JSON.stringify({ mcp_server: 'linear', tool_name: 'save_comment', input: {} }),
              },
            },
          ],
          createdAt: '2026-01-01T00:00:05.000Z',
          threadId: 'main',
          finishReason: 'tool_calls',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.approval_required',
          id: 'ar1',
          createdAt: '2026-01-01T00:00:06.000Z',
          threadId: 'main',
          toolCalls: [{ id: 'call-1', sourceEventId: 'm1' }],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-paused',
          state: { status: 'paused' },
          createdAt: '2026-01-01T00:00:06.000Z',
          threadId: null,
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'user.tool_approval',
          id: 'ua1',
          threadId: 'main',
          toolCallId: 'call-1',
          approval: { status: 'allow' },
          createdAt: '2026-01-01T00:02:06.000Z',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'user.tool_approval_policy',
          id: 'up1',
          policies: [
            {
              serverName: 'linear',
              name: 'save_comment',
              policy: { type: 'allow_session', expireAt: '2026-01-01T00:12:06.000Z' },
            },
          ],
          createdAt: '2026-01-01T00:02:06.000Z',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-running',
          state: { status: 'running' },
          createdAt: '2026-01-01T00:02:06.100Z',
          threadId: null,
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.response',
          id: 'tr1',
          toolCallId: 'call-1',
          content: '{"ok":true}',
          createdAt: '2026-01-01T00:02:07.000Z',
          threadId: 'main',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'm2',
          content: 'Added comment',
          createdAt: '2026-01-01T00:02:08.000Z',
          threadId: 'main',
          finishReason: 'stop',
        },
      },
      done({ turnId: 't1', createdAt: '2026-01-01T00:02:09.000Z' }),
    ]);

    const segments = buildSessionTimelineSegments(turns);
    const pause = segments.find(segment => segment.isPauseChip);
    assert.ok(pause);
    assert.equal(pause?.startMs, pause?.endMs);
    assert.equal(pause?.wallDurationMs, 120_100);
    assert.equal(formatTimelineDuration(pause?.wallDurationMs ?? 0), '2m');

    const approval = segments.find(segment => segment.title === 'tool.approval_required');
    const userApproval = segments.find(segment => segment.title === 'user.tool_approval');
    const policy = segments.find(segment => segment.title === 'user.tool_approval_policy');
    assert.equal(approval?.type, 'approval');
    assert.equal(userApproval?.type, 'approval');
    assert.equal(approval?.startMs, pause?.startMs);
    assert.equal(userApproval?.startMs, pause?.startMs);
    assert.equal(approval?.pauseOffsetMs, 0);
    assert.equal(userApproval?.pauseOffsetMs, 120_000);
    assert.equal(policy?.pauseOffsetMs, 120_000);
    assert.equal(userApproval?.description, 'linear/save_comment · approved');
    assert.equal(policy?.startMs, pause?.startMs);
    assert.equal(policy?.description, 'linear/save_comment · allow_session · 10m');
    assert.equal(approval?.description, 'linear/save_comment');

    const postApprovalTool = segments.find(segment => segment.type === 'tool_call' && segment.id.includes('call-1'));
    assert.ok(postApprovalTool);
    assert.equal(postApprovalTool?.startMs, pause?.startMs);
    assert.ok((postApprovalTool?.endMs ?? 0) > (postApprovalTool?.startMs ?? 0));

    const laterModel = segments.find(segment => segment.id === 'm2');
    assert.ok((laterModel?.startMs ?? 0) < 10_000);

    const metrics = buildSessionMetrics({ turns, segments });
    const waiting = metrics.timeBreakdown.find(entry => entry.label === 'waiting on human');
    assert.equal(waiting?.value, 120_100);
  });

  it('skips a sub-second pause chip when there is no human action', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-paused',
          state: { status: 'paused' },
          createdAt: '2026-01-01T00:00:01.000Z',
          threadId: null,
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-running',
          state: { status: 'running' },
          createdAt: '2026-01-01T00:00:01.400Z',
          threadId: null,
        },
      },
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:02.000Z' }),
    ]);
    const segments = buildSessionTimelineSegments(turns);
    assert.equal(segments.filter(segment => segment.isPauseChip).length, 0);
  });

  it('attributes a pause chip to the sub-agent thread that required approval', () => {
    const subThread = 'sub-thread-1';
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'm-main',
          content: '',
          toolCalls: [
            {
              id: 'call-sub',
              type: 'function',
              function: { name: 'create_sub_agent', arguments: '{"name":"worker"}' },
            },
          ],
          createdAt: '2026-01-01T00:00:01.000Z',
          threadId: 'main',
          finishReason: 'tool_calls',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.created',
          id: 'tc1',
          title: 'worker',
          createdAt: '2026-01-01T00:00:02.000Z',
          threadId: subThread,
          agentInfo: { type: 'dynamic', name: 'worker', input: 'worker' },
          parent: { threadId: 'main', toolCallId: 'call-sub' },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'm-sub',
          content: '',
          toolCalls: [
            {
              id: 'call-1',
              type: 'function',
              function: {
                name: 'call_tool',
                arguments: JSON.stringify({ mcp_server: 'linear', tool_name: 'delete_comment', input: {} }),
              },
            },
          ],
          createdAt: '2026-01-01T00:00:03.000Z',
          threadId: subThread,
          finishReason: 'tool_calls',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.approval_required',
          id: 'ar1',
          createdAt: '2026-01-01T00:00:03.001Z',
          threadId: subThread,
          toolCalls: [{ id: 'call-1', sourceEventId: 'm-sub' }],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-paused',
          state: { status: 'paused' },
          createdAt: '2026-01-01T00:00:03.002Z',
          threadId: null,
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'user.tool_approval',
          id: 'ua1',
          toolCallId: 'call-1',
          approval: { status: 'allow' },
          createdAt: '2026-01-01T00:00:10.000Z',
          threadId: subThread,
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-running',
          state: { status: 'running' },
          createdAt: '2026-01-01T00:00:10.100Z',
          threadId: null,
        },
      },
    ]);
    const segments = buildSessionTimelineSegments(turns);
    const pause = segments.find(segment => segment.isPauseChip);
    assert.equal(pause?.threadId, subThread);
    const approval = segments.find(segment => segment.id === 'ar1');
    assert.equal(approval?.threadId, subThread);
  });

  it('hides pause hatch when sub-agent completes during the pause (no resume work)', () => {
    const subA = 'sub-done-during-pause';
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'm-main',
          content: '',
          toolCalls: [
            {
              id: 'call-a',
              type: 'function',
              function: { name: 'create_sub_agent', arguments: '{"name":"a"}' },
            },
          ],
          createdAt: '2026-01-01T00:00:01.000Z',
          threadId: 'main',
          finishReason: 'tool_calls',
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.created',
          id: 'tc-a',
          title: 'a',
          createdAt: '2026-01-01T00:00:02.000Z',
          threadId: subA,
          agentInfo: { type: 'dynamic', name: 'a', input: 'a' },
          parent: { threadId: 'main', toolCallId: 'call-a' },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.approval_required',
          id: 'ar-a',
          createdAt: '2026-01-01T00:00:03.000Z',
          threadId: subA,
          toolCalls: [{ id: 'call-tool-a', sourceEventId: 'm-a' }],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-paused',
          state: { status: 'paused' },
          createdAt: '2026-01-01T00:00:03.002Z',
          threadId: null,
        },
      },
      // Completes while turn is still paused (cancelled / abandoned wait).
      {
        turnId: 't1',
        event: {
          type: 'thread.done',
          id: 'td-a',
          title: 'a',
          createdAt: '2026-01-01T00:00:05.000Z',
          threadId: subA,
          state: { status: 'completed' },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.done',
          id: 'td-turn',
          state: {
            status: 'cancelled',
            reason: 'cancelled-for-next-turn',
            completedAt: '2026-01-01T00:00:20.000Z',
          },
          createdAt: '2026-01-01T00:00:20.000Z',
          threadId: null,
        },
      },
    ]);
    const pause = buildSessionTimelineSegments(turns).find(segment => segment.isPauseChip && segment.threadId === subA);
    assert.ok(pause != null);
    assert.equal(pause.isCompressionOnly, true);
  });

  it('closes an open pause with injected nowMs', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'tool.approval_required',
          id: 'ar1',
          createdAt: '2026-01-01T00:00:01.000Z',
          threadId: 'main',
          toolCalls: [{ id: 'call-1', sourceEventId: 'm1' }],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-paused',
          state: { status: 'paused' },
          createdAt: '2026-01-01T00:00:01.000Z',
          threadId: null,
        },
      },
    ]);
    assert.equal(sessionHasOpenPause(turns), true);
    const nowMs = Date.parse('2026-01-03T00:00:01.000Z');
    const segments = buildSessionTimelineSegments(turns, { nowMs });
    const pause = segments.find(segment => segment.isPauseChip);
    assert.equal(pause?.description, 'Paused');
    assert.equal(pause?.wallDurationMs, 2 * 86_400_000);
    assert.equal(formatTimelineDuration(pause?.wallDurationMs ?? 0), '2d');
    const later = buildSessionTimelineSegments(turns, { nowMs: nowMs + 60_000 });
    assert.equal(later.find(segment => segment.isPauseChip)?.wallDurationMs, 2 * 86_400_000 + 60_000);
  });

  it('sessionHasOpenPause is false after resume or turn.done', () => {
    const paused = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-paused',
          state: { status: 'paused' },
          createdAt: '2026-01-01T00:00:01.000Z',
          threadId: null,
        },
      },
    ]);
    assert.equal(sessionHasOpenPause(paused), true);
    const resumed = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-paused',
          state: { status: 'paused' },
          createdAt: '2026-01-01T00:00:01.000Z',
          threadId: null,
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.update',
          id: 'tu-running',
          state: { status: 'running' },
          createdAt: '2026-01-01T00:00:02.000Z',
          threadId: null,
        },
      },
    ]);
    assert.equal(sessionHasOpenPause(resumed), false);
  });
});

describe('buildSessionMetrics', () => {
  it('counts a shared sub-agent pause once', () => {
    const turns = buildSessionTurnViews([created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' })]);
    const chip = {
      id: 'pause',
      type: 'waiting_on_human' as const,
      title: 'turn.paused',
      description: 'Paused',
      startMs: 1_000,
      endMs: 1_000,
      turnIndex: 0,
      threadId: 'sub-a',
      isPauseChip: true,
      wallDurationMs: 10_000,
    };
    const segments = [
      chip,
      { ...chip, id: 'pause-b', threadId: 'sub-b' },
      {
        ...chip,
        id: 'span-a',
        threadId: 'sub-a',
        isPauseChip: undefined,
        isPauseSpan: true,
        wallDurationMs: 10_000,
      },
      {
        ...chip,
        id: 'span-b',
        threadId: 'sub-b',
        isPauseChip: undefined,
        isPauseSpan: true,
        wallDurationMs: 10_000,
      },
    ];
    const metrics = buildSessionMetrics({ turns, segments, sessionMetrics: { totalDurationMs: 5_000 } });
    const waiting = metrics.timeBreakdown.find(item => item.label === 'waiting on human');
    assert.equal(waiting?.value, 10_000);
    assert.equal(metrics.wallTimeMs, 15_000);
    assert.equal(metrics.timeBreakdown.find(item => item.label === 'overhead')?.value, 5_000);
  });

  it('derives tiles from terminal turn metrics and timeline segments', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'turn.done',
          id: 't1-done',
          state: {
            status: 'done',
            completedAt: '2026-01-01T00:00:02.000Z',
            output: null,
            requiredActions: [],
            ...{
              metrics: {
                totalTokens: 80,
                totalCostInUsd: 0.5,
                totalInputTokens: 50,
                totalOutputTokens: 30,
                totalCacheReadTokens: 0,
                totalCacheWriteTokens: 0,
                totalReasoningTokens: 0,
              },
            },
          },
          createdAt: '2026-01-01T00:00:02.000Z',
          threadId: null,
        },
      },
    ]);
    const segments = buildSessionTimelineSegments(turns);
    const metrics = buildSessionMetrics({ turns, segments });
    assert.equal(metrics.totalTurns, 1);
    assert.equal(metrics.wallTimeMs, 2_000);
    assert.equal(metrics.totalCostUsd, 0.5);
    assert.equal(metrics.totalTokens, 80);
    assert.equal(metrics.tokenBreakdown.find(item => item.label === 'input')?.value, 50);
    assert.equal(metrics.inputTokens, 50);
    assert.equal(metrics.outputTokens, 30);
    assert.equal(metrics.cacheReadTokens, 0);
    assert.equal(metrics.cacheWriteTokens, 0);
    assert.equal(metrics.inputBreakdown.length, 0);
    assert.equal(metrics.errors, 0);
  });

  it('reports context per turn as a snapshot rather than a running total', () => {
    const modelMessage = ({
      turnId,
      id,
      createdAt,
      inputTokens,
      outputTokens,
    }: {
      turnId: string;
      id: string;
      createdAt: string;
      inputTokens: number;
      outputTokens: number;
    }): SessionEventItem => ({
      turnId,
      event: {
        type: 'model.message',
        id,
        threadId: 'main',
        content: 'ok',
        createdAt,
        usage: {
          inputTokens,
          outputTokens,
          inputTokensBreakdown: {
            harness: 0,
            skills: 0,
            instructions: 0,
            toolDefinitions: 0,
            messages: inputTokens,
          },
        },
      },
    });

    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      modelMessage({
        turnId: 't1',
        id: 'm1a',
        createdAt: '2026-01-01T00:00:01.000Z',
        inputTokens: 8_000,
        outputTokens: 200,
      }),
      // A second call in the same turn re-sends the whole conversation; only the last one counts.
      modelMessage({
        turnId: 't1',
        id: 'm1b',
        createdAt: '2026-01-01T00:00:02.000Z',
        inputTokens: 10_000,
        outputTokens: 500,
      }),
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:03.000Z' }),
      created({ turnId: 't2', createdAt: '2026-01-01T00:00:04.000Z' }),
      modelMessage({
        turnId: 't2',
        id: 'm2',
        createdAt: '2026-01-01T00:00:05.000Z',
        inputTokens: 14_000,
        outputTokens: 500,
      }),
      done({ turnId: 't2', createdAt: '2026-01-01T00:00:06.000Z' }),
      created({ turnId: 't3', createdAt: '2026-01-01T00:00:07.000Z' }),
      // Compaction shrank the conversation, so context must be allowed to fall.
      modelMessage({
        turnId: 't3',
        id: 'm3',
        createdAt: '2026-01-01T00:00:08.000Z',
        inputTokens: 4_000,
        outputTokens: 300,
      }),
      done({ turnId: 't3', createdAt: '2026-01-01T00:00:09.000Z' }),
    ]);

    const metrics = buildSessionMetrics({ turns, segments: buildSessionTimelineSegments(turns) });
    assert.deepEqual(
      metrics.contextByTurn.map(row => [row.label, row.value]),
      [
        ['T1', 10_500],
        ['T2', 14_500],
        ['T3', 4_300],
      ],
    );
    assert.equal(metrics.contextTokens, 4_300);
  });

  it('carries context forward across a turn with no root model call', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'm1',
          threadId: 'main',
          content: 'ok',
          createdAt: '2026-01-01T00:00:01.000Z',
          usage: {
            inputTokens: 9_000,
            outputTokens: 100,
            inputTokensBreakdown: {
              harness: 0,
              skills: 0,
              instructions: 0,
              toolDefinitions: 0,
              messages: 9_000,
            },
          },
        },
      },
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:02.000Z' }),
      created({ turnId: 't2', createdAt: '2026-01-01T00:00:03.000Z' }),
      done({ turnId: 't2', createdAt: '2026-01-01T00:00:04.000Z' }),
    ]);

    const metrics = buildSessionMetrics({ turns, segments: buildSessionTimelineSegments(turns) });
    assert.deepEqual(
      metrics.contextByTurn.map(row => [row.label, row.value]),
      [
        ['T1', 9_100],
        ['T2', 9_100],
      ],
    );
  });

  it('sums model.message inputTokensBreakdown into session inputBreakdown', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-1',
          threadId: 'main',
          content: 'hi',
          createdAt: '2026-01-01T00:00:01.000Z',
          usage: {
            inputTokens: 100,
            outputTokens: 10,
            inputTokensBreakdown: {
              harness: 10,
              skills: 5,
              instructions: 20,
              toolDefinitions: 15,
              messages: 50,
            },
          },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-2',
          threadId: 'sub',
          content: 'sub',
          createdAt: '2026-01-01T00:00:01.500Z',
          usage: {
            inputTokens: 40,
            outputTokens: 5,
            inputTokensBreakdown: {
              harness: 2,
              skills: 0,
              instructions: 0,
              toolDefinitions: 8,
              messages: 30,
            },
          },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'turn.done',
          id: 't1-done',
          state: {
            status: 'done',
            completedAt: '2026-01-01T00:00:02.000Z',
            output: null,
            requiredActions: [],
            metrics: {
              totalTokens: 155,
              totalInputTokens: 140,
              totalOutputTokens: 15,
              totalCacheReadTokens: 0,
              totalCacheWriteTokens: 0,
              totalReasoningTokens: 0,
            },
          },
          createdAt: '2026-01-01T00:00:02.000Z',
          threadId: null,
        },
      },
    ]);
    const segments = buildSessionTimelineSegments(turns);
    const metrics = buildSessionMetrics({ turns, segments });
    assert.deepEqual(Object.fromEntries(metrics.inputBreakdown.map(item => [item.label, item.value])), {
      Harness: 12,
      Skills: 5,
      Instructions: 20,
      'Tool definitions': 23,
      Messages: 80,
    });
  });

  it('omits input breakdown from turns that have no terminal token metrics', () => {
    const breakdown = {
      harness: 4283,
      skills: 0,
      instructions: 0,
      toolDefinitions: 0,
      messages: 1441,
    };
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-cancelled',
          threadId: 'main',
          content: 'partial',
          createdAt: '2026-01-01T00:00:01.000Z',
          usage: { inputTokens: 3489, outputTokens: 53, inputTokensBreakdown: breakdown },
        },
      },
      done({
        turnId: 't1',
        createdAt: '2026-01-01T00:00:02.000Z',
        status: 'cancelled',
        reason: 'cancelled-for-next-turn',
      }),
      created({ turnId: 't2', createdAt: '2026-01-01T00:00:03.000Z', content: 'next' }),
      {
        turnId: 't2',
        event: {
          type: 'model.message',
          id: 'model-done',
          threadId: 'main',
          content: 'done',
          createdAt: '2026-01-01T00:00:04.000Z',
          usage: { inputTokens: 5724, outputTokens: 107, inputTokensBreakdown: breakdown },
        },
      },
      {
        turnId: 't2',
        event: {
          type: 'turn.done',
          id: 't2-done',
          state: {
            status: 'done',
            completedAt: '2026-01-01T00:00:05.000Z',
            output: null,
            requiredActions: [],
            metrics: {
              totalTokens: 5831,
              totalInputTokens: 5724,
              totalOutputTokens: 107,
              totalCacheReadTokens: 0,
              totalCacheWriteTokens: 0,
              totalReasoningTokens: 0,
            },
          },
          createdAt: '2026-01-01T00:00:05.000Z',
          threadId: null,
        },
      },
    ]);
    const metrics = buildSessionMetrics({ turns, segments: buildSessionTimelineSegments(turns) });
    assert.equal(metrics.inputTokens, 5724);
    assert.equal(metrics.inputBreakdown.find(item => item.label === 'Harness')?.value, 4283);
    assert.equal(metrics.inputBreakdown.find(item => item.label === 'Messages')?.value, 1441);
    assert.equal(turns[0]?.inputTokensBreakdown?.harness, 4283);
  });

  it('emits a cancelled marker with reason and does not count it as an error', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      done({
        turnId: 't1',
        createdAt: '2026-01-01T00:00:05.000Z',
        status: 'cancelled',
        reason: 'client-cancelled',
      }),
    ]);
    const segments = buildSessionTimelineSegments(turns);
    const cancelled = segments.find(segment => segment.title === 'turn.cancelled');
    assert.equal(cancelled?.type, 'system');
    assert.equal(cancelled?.description, 'client-cancelled');
    assert.equal(cancelled?.isMarker, true);
    const metrics = buildSessionMetrics({ turns, segments });
    assert.equal(metrics.errors, 0);
  });

  it('emits a thread.error marker for failed sub-agents and counts it in errors', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-1',
          threadId: 'main',
          content: 'spawn',
          createdAt: '2026-01-01T00:00:01.000Z',
          toolCalls: [
            {
              id: 'call-sub',
              type: 'function',
              function: { name: 'create_sub_agent', arguments: '{}' },
            },
          ],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.created',
          id: 'thread-1',
          threadId: 'child',
          title: 'Researcher',
          createdAt: '2026-01-01T00:00:01.100Z',
          agentInfo: { type: 'dynamic', name: 'researcher', input: 'research' },
          parent: { threadId: 'main', toolCallId: 'call-sub' },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.done',
          id: 'thread-done',
          threadId: 'child',
          title: 'Researcher',
          createdAt: '2026-01-01T00:00:04.000Z',
          state: { status: 'error', error: 'sub-agent blew up' },
        },
      },
      done({ turnId: 't1', createdAt: '2026-01-01T00:00:05.000Z' }),
    ]);

    const segments = buildSessionTimelineSegments(turns);
    const threadError = segments.find(segment => segment.title === 'thread.error');
    assert.equal(threadError?.type, 'error');
    assert.equal(threadError?.description, 'sub-agent blew up');
    assert.equal(threadError?.threadId, 'child');
    const metrics = buildSessionMetrics({ turns, segments });
    assert.equal(metrics.errors, 1);
  });

  it('closes unfinished sub-agent bars at turn.done when thread.done is missing', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-1',
          threadId: 'main',
          content: 'spawn',
          createdAt: '2026-01-01T00:00:01.000Z',
          toolCalls: [
            {
              id: 'call-sub',
              type: 'function',
              function: { name: 'create_sub_agent', arguments: '{}' },
            },
          ],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.created',
          id: 'thread-1',
          threadId: 'child',
          title: 'Researcher',
          createdAt: '2026-01-01T00:00:01.100Z',
          agentInfo: { type: 'dynamic', name: 'researcher', input: 'research' },
          parent: { threadId: 'main', toolCallId: 'call-sub' },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'child-model',
          threadId: 'child',
          content: 'working',
          createdAt: '2026-01-01T00:00:02.000Z',
          toolCalls: [
            {
              id: 'call-exec',
              type: 'function',
              function: { name: 'exec', arguments: '{}' },
            },
          ],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'tool.response',
          id: 'tool-1',
          threadId: 'child',
          toolCallId: 'call-exec',
          content: 'ok',
          createdAt: '2026-01-01T00:00:04.000Z',
        },
      },
      done({
        turnId: 't1',
        createdAt: '2026-01-01T00:00:05.000Z',
        status: 'cancelled',
        reason: 'client-cancelled',
      }),
    ]);

    const segments = buildSessionTimelineSegments(turns);
    const subAgent = segments.find(segment => segment.type === 'sub_agent');
    assert.ok(subAgent);
    assert.equal(subAgent.isMarker, false);
    assert.equal(subAgent.startMs, 1_100);
    assert.equal(subAgent.endMs, 5_000);
    assert.ok(segments.some(segment => segment.threadId === 'child' && segment.type === 'tool_call'));
  });

  it('suppresses abort-shaped thread.error on cancelled turns and does not count it', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'model.message',
          id: 'model-1',
          threadId: 'main',
          content: 'spawn',
          createdAt: '2026-01-01T00:00:01.000Z',
          toolCalls: [
            {
              id: 'call-sub',
              type: 'function',
              function: { name: 'create_sub_agent', arguments: '{}' },
            },
          ],
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.created',
          id: 'thread-1',
          threadId: 'child',
          title: 'Researcher',
          createdAt: '2026-01-01T00:00:01.100Z',
          agentInfo: { type: 'dynamic', name: 'researcher', input: 'research' },
          parent: { threadId: 'main', toolCallId: 'call-sub' },
        },
      },
      {
        turnId: 't1',
        event: {
          type: 'thread.done',
          id: 'thread-done',
          threadId: 'child',
          title: 'Researcher',
          createdAt: '2026-01-01T00:00:04.000Z',
          state: { status: 'error', error: 'LLM stream aborted' },
        },
      },
      done({
        turnId: 't1',
        createdAt: '2026-01-01T00:00:05.000Z',
        status: 'cancelled',
        reason: 'client-cancelled',
      }),
    ]);

    const segments = buildSessionTimelineSegments(turns);
    assert.equal(
      segments.find(segment => segment.title === 'thread.error'),
      undefined,
    );
    const cancelled = segments.find(segment => segment.title === 'turn.cancelled');
    assert.equal(cancelled?.description, 'client-cancelled');
    const metrics = buildSessionMetrics({ turns, segments });
    assert.equal(metrics.errors, 0);
  });

  it('keeps aggregate cost undefined when no turn reports cost', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'turn.done',
          id: 't1-done',
          state: {
            status: 'done',
            completedAt: '2026-01-01T00:00:02.000Z',
            output: null,
            requiredActions: [],
            metrics: {
              totalTokens: 80,
              totalInputTokens: 50,
              totalOutputTokens: 30,
              totalCacheReadTokens: 0,
              totalCacheWriteTokens: 0,
              totalReasoningTokens: 0,
            },
          },
          createdAt: '2026-01-01T00:00:02.000Z',
          threadId: null,
        },
      },
    ]);

    const metrics = buildSessionMetrics({ turns, segments: buildSessionTimelineSegments(turns) });
    assert.equal(metrics.totalCostUsd, undefined);
  });

  it('uses sessionMetrics for duration and cost; turn count always from events', () => {
    const turns = buildSessionTurnViews([
      created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' }),
      {
        turnId: 't1',
        event: {
          type: 'turn.done',
          id: 't1-done',
          state: {
            status: 'done',
            completedAt: '2026-01-01T00:00:02.000Z',
            output: null,
            requiredActions: [],
            metrics: {
              totalTokens: 80,
              totalCostInUsd: 0.5,
              totalInputTokens: 50,
              totalOutputTokens: 30,
              totalCacheReadTokens: 0,
              totalCacheWriteTokens: 0,
              totalReasoningTokens: 0,
            },
          },
          createdAt: '2026-01-01T00:00:02.000Z',
          threadId: null,
        },
      },
    ]);
    const metrics = buildSessionMetrics({
      turns,
      segments: buildSessionTimelineSegments(turns),
      sessionMetrics: { totalDurationMs: 81_715, totalCostInUsd: 0.3106 },
    });
    assert.equal(metrics.totalTurns, 1);
    assert.equal(metrics.wallTimeMs, 81_715);
    assert.equal(metrics.totalCostUsd, 0.3106);
    assert.equal(metrics.totalTokens, 80);
  });

  it('counts turns and tool calls from non-renderable resume turns', () => {
    const turns = buildSessionTurnViews([
      created({
        turnId: 'auth',
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
      {
        turnId: 'auth',
        event: {
          type: 'model.message',
          id: 'auth-model',
          threadId: 'main',
          createdAt: '2026-01-01T00:00:01.000Z',
          content: '',
          toolCalls: [{ id: 'call-auth', type: 'function', function: { name: 'list_tools', arguments: '{}' } }],
        },
      },
      {
        turnId: 'auth',
        event: {
          type: 'tool.response',
          id: 'auth-resp',
          threadId: 'main',
          createdAt: '2026-01-01T00:00:01.500Z',
          toolCallId: 'call-auth',
          content: 'ok',
        },
      },
      {
        turnId: 'auth',
        event: {
          type: 'turn.done',
          id: 'auth-done',
          state: {
            status: 'done',
            completedAt: '2026-01-01T00:00:02.000Z',
            output: null,
            requiredActions: [],
            metrics: {
              totalTokens: 100,
              totalCostInUsd: 0.01,
              totalInputTokens: 80,
              totalOutputTokens: 20,
              totalCacheReadTokens: 0,
              totalCacheWriteTokens: 0,
              totalReasoningTokens: 0,
            },
          },
          createdAt: '2026-01-01T00:00:02.000Z',
          threadId: null,
        },
      },
      {
        turnId: 'resume',
        event: {
          type: 'turn.created',
          id: 'resume-created',
          turnId: 'resume',
          previousTurnId: 'auth',
          state: { status: 'running' },
          createdAt: '2026-01-01T00:00:03.000Z',
          threadId: null,
        },
      },
      {
        turnId: 'resume',
        event: {
          type: 'model.message',
          id: 'resume-model',
          threadId: 'main',
          createdAt: '2026-01-01T00:00:04.000Z',
          content: '',
          toolCalls: [
            { id: 'call-a', type: 'function', function: { name: 'exec', arguments: '{}' } },
            { id: 'call-b', type: 'function', function: { name: 'call_tool', arguments: '{}' } },
          ],
        },
      },
      {
        turnId: 'resume',
        event: {
          type: 'tool.response',
          id: 'resume-resp-a',
          threadId: 'main',
          createdAt: '2026-01-01T00:00:05.000Z',
          toolCallId: 'call-a',
          content: 'a',
        },
      },
      {
        turnId: 'resume',
        event: {
          type: 'tool.response',
          id: 'resume-resp-b',
          threadId: 'main',
          createdAt: '2026-01-01T00:00:05.500Z',
          toolCallId: 'call-b',
          content: 'b',
        },
      },
      {
        turnId: 'resume',
        event: {
          type: 'turn.done',
          id: 'resume-done',
          state: {
            status: 'done',
            completedAt: '2026-01-01T00:00:06.000Z',
            output: null,
            requiredActions: [],
            metrics: {
              totalTokens: 900,
              totalCostInUsd: 0.09,
              totalInputTokens: 700,
              totalOutputTokens: 200,
              totalCacheReadTokens: 0,
              totalCacheWriteTokens: 0,
              totalReasoningTokens: 0,
            },
          },
          createdAt: '2026-01-01T00:00:06.000Z',
          threadId: null,
        },
      },
    ]);

    assert.equal(turns.length, 2);
    assert.equal(turns[0]?.renderable, true);
    assert.equal(turns[1]?.renderable, false);

    const segments = buildSessionTimelineSegments(turns);
    assert.equal(
      segments.filter(segment => segment.type === 'user').length,
      1,
      'non-renderable resume turns must not emit phantom user markers',
    );
    assert.equal(segments.filter(segment => segment.type === 'user')[0]?.turnIndex, 0);
    assert.ok(
      segments.every(segment => segment.turnIndex === 0),
      'resume-turn activity stays on the same timeline band as the user turn',
    );
    assert.deepEqual(
      segments.filter(segment => segment.title === 'turn.done').map(segment => segment.id),
      ['resume-turn.done'],
      'auth turn.done is omitted so it does not cover the resume model/tool bars',
    );
    // Auth's last bar ends at +1.5s; resume wall-clock starts later — compression removes the idle.
    const resumeModel = segments.find(segment => segment.id === 'resume-model');
    assert.equal(resumeModel?.startMs, 1_500);
    const metrics = buildSessionMetrics({ turns, segments });
    assert.equal(metrics.totalTurns, 2);
    assert.equal(metrics.sessionTotalTurns, undefined);
    assert.equal(metrics.toolCalls, 3);
    assert.equal(metrics.totalTokens, 1000);
    assert.deepEqual(
      metrics.costPerTurn.map(row => row.label),
      ['T1'],
    );
    assert.ok(Math.abs((metrics.costPerTurn[0]?.value ?? 0) - 0.1) < 1e-9);

    const withSessionTotal = buildSessionMetrics({
      turns,
      segments,
      sessionMetrics: { totalTurns: 4, totalDurationMs: 6_000 },
    });
    assert.equal(withSessionTotal.totalTurns, 2);
    assert.equal(withSessionTotal.sessionTotalTurns, 4);

    const matchedSessionTotal = buildSessionMetrics({
      turns,
      segments,
      sessionMetrics: { totalTurns: 2, totalDurationMs: 6_000 },
    });
    assert.equal(matchedSessionTotal.sessionTotalTurns, undefined);
  });

  it('aggregates sandbox exec frequency by tool, not by intent', () => {
    const turns = buildSessionTurnViews([created({ turnId: 't1', createdAt: '2026-01-01T00:00:00.000Z' })]);
    const segments = [
      {
        id: 'exec-1',
        type: 'tool_call' as const,
        title: 'tool.call',
        description: 'Sandbox: exec - List workspace files',
        startMs: 0,
        endMs: 100,
        turnIndex: 0,
        threadId: 'main',
      },
      {
        id: 'exec-2',
        type: 'tool_call' as const,
        title: 'tool.call',
        description: 'Sandbox: exec - Run tests',
        startMs: 100,
        endMs: 200,
        turnIndex: 0,
        threadId: 'main',
      },
      {
        id: 'search-1',
        type: 'tool_call' as const,
        title: 'tool.call',
        description: 'search',
        startMs: 200,
        endMs: 300,
        turnIndex: 0,
        threadId: 'main',
      },
      {
        id: 'web-search-1',
        type: 'tool_call' as const,
        title: 'tool.call',
        description: 'web_search - Find Depot docs',
        startMs: 300,
        endMs: 400,
        turnIndex: 0,
        threadId: 'main',
      },
      {
        id: 'web-search-2',
        type: 'tool_call' as const,
        title: 'tool.call',
        description: 'web_search - Check pnpm 11 store path',
        startMs: 400,
        endMs: 500,
        turnIndex: 0,
        threadId: 'main',
      },
      {
        id: 'memory-search-1',
        type: 'tool_call' as const,
        title: 'tool.call',
        description: 'memory_search - dietary preferences',
        startMs: 500,
        endMs: 600,
        turnIndex: 0,
        threadId: 'main',
      },
      {
        id: 'memory-search-2',
        type: 'tool_call' as const,
        title: 'tool.call',
        description: 'memory_search - deploy preferences',
        startMs: 600,
        endMs: 700,
        turnIndex: 0,
        threadId: 'main',
      },
      {
        id: 'push-artifact-1',
        type: 'tool_call' as const,
        title: 'tool.call',
        description: 'push_artifact - Q3 Report.pdf',
        startMs: 700,
        endMs: 800,
        turnIndex: 0,
        threadId: 'main',
      },
      {
        id: 'push-artifact-2',
        type: 'tool_call' as const,
        title: 'tool.call',
        description: 'push_artifact - Q4 Report.pdf',
        startMs: 800,
        endMs: 900,
        turnIndex: 0,
        threadId: 'main',
      },
    ];
    const metrics = buildSessionMetrics({ turns, segments });
    assert.equal(metrics.toolCalls, 9);
    assert.deepEqual(
      metrics.toolCallFrequency.map(row => ({ label: row.label, value: row.value })),
      [
        { label: 'Sandbox: exec', value: 2 },
        { label: 'web_search', value: 2 },
        { label: 'memory_search', value: 2 },
        { label: 'push_artifact', value: 2 },
        { label: 'search', value: 1 },
      ],
    );
  });
});
