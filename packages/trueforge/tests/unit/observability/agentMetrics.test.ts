import { Registry } from '@prometheus-io/client';
import { createOperationMetrics } from '../../../src/observability/agentMetrics';

describe('createOperationMetrics Code Mode approval series', () => {
  it('exposes the approval wait histogram by outcome', async () => {
    const registry = new Registry();
    const metrics = createOperationMetrics(registry);

    metrics.recordCodeModeApprovalWait({ outcome: 'expired', durationSeconds: 60 });

    const text = await registry.metrics();
    expect(text).toContain('tfg_agent_code_mode_approval_wait_seconds_count{outcome="expired"} 1');
  });

  it('tracks parked approvals on a gauge that returns to zero once they settle', async () => {
    const registry = new Registry();
    const metrics = createOperationMetrics(registry);

    metrics.recordCodeModePendingApprovals({ delta: 1 });
    metrics.recordCodeModePendingApprovals({ delta: 1 });
    metrics.recordCodeModePendingApprovals({ delta: -1 });

    expect(await registry.metrics()).toContain('tfg_agent_code_mode_pending_approvals 1');
    metrics.recordCodeModePendingApprovals({ delta: -1 });
    expect(await registry.metrics()).toContain('tfg_agent_code_mode_pending_approvals 0');
  });

  it('counts sandbox interruptions by reason, refusals and timeouts together', async () => {
    const registry = new Registry();
    const metrics = createOperationMetrics(registry);

    metrics.recordSandboxInterruption({ reason: 'no_route' });
    metrics.recordSandboxInterruption({ reason: 'exec_timeout' });
    metrics.recordSandboxInterruption({ reason: 'exec_timeout' });

    const text = await registry.metrics();
    expect(text).toContain('tfg_agent_sandbox_interruptions_total{reason="no_route"} 1');
    expect(text).toContain('tfg_agent_sandbox_interruptions_total{reason="exec_timeout"} 2');
  });

  it('counts dispatch failures by operation and source', async () => {
    const registry = new Registry();
    const metrics = createOperationMetrics(registry);

    metrics.recordCodeModeDispatchFailure({ operation: 'call_tool', source: 'internal' });

    expect(await registry.metrics()).toContain(
      'tfg_agent_code_mode_dispatch_failures_total{operation="call_tool",source="internal"} 1',
    );
  });
});
