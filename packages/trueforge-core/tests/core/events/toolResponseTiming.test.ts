import { EventType, ToolResponseEventSchema } from '../../../src/core/events/schema';

describe('ToolResponseEventSchema timing fields', () => {
  it('accepts a saved started_at and exec_duration_ms', () => {
    const parsed = ToolResponseEventSchema.parse({
      type: EventType.TOOL_RESPONSE,
      id: 'evt-1',
      thread_id: 'main',
      tool_call_id: 'call-1',
      content: '{"success":true}',
      created_at: '2026-01-01T00:00:41.000Z',
      started_at: '2026-01-01T00:00:00.000Z',
      exec_duration_ms: 3200,
    });

    expect(parsed.started_at).toBe('2026-01-01T00:00:00.000Z');
    expect(parsed.exec_duration_ms).toBe(3200);
    expect(parsed.content).toBe('{"success":true}');
  });

  it('still parses older tool.response events that omit the new fields', () => {
    const parsed = ToolResponseEventSchema.parse({
      type: EventType.TOOL_RESPONSE,
      id: 'evt-legacy',
      thread_id: 'main',
      tool_call_id: 'call-legacy',
      content: 'ok',
      created_at: '2026-01-01T00:00:01.000Z',
    });

    expect(parsed.started_at).toBeUndefined();
    expect(parsed.exec_duration_ms).toBeUndefined();
  });
});
