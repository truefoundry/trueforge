// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';

import { agentLibrarySparklineData, sparklinePointerClient } from '@/atoms/lib/agentLibrarySparklineChart.js';

/** jsdom has TouchEvent but not the Touch constructor, so the helper fakes a TouchList. */
function touchMoveEvent({ clientX, clientY }: { clientX: number; clientY: number }): Event {
  if (typeof Touch === 'function' && typeof TouchEvent === 'function') {
    const touch = new Touch({
      identifier: 1,
      target: document.body,
      clientX,
      clientY,
    });
    return new TouchEvent('touchmove', { touches: [touch], changedTouches: [touch] });
  }
  const event = new Event('touchmove');
  const point = { clientX, clientY };
  Object.defineProperty(event, 'touches', { value: [point] });
  Object.defineProperty(event, 'changedTouches', { value: [point] });
  if (typeof TouchEvent === 'function') {
    Object.setPrototypeOf(event, TouchEvent.prototype);
  }
  return event;
}

describe('sparklinePointerClient', () => {
  it('reads client coordinates from a mouse event', () => {
    const event = new MouseEvent('mousemove', { clientX: 12, clientY: 8 });
    expect(sparklinePointerClient(event)).toEqual({ clientX: 12, clientY: 8 });
  });

  it('reads client coordinates from a touch event', () => {
    expect(sparklinePointerClient(touchMoveEvent({ clientX: 20, clientY: 6 }))).toEqual({
      clientX: 20,
      clientY: 6,
    });
  });
});

describe('agentLibrarySparklineData', () => {
  it('uses monotone interpolation so the curve stays within daily counts', () => {
    const data = agentLibrarySparklineData({
      points: [
        { timestamp: '2026-10-01T00:00:00.000Z', value: 0 },
        { timestamp: '2026-10-02T00:00:00.000Z', value: 6 },
      ],
    });
    expect(data.datasets[0]?.cubicInterpolationMode).toBe('monotone');
  });
});
