import { describe, expect, it } from 'vitest';

import {
  agentStepsDurationMs,
  agentStepsGroupIsLive,
  readAgentStepReasoningTimes,
} from '@/utils/agentStepsDuration.js';

describe('agentStepsDurationMs', () => {
  it('uses wall time across parallel tools instead of adding their durations', () => {
    const durationMs = agentStepsDurationMs({
      parts: [
        { type: 'tool-call', timing: { startedAt: 1_000, completedAt: 2_500 } },
        { type: 'tool-call', timing: { startedAt: 1_000, completedAt: 4_000 } },
      ],
      indices: [0, 1],
      reasoningStartedAtMs: [],
      running: false,
      nowMs: 9_000,
    });

    expect(durationMs).toBe(3_000);
  });

  it('includes reasoning that started before the first tool', () => {
    const durationMs = agentStepsDurationMs({
      parts: [{ type: 'reasoning' }, { type: 'tool-call', timing: { startedAt: 2_000, completedAt: 5_000 } }],
      indices: [0, 1],
      reasoningStartedAtMs: [1_000],
      running: false,
      nowMs: 9_000,
    });

    expect(durationMs).toBe(4_000);
  });

  it('counts only the steps that belong to this group', () => {
    const durationMs = agentStepsDurationMs({
      parts: [
        { type: 'tool-call', timing: { startedAt: 0, completedAt: 8_000 } },
        { type: 'tool-call', timing: { startedAt: 10_000, completedAt: 11_500 } },
      ],
      indices: [1],
      reasoningStartedAtMs: [],
      running: false,
      nowMs: 20_000,
    });

    expect(durationMs).toBe(1_500);
  });

  it('ticks from the first start while the message is still running', () => {
    const durationMs = agentStepsDurationMs({
      parts: [{ type: 'tool-call', timing: { startedAt: 1_000 } }],
      indices: [0],
      reasoningStartedAtMs: [],
      running: true,
      nowMs: 3_200,
    });

    expect(durationMs).toBe(2_200);
  });

  it('keeps an earlier finished group at its own finish time while the message is still running', () => {
    const parts = [
      { type: 'tool-call', timing: { startedAt: 1_000, completedAt: 2_500 } },
      { type: 'tool-call', timing: { startedAt: 4_000 } },
    ];
    expect(agentStepsGroupIsLive({ parts, indices: [0], running: true })).toBe(false);
    expect(
      agentStepsDurationMs({
        parts,
        indices: [0],
        reasoningStartedAtMs: [],
        running: false,
        nowMs: 9_000,
      }),
    ).toBe(1_500);
  });

  it('ends an interrupted open call at the message finish time', () => {
    expect(
      agentStepsDurationMs({
        parts: [
          { type: 'tool-call', timing: { startedAt: 1_000, completedAt: 2_000 } },
          { type: 'tool-call', timing: { startedAt: 2_500 } },
        ],
        indices: [0, 1],
        reasoningStartedAtMs: [],
        running: false,
        nowMs: 9_000,
        fallbackEndedAtMs: 6_000,
      }),
    ).toBe(5_000);
  });

  it('ends a waiting open call at the last completed sibling when no finish time is given', () => {
    expect(
      agentStepsDurationMs({
        parts: [
          { type: 'tool-call', timing: { startedAt: 1_000, completedAt: 2_000 } },
          { type: 'tool-call', timing: { startedAt: 2_500 } },
        ],
        indices: [0, 1],
        reasoningStartedAtMs: [],
        running: false,
        nowMs: 9_000,
      }),
    ).toBe(1_000);
  });

  it('hides the duration when timestamps are missing', () => {
    expect(
      agentStepsDurationMs({
        parts: [{ type: 'tool-call' }],
        indices: [0],
        reasoningStartedAtMs: [],
        running: false,
        nowMs: 1_000,
      }),
    ).toBeUndefined();
  });
});

describe('readAgentStepReasoningTimes', () => {
  it('keeps finite timestamps and ignores anything else', () => {
    expect(readAgentStepReasoningTimes({ agentStepReasoningTimes: [10, 'nope', 20] })).toEqual([10, 20]);
    expect(readAgentStepReasoningTimes(undefined)).toEqual([]);
  });
});
