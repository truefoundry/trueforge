import type { AgentThreadExecutionContext } from '../../../../src/core/capabilities/AgentContextProcessor';
import {
  contextCompaction,
  DEFAULT_CONTEXT_COMPACTION_THRESHOLD_TOKENS,
  resolveCompactionThresholdTokens,
} from '../../../../src/core/capabilities/builtins/ContextCompaction';
import { EventType } from '../../../../src/core/events/schema';
import { getEmptyUsage } from '../../../../src/core/llm/LLMTypes';
import type { AgentModel } from '../../../../src/core/runtime/AgentModel';
import type { ModelResolution } from '../../../../src/core/runtime/AgentThread.types';
import { makeMockILLM, TEST_MODEL_NAME } from '../../harnessMocks';

function modelWithContextLength(contextLength: number): AgentModel {
  const client = makeMockILLM({
    createNonStream: jest.fn().mockResolvedValue({
      output: { role: 'assistant', content: 'summary' },
      usage: getEmptyUsage(),
    }),
  });
  return { client, name: TEST_MODEL_NAME, properties: { contextLength } };
}

async function compactionEventTypes(model: AgentModel, contextTokens: number, autoRouted = false): Promise<string[]> {
  const processor = contextCompaction({}).preLLMProcessors?.[0];
  if (processor === undefined) {
    throw new Error('expected a compaction processor');
  }
  const execution: AgentThreadExecutionContext = {
    threadId: 'main',
    currentContextUsage: { prompt_tokens: contextTokens, completion_tokens: 0 },
    context: [{ role: 'user', content: 'hello' }],
    model,
    autoRouted,
    decision: null,
  };
  const types: string[] = [];
  for await (const output of processor.processPreLLM(execution)) {
    types.push(output.type);
  }
  return types;
}

/** Runs the switch hook: `incoming` sets the threshold, and `resolvePreviousModel` supplies the summarising model. */
async function switchEventTypes({
  incoming,
  contextTokens,
  resolvePreviousModel,
}: {
  incoming: AgentModel;
  contextTokens: number;
  resolvePreviousModel: () => Promise<ModelResolution>;
}): Promise<string[]> {
  const processor = contextCompaction({}).preModelSwitchProcessors?.[0];
  if (processor === undefined) {
    throw new Error('expected a compaction processor');
  }
  const execution: AgentThreadExecutionContext = {
    threadId: 'main',
    currentContextUsage: { prompt_tokens: contextTokens, completion_tokens: 0 },
    context: [{ role: 'user', content: 'hello' }],
    model: incoming,
    autoRouted: false,
    decision: null,
  };
  const types: string[] = [];
  for await (const output of processor.processPreModelSwitch(execution, resolvePreviousModel)) {
    types.push(output.type);
  }
  return types;
}

describe('contextCompaction', () => {
  it('compacts against the context length of the model the thread runs on now', async () => {
    const small = modelWithContextLength(10_000);
    const large = modelWithContextLength(1_000_000);

    expect(await compactionEventTypes(large, 50_000)).toEqual([]);
    expect(large.client.createNonStream).not.toHaveBeenCalled();

    expect(await compactionEventTypes(small, 50_000)).toEqual([
      EventType.THREAD_CONTEXT_COMPACTION_STARTED,
      EventType.THREAD_CONTEXT_COMPACTION_FINISHED,
      EventType.AGENT_CONTEXT_OVERWRITE,
    ]);
    expect(small.client.createNonStream).toHaveBeenCalledTimes(1);
    expect(small.client.createNonStream).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        metadata: {
          'tfg.thread_id': 'main',
          'tfg.usage_reason': 'compaction',
        },
      }),
    );
  });

  it('summarises on the previous model when the incoming one cannot hold the context', async () => {
    const incoming = modelWithContextLength(250_000);
    const previous = modelWithContextLength(1_000_000);

    const types = await switchEventTypes({
      incoming,
      contextTokens: 400_000,
      resolvePreviousModel: () => Promise.resolve({ model: previous, autoRouted: false, decision: null }),
    });

    expect(types).toEqual([
      EventType.THREAD_CONTEXT_COMPACTION_STARTED,
      EventType.THREAD_CONTEXT_COMPACTION_FINISHED,
      EventType.AGENT_CONTEXT_OVERWRITE,
    ]);
    expect(previous.client.createNonStream).toHaveBeenCalledTimes(1);
    expect(incoming.client.createNonStream).not.toHaveBeenCalled();
  });

  it('does not rebuild the previous model when the incoming one can hold the context', async () => {
    const incoming = modelWithContextLength(250_000);
    const resolvePreviousModel = jest.fn().mockRejectedValue(new Error('must not be resolved'));

    const types = await switchEventTypes({ incoming, contextTokens: 100_000, resolvePreviousModel });

    expect(types).toEqual([]);
    expect(resolvePreviousModel).not.toHaveBeenCalled();
    expect(incoming.client.createNonStream).not.toHaveBeenCalled();
  });

  it('tags the compaction call auto when routing owns the model', async () => {
    const model = modelWithContextLength(10_000);

    await compactionEventTypes(model, 50_000, true);

    expect(model.client.createNonStream).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        metadata: {
          'tfg.thread_id': 'main',
          'tfg.usage_reason': 'compaction',
          'tfg.model_type': 'auto',
        },
      }),
    );
  });
});

describe('resolveCompactionThresholdTokens', () => {
  it('prefers an explicit input-token trigger', () => {
    expect(
      resolveCompactionThresholdTokens({
        compactionThresholdTokens: 80_000,
        modelContextLength: 200_000,
        modelParams: { max_tokens: 150_000 },
      }),
    ).toBe(80_000);
  });

  it('defaults to 80% of the model context length', () => {
    expect(
      resolveCompactionThresholdTokens({
        compactionThresholdTokens: undefined,
        modelContextLength: 128_001,
        modelParams: undefined,
      }),
    ).toBe(102_400);
  });

  it.each([
    { modelParams: { max_tokens: 32_768 }, name: 'max_tokens' },
    { modelParams: { max_completion_tokens: 32_768 }, name: 'max_completion_tokens' },
  ])('reserves the configured $name output budget', ({ modelParams }) => {
    expect(
      resolveCompactionThresholdTokens({
        compactionThresholdTokens: undefined,
        modelContextLength: 128_000,
        modelParams,
      }),
    ).toBe(95_232);
  });

  it('prefers max_completion_tokens over max_tokens', () => {
    expect(
      resolveCompactionThresholdTokens({
        compactionThresholdTokens: undefined,
        modelContextLength: 128_000,
        modelParams: { max_completion_tokens: 32_768, max_tokens: 64_000 },
      }),
    ).toBe(95_232);
  });

  it('keeps the 80% threshold when it already leaves enough output budget', () => {
    expect(
      resolveCompactionThresholdTokens({
        compactionThresholdTokens: undefined,
        modelContextLength: 128_000,
        modelParams: { max_tokens: 16_000 },
      }),
    ).toBe(102_400);
  });

  it.each([
    { modelParams: { max_tokens: 128_000 }, name: 'max_tokens equal to the context length' },
    { modelParams: { max_completion_tokens: 200_000 }, name: 'max_completion_tokens above the context length' },
    { modelParams: { max_tokens: 127_999.5 }, name: 'max_tokens leaving less than one whole input token' },
  ])('falls back to the 80% threshold when $name leaves no input budget', ({ modelParams }) => {
    expect(
      resolveCompactionThresholdTokens({
        compactionThresholdTokens: undefined,
        modelContextLength: 128_000,
        modelParams,
      }),
    ).toBe(102_400);
  });

  it('falls back to 50K when the model context length is unknown', () => {
    expect(
      resolveCompactionThresholdTokens({
        compactionThresholdTokens: undefined,
        modelContextLength: undefined,
        modelParams: { max_tokens: 32_768 },
      }),
    ).toBe(DEFAULT_CONTEXT_COMPACTION_THRESHOLD_TOKENS);
  });
});
