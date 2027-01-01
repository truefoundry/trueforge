import { describe, expect, it } from 'vitest';
import {
  createSubscribeReplayProgress,
  cursorFromTurnEvents,
  resumeCursorCoveringOpenModelMessages,
  subscribeCursorForEvent,
} from '../src/turnStreamUpdate.js';

describe('subscribeCursorForEvent', () => {
  it('starts a model-message resume at an older open shell', () => {
    expect(subscribeCursorForEvent({ type: 'model.message.delta', id: 'm-b' }, 'm-a')).toEqual({
      fromEventId: 'm-a',
    });
    expect(subscribeCursorForEvent({ type: 'model.message.delta', id: 'm-a' }, 'm-b')).toEqual({
      fromEventId: 'm-a',
    });
  });
});

describe('resumeCursorCoveringOpenModelMessages', () => {
  it('pulls a from cursor back to an older open shell and leaves other cursors alone', () => {
    expect(resumeCursorCoveringOpenModelMessages({ fromEventId: 'm-b' }, 'm-a')).toEqual({ fromEventId: 'm-a' });
    expect(resumeCursorCoveringOpenModelMessages({ fromEventId: 'm-a' }, 'm-b')).toEqual({ fromEventId: 'm-a' });
    expect(resumeCursorCoveringOpenModelMessages({ afterEventId: 'pause' }, 'm-a')).toEqual({
      afterEventId: 'pause',
    });
    expect(resumeCursorCoveringOpenModelMessages(undefined, 'm-a')).toBeUndefined();
  });
});

describe('cursorFromTurnEvents', () => {
  it('keeps a pending mcp auth event when a later pause is the newest row', () => {
    expect(
      cursorFromTurnEvents([
        { type: 'turn.update', id: 'pause', state: { status: 'paused' } },
        { type: 'mcp.auth_required', id: 'auth' },
      ]),
    ).toEqual({ fromEventId: 'auth' });
  });

  it('uses the newest event once the auth prompt has been answered', () => {
    expect(
      cursorFromTurnEvents([
        { type: 'turn.done', id: 'done', state: { status: 'done' } },
        { type: 'turn.update', id: 'running', state: { status: 'running' } },
        { type: 'mcp.auth_required', id: 'auth' },
      ]),
    ).toEqual({ afterEventId: 'done' });
  });

  it('keeps mcp auth when a sibling turn.update running is newest', () => {
    expect(
      cursorFromTurnEvents([
        { type: 'turn.update', id: 'running', state: { status: 'running' } },
        { type: 'mcp.auth_required', id: 'auth' },
      ]),
    ).toEqual({ fromEventId: 'auth' });
  });

  it('ends mcp auth on user.mcp_auth_continue even if running follows', () => {
    expect(
      cursorFromTurnEvents([
        { type: 'turn.update', id: 'running', state: { status: 'running' } },
        { type: 'user.mcp_auth_continue', id: 'continue' },
        { type: 'mcp.auth_required', id: 'auth' },
      ]),
    ).toEqual({ afterEventId: 'running' });
  });

  it('returns the earliest unresolved mcp.auth_required when multiple sub-agents pause for auth', () => {
    expect(
      cursorFromTurnEvents([
        { type: 'turn.update', id: 'pause', state: { status: 'paused' } },
        { type: 'mcp.auth_required', id: 'auth-2' },
        { type: 'mcp.auth_required', id: 'auth-1' },
      ]),
    ).toEqual({ fromEventId: 'auth-1' });
  });

  it('stops before a previous user.mcp_auth_continue when a newer pause needs auth', () => {
    expect(
      cursorFromTurnEvents([
        { type: 'turn.update', id: 'pause-2', state: { status: 'paused' } },
        { type: 'mcp.auth_required', id: 'auth-3' },
        { type: 'mcp.auth_required', id: 'auth-2' },
        { type: 'user.mcp_auth_continue', id: 'continue-1' },
        { type: 'mcp.auth_required', id: 'auth-1' },
      ]),
    ).toEqual({ fromEventId: 'auth-2' });
  });
});

describe('createSubscribeReplayProgress', () => {
  it('does not treat a replay of interleaved cursors as progress', () => {
    const progress = createSubscribeReplayProgress();
    const cursors = [{ fromEventId: 'm-a' }, { fromEventId: 'm-b' }, { fromEventId: 'm-a' }] as const;

    progress.beginAttempt();
    expect(cursors.map(cursor => progress.observe(cursor))).toEqual([true, true, true]);

    progress.beginAttempt();
    expect(cursors.map(cursor => progress.observe(cursor))).toEqual([false, false, false]);
    expect(progress.observe({ fromEventId: 'm-b' })).toBe(true);
  });
});
