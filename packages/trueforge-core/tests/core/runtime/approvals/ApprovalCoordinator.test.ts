import { EventType } from '../../../../src/core/events/schema';
import type { AgentThread } from '../../../../src/core/runtime/AgentThread';
import { ApprovalCoordinator } from '../../../../src/core/runtime/approvals/ApprovalCoordinator';
import { denyApprovals } from '../../../../src/core/runtime/approvals/turnApprovalPolicy';
import type { CodeModeApprovalRequest } from '../../../../src/core/sandbox/codeMode/types';
import { makeSilentLogger } from '../../harnessMocks';

function request(toolCallId: string): CodeModeApprovalRequest {
  return {
    threadId: 'main',
    toolCallId,
    sandboxSourceToolCallId: 'call_exec_1',
    toolCall: {
      id: toolCallId,
      type: 'function',
      function: { name: 'update_pull_request', arguments: '{}' },
      tool_info: { type: 'mcp', server_id: 'mcp_github', server_name: 'github', name: 'update_pull_request' },
    },
  };
}

function makeCoordinator(approvalDefault?: ReturnType<typeof denyApprovals>): ApprovalCoordinator {
  return new ApprovalCoordinator({
    agentThreads: new Map<string, AgentThread>(),
    mcpServers: [],
    approvalTimeoutMs: 90_000,
    logger: makeSilentLogger(),
    ...(approvalDefault === undefined ? {} : { approvalDefault }),
  });
}

describe('ApprovalCoordinator turn default', () => {
  it('parks a Code Mode call and raises its card under the default prompt policy', () => {
    const coordinator = makeCoordinator();

    void coordinator.open(request('call_cm_1'));

    expect(coordinator.ownsCodeMode({ threadId: 'main', toolCallId: 'call_cm_1' })).toBe(true);
    const cards = coordinator.drain().filter(event => event.type === EventType.TOOL_APPROVAL_REQUIRED);
    expect(cards).toHaveLength(1);
  });

  it('denies a Code Mode call immediately under a deny policy, without parking or a card', async () => {
    const coordinator = makeCoordinator(denyApprovals('channel sessions cannot approve tools'));

    const outcome = await coordinator.open(request('call_cm_1'));

    expect(outcome).toEqual({
      decision: { status: 'deny', reason: 'channel sessions cannot approve tools' },
      cause: 'turn_ended',
    });
    expect(coordinator.ownsCodeMode({ threadId: 'main', toolCallId: 'call_cm_1' })).toBe(false);
    expect(coordinator.drain()).toEqual([]);
  });
});
