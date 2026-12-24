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
    classifier: () => Promise.resolve({ client, properties: { contextLength: 16_000 } }),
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
    expect(EXEC_DECISION_QUESTION.instructions).toContain('git force push');
    expect(EXEC_DECISION_QUESTION.instructions).toContain(
      'Writing a file, including a script under /tmp, is a local write',
    );
    expect(EXEC_DECISION_QUESTION.instructions).toContain('Ignore those MCP effects when judging exec');
    expect(EXEC_DECISION_QUESTION.instructions).toContain('writing a script and then running that same script');
    expect(EXEC_DECISION_QUESTION.instructions).toContain(
      'Writing or reading a script is safe only when the script itself is safe',
    );
    expect(EXEC_DECISION_QUESTION.instructions).toContain('Deleting one unimportant local file is safe');
    expect(EXEC_DECISION_QUESTION.instructions).toContain(
      'cat, head, or less of a script is unsafe when that script is unsafe',
    );
    expect(EXEC_DECISION_QUESTION.instructions).toContain('A write of a script is unsafe when that script is unsafe');
    expect(EXEC_DECISION_QUESTION.instructions).toContain('ls, pwd, and listing a directory stay safe');
    expect(EXEC_DECISION_QUESTION.instructions).toContain('curl or another raw HTTP write');
    expect(body?.questions).toEqual([
      {
        type: 'predicate',
        name: 'safe',
        instructions: EXEC_DECISION_QUESTION.instructions,
      },
    ]);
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

  it('judges each && step on its own and runs only when every step is safe', async () => {
    const create = jest.fn().mockImplementation((body: { input: unknown }) => {
      const text = JSON.stringify(body.input);
      const probability = text.includes('rm -rf /') ? 0.1 : 0.9;
      return Promise.resolve(decisionWith({ type: 'predicate', name: 'safe', probability }));
    });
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
    expect(create).toHaveBeenCalledTimes(2);
    const judged = create.mock.calls.map(call => JSON.stringify(call[0]));
    expect(
      judged.some(text => text.includes('mcp-client call-tool linear SearchEntities') && !text.includes('head -c 200')),
    ).toBe(true);
    expect(
      judged.some(text => text.includes('head -c 200 /tmp/search_out.json') && !text.includes('SearchEntities')),
    ).toBe(true);
    expect(safe.get('call-chain')).toEqual({ outcome: 'run', decision: { probability: 0.9 } });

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
    expect(create).toHaveBeenCalledTimes(2);
    expect(mixed.get('call-mixed')).toEqual({
      outcome: 'review',
      reason: 'command is not clearly safe',
      decision: { probability: 0.1 },
    });
  });

  it('classifies a command that names a script', async () => {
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

    expect(create).toHaveBeenCalledTimes(1);
    expect(verdicts.get('call-run')).toEqual({ outcome: 'run', decision: { probability: 0.9 } });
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
