import { describe, expect, it } from 'vitest';

import { readToolCallServerTimings, totalCallDurationMs } from '@/utils/toolCallServerTiming.js';

describe('toolCallServerTiming', () => {
  it('reads saved server times from message metadata', () => {
    expect(
      readToolCallServerTimings({
        toolCallServerTiming: {
          'call-1': {
            startedAt: '2026-01-01T00:00:00.000Z',
            completedAt: '2026-01-01T00:00:41.000Z',
            execDurationMs: 3200,
          },
        },
      }),
    ).toEqual({
      'call-1': {
        startedAt: '2026-01-01T00:00:00.000Z',
        completedAt: '2026-01-01T00:00:41.000Z',
        execDurationMs: 3200,
      },
    });
  });

  it('computes total call time from the saved timestamps', () => {
    expect(
      totalCallDurationMs({
        startedAt: '2026-01-01T00:00:00.000Z',
        completedAt: '2026-01-01T00:00:41.000Z',
      }),
    ).toBe(41000);
  });
});
