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

  it('counts rejections by reason', async () => {
    const registry = new Registry();
    const metrics = createOperationMetrics(registry);

    metrics.recordCodeModeApprovalRejection({ reason: 'no_route' });

    expect(await registry.metrics()).toContain('tfg_agent_code_mode_approval_rejections_total{reason="no_route"} 1');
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
