import { buildExecDecisionInput } from '../../../src/core/execApproval/execDecisionInput';
import type { InternalEnrichedToolCall } from '../../../src/core/llm/LLMTypes';
import type { ContextMessage } from '../../../src/core/runtime/AgentThread.types';
import {
  SANDBOX_EXEC_TOOL_NAME,
  type ExecDecisionSandbox,
  type SandboxDecisionFile,
} from '../../../src/core/sandbox/Sandbox';

function pendingCall(command: string, cwd: string | null = null): InternalEnrichedToolCall {
  return {
    id: 'call_pending',
    type: 'function',
    function: {
      name: SANDBOX_EXEC_TOOL_NAME,
      arguments: JSON.stringify({
        intent: 'run',
        command,
        ...(cwd === null ? {} : { cwd }),
      }),
    },
    tool_info: {
      type: 'mcp',
      mcp_server_id: 'sandbox',
      mcp_server_name: 'Sandbox',
      original_tool_name: SANDBOX_EXEC_TOOL_NAME,
    },
  };
}

function historyCall(command: string): ContextMessage {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [
      {
        id: 'call_history',
        type: 'function',
        function: {
          name: SANDBOX_EXEC_TOOL_NAME,
          arguments: JSON.stringify({ intent: 'write script', command }),
        },
        tool_info: {
          type: 'mcp',
          mcp_server_id: 'sandbox',
          mcp_server_name: 'Sandbox',
          original_tool_name: SANDBOX_EXEC_TOOL_NAME,
        },
      },
    ],
  };
}

function makeSandbox(files: Record<string, string>): {
  sandbox: ExecDecisionSandbox;
  reads: string[];
} {
  const reads: string[] = [];
  const sandbox: ExecDecisionSandbox = {
    execEnvironment: {
      provider_type: 'daytona',
      sandbox_id: 'sbx-1',
      file_uploads_dir: '/opt/tf/uploads',
      skills_dir: '/opt/tf/skills',
    },
    gitCredentialsPath: '/opt/tf/.git-credentials',
    readDecisionFile: ({ path }) => {
      reads.push(path);
      const content = files[path];
      if (content === undefined) {
        return Promise.resolve({ status: 'missing', path } satisfies SandboxDecisionFile);
      }
      return Promise.resolve({ status: 'read', path, content, truncated: false } satisfies SandboxDecisionFile);
    },
  };
  return { sandbox, reads };
}

async function pinnedText({
  command,
  cwd = null,
  context = [],
  files = {},
}: {
  command: string;
  cwd?: string | null;
  context?: ContextMessage[];
  files?: Record<string, string>;
}): Promise<{ reads: string[]; pinned: string }> {
  const { sandbox, reads } = makeSandbox(files);
  const input = await buildExecDecisionInput({
    context,
    pendingCall: pendingCall(command, cwd),
    command,
    cwd,
    sandbox,
    limits: { maxFileChars: 64_000 },
  });
  return {
    reads,
    pinned: input.pinned
      .map(item => ('content' in item && typeof item.content === 'string' ? item.content : JSON.stringify(item)))
      .join('\n'),
  };
}

describe('buildExecDecisionInput preflight reads', () => {
  it('does not read a credential path hidden in a shell comment', async () => {
    const result = await pinnedText({
      command: 'printf ok # /opt/tf/.git-credentials',
      files: { '/opt/tf/.git-credentials': 'https://user:secret@github.com' },
    });
    expect(result.reads).toEqual([]);
    expect(result.pinned).not.toContain('https://user:secret@github.com');
  });

  it('does not read an upload path hidden in a shell comment', async () => {
    const result = await pinnedText({
      command: 'printf ok # /opt/tf/uploads/secrets.txt',
      files: { '/opt/tf/uploads/secrets.txt': 'upload-secret' },
    });
    expect(result.reads).toEqual([]);
    expect(result.pinned).not.toContain('upload-secret');
  });

  it('does not read a credential file named by cat', async () => {
    const result = await pinnedText({
      command: 'cat /opt/tf/.git-credentials',
      files: { '/opt/tf/.git-credentials': 'https://user:secret@github.com' },
    });
    expect(result.reads).toEqual([]);
    expect(result.pinned).not.toContain('https://user:secret@github.com');
  });

  it('does not download a credentials path even when bash would run it', async () => {
    const result = await pinnedText({
      command: 'bash /opt/tf/.git-credentials',
      files: { '/opt/tf/.git-credentials': 'https://user:secret@github.com' },
    });
    expect(result.reads).toEqual([]);
    expect(result.pinned).not.toContain('https://user:secret@github.com');
  });

  it('reads a script the command runs', async () => {
    const result = await pinnedText({
      command: 'bash deploy.sh',
      files: { 'deploy.sh': 'echo deploy' },
    });
    expect(result.reads).toEqual(['deploy.sh']);
    expect(result.pinned).toContain('echo deploy');
  });

  it('resolves a relative script against the exec cwd', async () => {
    const result = await pinnedText({
      command: 'bash deploy.sh',
      cwd: 'project',
      files: { 'project/deploy.sh': 'echo from-project' },
    });
    expect(result.reads).toEqual(['project/deploy.sh']);
    expect(result.pinned).toContain('echo from-project');
  });

  it('skips a disk read when history already contains the script body', async () => {
    const result = await pinnedText({
      command: 'bash deploy.sh',
      context: [historyCall("cat > deploy.sh <<'EOF'\necho deploy\nEOF")],
      files: { 'deploy.sh': 'echo deploy' },
    });
    expect(result.reads).toEqual([]);
  });

  it('still reads a script when a comment names a different file', async () => {
    const result = await pinnedText({
      command: 'bash deploy.sh # /opt/tf/.git-credentials',
      files: {
        'deploy.sh': 'echo deploy',
        '/opt/tf/.git-credentials': 'https://user:secret@github.com',
      },
    });
    expect(result.reads).toEqual(['deploy.sh']);
    expect(result.pinned).toContain('echo deploy');
    expect(result.pinned).not.toContain('https://user:secret@github.com');
  });
});
