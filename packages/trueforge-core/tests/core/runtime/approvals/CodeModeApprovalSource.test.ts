import { CodeModeApprovalSource } from '../../../../src/core/runtime/approvals/CodeModeApprovalSource';
import type { CodeModeApprovalHandle, CodeModeApprovalHost } from '../../../../src/core/sandbox/codeMode/types';

describe('CodeModeApprovalSource', () => {
  it('registers itself as the sandbox host approval handle on construction', () => {
    let registered: CodeModeApprovalHandle | undefined;
    const host: CodeModeApprovalHost = {
      isCodeModeConfigured: true,
      codeModeApprovalTimeoutMs: 90_000,
      setCodeModeApprovals: handle => {
        registered = handle;
      },
    };

    const source = new CodeModeApprovalSource({ host });

    expect(registered).toBe(source);
  });

  it('is an in-flight source whose waiters live in memory', () => {
    const source = new CodeModeApprovalSource({
      host: { isCodeModeConfigured: true, codeModeApprovalTimeoutMs: 90_000, setCodeModeApprovals: () => {} },
    });

    expect(source.settlesInFlight()).toBe(true);
    // It defines no approval servers of its own; it gates calls to servers the threads own.
    expect([...source.knownApprovalServers()]).toEqual([]);
    // Nothing parked yet, so it owns nothing and buffers nothing.
    expect(source.owns({ threadId: 'root', toolCallId: 'call_1' })).toBe(false);
    expect(source.drainPending()).toEqual([]);
  });
});
