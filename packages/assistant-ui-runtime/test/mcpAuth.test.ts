import { describe, expect, it } from 'vitest';
import {
  buildMcpAuthTextParts,
  deduplicateMcpAuthServers,
  findMcpAuthRequired,
  mcpAuthMessageCustom,
  mergePendingMcpAuth,
  withOptimisticMcpAuthContinue,
} from '../src/mcpAuth.js';
import { createEmptySessionSnapshot, replaceSessionSnapshot, STREAM_SEGMENT_STATUS } from '../src/sessionSnapshot.js';

const createdAt = new Date().toISOString();
const mcpServers = [{ id: 'pylon', name: 'pylon', authUrl: 'https://example.com/pylon' }];

describe('withOptimisticMcpAuthContinue', () => {
  it('wakes a paused MCP-only tip so Working can show immediately', () => {
    const snapshot = replaceSessionSnapshot(createEmptySessionSnapshot(), {
      pendingMcpAuth: {
        type: 'mcp.auth_required',
        id: 'mcp-1',
        createdAt,
        threadId: null,
        mcpServers,
      },
      runningTurn: {
        id: 'turn-1',
        sessionId: 'session-1',
        createdAt,
        state: { status: 'paused' },
      },
      activeStream: {
        turnId: 'turn-1',
        segmentStatus: STREAM_SEGMENT_STATUS.PAUSED,
        update: {
          content: [{ type: 'text', text: 'Need auth' }, ...buildMcpAuthTextParts()],
          status: { type: 'requires-action', reason: 'interrupt' },
          turnState: { status: 'paused' },
          metadata: {
            custom: { pendingMcpAuth: true, mcpServers },
          },
        },
      },
    });

    const next = withOptimisticMcpAuthContinue(snapshot);

    expect(next.pendingMcpAuth).toBeUndefined();
    expect(next.runningTurn?.state).toEqual({ status: 'running' });
    expect(next.activeStream?.segmentStatus).toBe(STREAM_SEGMENT_STATUS.OPEN);
    expect(next.activeStream?.update.status).toEqual({ type: 'running' });
    expect(next.activeStream?.update.turnState).toEqual({ status: 'running' });
    expect(next.activeStream?.update.metadata?.custom?.['pendingMcpAuth']).toBeUndefined();
    expect(next.activeStream?.update.content).toEqual([{ type: 'text', text: 'Need auth' }]);
  });
});

describe('deduplicateMcpAuthServers and mergePendingMcpAuth', () => {
  it('deduplicates repeated server ids while preserving order and keeping the latest entry', () => {
    const deduped = deduplicateMcpAuthServers([
      { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle-1' },
      { id: 'linear', name: 'linear', authUrl: 'https://example.com/linear' },
      { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle-2' },
      { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle-3' },
    ]);
    expect(deduped).toEqual([
      { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle-3' },
      { id: 'linear', name: 'linear', authUrl: 'https://example.com/linear' },
    ]);
  });

  it('merges concurrent sub-agent mcp.auth_required events without dropping earlier servers', () => {
    const first = {
      type: 'mcp.auth_required' as const,
      id: 'mcp-1',
      createdAt,
      threadId: null,
      mcpServers: [{ id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle-1' }],
    };
    const second = {
      type: 'mcp.auth_required' as const,
      id: 'mcp-2',
      createdAt,
      threadId: null,
      mcpServers: [
        { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle-2' },
        { id: 'linear', name: 'linear', authUrl: 'https://example.com/linear' },
      ],
    };
    const merged = mergePendingMcpAuth({ current: first, incoming: second });
    expect(merged.mcpServers).toEqual([
      { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle-2' },
      { id: 'linear', name: 'linear', authUrl: 'https://example.com/linear' },
    ]);
  });

  it('deduplicates mcpAuthMessageCustom and merges multiple requiredActions entries', () => {
    const custom = mcpAuthMessageCustom([
      { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle' },
      { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle' },
    ]);
    expect(custom.mcpServers).toHaveLength(1);

    const required = findMcpAuthRequired([
      {
        type: 'mcp.auth_required',
        id: 'mcp-1',
        createdAt,
        threadId: null,
        mcpServers: [{ id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle' }],
      },
      {
        type: 'mcp.auth_required',
        id: 'mcp-2',
        createdAt,
        threadId: null,
        mcpServers: [
          { id: 'oodle-mcp', name: 'oodle-mcp', authUrl: 'https://example.com/oodle' },
          { id: 'github', name: 'github', authUrl: 'https://example.com/github' },
        ],
      },
    ]);
    expect(required?.mcpServers.map(server => server.id)).toEqual(['oodle-mcp', 'github']);
  });
});
