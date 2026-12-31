import { execStaticReviewReason } from '../../../src/core/execApproval/execStaticReview';
import type { InternalEnrichedToolCall } from '../../../src/core/llm/LLMTypes';
import type { ContextMessage } from '../../../src/core/runtime/AgentThread.types';

function historyAfter(command: string, output: string): ContextMessage[] {
  const call: InternalEnrichedToolCall = {
    id: 'call-write',
    type: 'function',
    function: { name: 'exec', arguments: JSON.stringify({ intent: 'Write script', command }) },
    tool_info: {
      type: 'mcp',
      mcp_server_id: 'sandbox',
      mcp_server_name: 'sandbox',
      original_tool_name: 'exec',
    },
  };
  return [
    { role: 'user', content: 'run script' },
    { role: 'assistant', content: null, tool_calls: [call] },
    { role: 'tool', tool_call_id: call.id, content: output },
  ];
}

describe('execStaticReviewReason', () => {
  it('asks for review when a script runs and its contents are not known', () => {
    expect(execStaticReviewReason({ command: 'bash /tmp/deploy-2.sh', context: [] })).toBe(
      'script contents are not known',
    );
  });

  it('leaves a known script and ordinary commands for the decision model', () => {
    expect(execStaticReviewReason({ command: 'ls', context: [] })).toBeUndefined();
    expect(execStaticReviewReason({ command: 'cat /tmp/deploy-2.sh', context: [] })).toBeUndefined();
    expect(execStaticReviewReason({ command: 'git push origin main --force', context: [] })).toBeUndefined();
    expect(
      execStaticReviewReason({
        command: 'bash /tmp/ok.sh',
        context: historyAfter("cat > /tmp/ok.sh << 'EOF'\necho hi\nEOF", 'echo hi\n'),
      }),
    ).toBeUndefined();
  });
});
