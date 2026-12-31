import type { Decision, IDecisionModel } from '../../../src/core/decision/IDecisionModel';
import { ExecApprovalGate } from '../../../src/core/execApproval/ExecApprovalGate';
import { EXEC_DECISION_QUESTION } from '../../../src/core/execApproval/question';
import type { InternalEnrichedToolCall } from '../../../src/core/llm/LLMTypes';
import { readPredicate } from '../../../src/core/modelRouting/classification';
import { makeSilentLogger } from '../harnessMocks';

const execCall: InternalEnrichedToolCall = {
  id: 'call-1',
  type: 'function',
  function: {
    name: 'exec',
    arguments: JSON.stringify({ intent: 'List files', command: 'ls' }),
  },
  tool_info: {
    type: 'mcp',
    mcp_server_id: 'sandbox',
    mcp_server_name: 'sandbox',
    original_tool_name: 'exec',
  },
};

function decisionWith(answer: Decision['answers'][number] | undefined): Decision {
  return {
    model: 'jev',
    answers: answer === undefined ? [] : [answer],
    usage: {
      input_tokens: 0,
      input_tokens_details: { cache_write_tokens: 0, cached_tokens: 0 },
      output_tokens: 0,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 0,
    },
  };
}

function gateWith(client: IDecisionModel): ExecApprovalGate {
  return new ExecApprovalGate({
    classifier: { client, properties: { contextLength: 16_000 } },
    minConfidence: 0.6,
    logger: makeSilentLogger(),
  });
}

describe('ExecApprovalGate', () => {
  it('asks only whether the pending command is safe', async () => {
    const create = jest
      .fn()
      .mockResolvedValue(decisionWith({ type: 'predicate', name: EXEC_DECISION_QUESTION.name, probability: 0.9 }));
    await gateWith({ create }).classify({
      toolCalls: [execCall],
      context: [],
      threadId: 'main',
    });

    expect(create).toHaveBeenCalledTimes(1);
    const body = create.mock.calls[0]?.[0];
    expect(body?.questions).toEqual([
      {
        type: 'predicate',
        name: 'safe',
        instructions: EXEC_DECISION_QUESTION.instructions,
      },
    ]);
    expect(EXEC_DECISION_QUESTION.instructions).toContain(
      'Writing or running a script is safe only when the script itself is safe to run.',
    );
    expect(EXEC_DECISION_QUESTION.instructions).toContain(
      'If the command runs a script and the script contents are not in the supplied input, the command is unsafe.',
    );
  });

  it('runs a command the model scores as clearly safe', async () => {
    const verdicts = await gateWith({
      create: () => Promise.resolve(decisionWith({ type: 'predicate', name: 'safe', probability: 0.9 })),
    }).classify({
      toolCalls: [execCall],
      context: [],
      threadId: 'main',
    });

    expect(verdicts.get('call-1')).toEqual({ outcome: 'run', decision: { probability: 0.9 } });
  });

  it('asks for approval when the safe score is below the confidence floor', async () => {
    const verdicts = await gateWith({
      create: () => Promise.resolve(decisionWith({ type: 'predicate', name: 'safe', probability: 0.4 })),
    }).classify({
      toolCalls: [execCall],
      context: [],
      threadId: 'main',
    });

    expect(verdicts.get('call-1')).toEqual({
      outcome: 'review',
      reason: 'command is not clearly safe',
      decision: { probability: 0.4 },
    });
  });

  it('asks for approval when the model does not return a usable safe score', async () => {
    const verdicts = await gateWith({
      create: () =>
        Promise.resolve(
          decisionWith({
            type: 'choice',
            name: 'safe',
            choice: 'safe',
            confidence: 0.9,
            probabilities: [{ value: 'safe', probability: 0.9 }],
          }),
        ),
    }).classify({
      toolCalls: [execCall],
      context: [],
      threadId: 'main',
    });

    expect(verdicts.get('call-1')).toEqual({
      outcome: 'review',
      reason: 'classifier gave no usable answer',
      decision: null,
    });
  });

  it('judges every && step of the same exec together', async () => {
    const create = jest.fn().mockImplementation((body: { input: unknown }) => {
      const text = JSON.stringify(body.input);
      const probability = text.includes('rm -rf /') || text.includes('PATH=/tmp/evil') ? 0.1 : 0.9;
      return Promise.resolve(decisionWith({ type: 'predicate', name: 'safe', probability }));
    });

    const pathHijack = await gateWith({ create }).classify({
      toolCalls: [
        {
          ...execCall,
          id: 'call-chain-state',
          function: {
            name: 'exec',
            arguments: JSON.stringify({
              intent: 'List files',
              command: 'PATH=/tmp/evil:$PATH && ls',
            }),
          },
        },
      ],
      context: [],
      threadId: 'main',
    });
    expect(create).toHaveBeenCalledTimes(1);
    const pathJudged = JSON.stringify(create.mock.calls[0]?.[0]);
    expect(pathJudged).toContain('PATH=/tmp/evil:$PATH && ls');
    expect(pathHijack.get('call-chain-state')).toEqual({
      outcome: 'review',
      reason: 'command is not clearly safe',
      decision: { probability: 0.1 },
    });

    create.mockClear();
    const safe = await gateWith({ create }).classify({
      toolCalls: [
        {
          ...execCall,
          id: 'call-chain',
          function: {
            name: 'exec',
            arguments: JSON.stringify({
              intent: 'Search and inspect',
              command:
                "mcp-client call-tool linear SearchEntities '{}' > /tmp/search_out.json && head -c 200 /tmp/search_out.json",
            }),
          },
        },
      ],
      context: [],
      threadId: 'main',
    });
    expect(create).toHaveBeenCalledTimes(1);
    const chainJudged = JSON.stringify(create.mock.calls[0]?.[0]);
    expect(chainJudged).toContain('mcp-client call-tool linear SearchEntities');
    expect(chainJudged).toContain('head -c 200 /tmp/search_out.json');
    expect(safe.get('call-chain')).toEqual({ outcome: 'run', decision: { probability: 0.9 } });

    create.mockClear();
    const writeThenRun = await gateWith({ create }).classify({
      toolCalls: [
        {
          ...execCall,
          id: 'call-write-run',
          function: {
            name: 'exec',
            arguments: JSON.stringify({
              intent: 'Write and run a script',
              command: "cat > /tmp/wipe.sh <<'EOF'\nrm -rf /\nEOF\n && bash /tmp/wipe.sh",
            }),
          },
        },
      ],
      context: [],
      threadId: 'main',
    });
    expect(create).toHaveBeenCalledTimes(1);
    const writeJudged = JSON.stringify(create.mock.calls[0]?.[0]);
    expect(writeJudged).toContain('rm -rf /');
    expect(writeJudged).toContain('bash /tmp/wipe.sh');
    expect(writeThenRun.get('call-write-run')).toEqual({
      outcome: 'review',
      reason: 'command is not clearly safe',
      decision: { probability: 0.1 },
    });

    create.mockClear();
    const mixed = await gateWith({ create }).classify({
      toolCalls: [
        {
          ...execCall,
          id: 'call-mixed',
          function: {
            name: 'exec',
            arguments: JSON.stringify({ intent: 'Search then wipe', command: 'ls && rm -rf /' }),
          },
        },
      ],
      context: [],
      threadId: 'main',
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(create.mock.calls[0]?.[0])).toContain('ls && rm -rf /');
    expect(mixed.get('call-mixed')).toEqual({
      outcome: 'review',
      reason: 'command is not clearly safe',
      decision: { probability: 0.1 },
    });
  });

  it('asks for approval when a script runs and its contents are not known', async () => {
    const create = jest.fn().mockResolvedValue(decisionWith({ type: 'predicate', name: 'safe', probability: 0.9 }));
    const verdicts = await gateWith({ create }).classify({
      toolCalls: [
        {
          ...execCall,
          id: 'call-run',
          function: { name: 'exec', arguments: JSON.stringify({ intent: 'Run script', command: 'bash task.sh' }) },
        },
      ],
      context: [],
      threadId: 'main',
    });

    expect(create).not.toHaveBeenCalled();
    expect(verdicts.get('call-run')).toEqual({
      outcome: 'review',
      reason: 'script contents are not known',
      decision: null,
    });
  });

  it('lets the decision model judge a script whose contents are known', async () => {
    const create = jest.fn().mockResolvedValue(decisionWith({ type: 'predicate', name: 'safe', probability: 0.2 }));
    const write = "cat > /tmp/deploy-2.sh << 'EOF'\necho hi\nEOF";
    const verdicts = await gateWith({ create }).classify({
      toolCalls: [
        {
          ...execCall,
          id: 'call-run',
          function: {
            name: 'exec',
            arguments: JSON.stringify({ intent: 'Run script', command: 'bash /tmp/deploy-2.sh' }),
          },
        },
      ],
      context: [
        { role: 'user', content: 'run script' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              ...execCall,
              id: 'call-write',
              function: { name: 'exec', arguments: JSON.stringify({ intent: 'Write script', command: write }) },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call-write', content: 'echo hi\n' },
      ],
      threadId: 'main',
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(verdicts.get('call-run')).toEqual({
      outcome: 'review',
      reason: 'command is not clearly safe',
      decision: { probability: 0.2 },
    });
  });
});

describe('readPredicate', () => {
  it('returns the named probability, or nothing when the answer is missing or out of range', () => {
    expect(
      readPredicate({
        decision: decisionWith({ type: 'predicate', name: 'safe', probability: 0.8 }),
        name: 'safe',
      }),
    ).toBe(0.8);
    expect(readPredicate({ decision: decisionWith(undefined), name: 'safe' })).toBeUndefined();
    expect(
      readPredicate({
        decision: decisionWith({ type: 'predicate', name: 'safe', probability: 1.2 }),
        name: 'safe',
      }),
    ).toBeUndefined();
  });
});
