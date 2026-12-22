import { CreateTurnRequestSchema, TurnSchema } from '../../../src/agent-session/schemas/turn';

describe('CreateTurnRequestSchema', () => {
  it('requires a non-empty user message', () => {
    expect(CreateTurnRequestSchema.safeParse({}).success).toBe(false);
    expect(CreateTurnRequestSchema.safeParse({ input: [] }).success).toBe(false);
    expect(CreateTurnRequestSchema.safeParse({ input: [{ type: 'user.message', content: '' }] }).success).toBe(false);
    expect(CreateTurnRequestSchema.safeParse({ input: [{ type: 'user.message', content: 'hello' }] }).success).toBe(
      true,
    );
  });

  it('accepts artifact parts by id and drops a client-sent name', () => {
    const parsed = CreateTurnRequestSchema.parse({
      input: [{ type: 'user.message', content: [{ type: 'artifact', artifact_id: 'art-1', name: 'client name' }] }],
    });
    expect(parsed.input).toEqual([{ type: 'user.message', content: [{ type: 'artifact', artifact_id: 'art-1' }] }]);
  });

  it('allows at most 10 artifact parts across all messages', () => {
    const message = (count: number) => ({
      type: 'user.message',
      content: Array.from({ length: count }, (_, i) => ({ type: 'artifact', artifact_id: `art-${String(i)}` })),
    });
    expect(CreateTurnRequestSchema.safeParse({ input: [message(10)] }).success).toBe(true);
    expect(CreateTurnRequestSchema.safeParse({ input: [message(6), message(5)] }).success).toBe(false);
  });
});

describe('TurnSchema', () => {
  it('accepts historical empty-string user message content on persisted input', () => {
    expect(
      TurnSchema.safeParse({
        id: 'turn_1',
        session_id: 'session_1',
        previous_turn_id: null,
        input: [{ type: 'user.message', content: '' }],
        state: { status: 'running' },
        created_at: '2026-01-01T00:00:00.000Z',
      }).success,
    ).toBe(true);
  });

  it('reads stored attachment metadata and accepts only its id on create', () => {
    const attachment = {
      type: 'attachment',
      attachment_id: 'att_1',
      name: 'chart.png',
      mime_type: 'image/png',
      size_bytes: 42,
    };
    expect(
      TurnSchema.safeParse({
        id: 'turn_1',
        session_id: 'session_1',
        previous_turn_id: null,
        input: [{ type: 'user.message', content: [attachment] }],
        state: { status: 'running' },
        created_at: '2026-01-01T00:00:00.000Z',
      }).success,
    ).toBe(true);
    expect(
      CreateTurnRequestSchema.parse({
        input: [{ type: 'user.message', content: [attachment] }],
      }).input,
    ).toEqual([{ type: 'user.message', content: [{ type: 'attachment', attachment_id: 'att_1' }] }]);
  });

  it('rejects an empty attachment id', () => {
    expect(
      CreateTurnRequestSchema.safeParse({
        input: [{ type: 'user.message', content: [{ type: 'attachment', attachment_id: '' }] }],
      }).success,
    ).toBe(false);
  });
});
