import { describe, expect, it } from 'vitest';

import {
  shouldVirtualizeMessages,
  shouldVirtualizeTurns,
  VIRTUALIZE_MESSAGE_THRESHOLD,
} from '@/utils/virtualizeThreshold.js';

function turnWith(messageCount: number) {
  return { messages: Array.from({ length: messageCount }, () => ({})) };
}

describe('shouldVirtualizeMessages', () => {
  it('windows only at or above the threshold', () => {
    expect(shouldVirtualizeMessages(VIRTUALIZE_MESSAGE_THRESHOLD - 1)).toBe(false);
    expect(shouldVirtualizeMessages(VIRTUALIZE_MESSAGE_THRESHOLD)).toBe(true);
  });
});

describe('shouldVirtualizeTurns', () => {
  it('never windows a single turn, however long', () => {
    expect(shouldVirtualizeTurns([turnWith(VIRTUALIZE_MESSAGE_THRESHOLD * 2)])).toBe(false);
  });

  it('sums messages across turns against the threshold', () => {
    const half = VIRTUALIZE_MESSAGE_THRESHOLD / 2;
    expect(shouldVirtualizeTurns([turnWith(half), turnWith(half - 1)])).toBe(false);
    expect(shouldVirtualizeTurns([turnWith(half), turnWith(half)])).toBe(true);
  });
});
