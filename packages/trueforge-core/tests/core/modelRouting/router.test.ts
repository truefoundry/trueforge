import { createLogger } from 'winston';
import type { Decision, IDecisionModel } from '../../../src/core/decision/IDecisionModel';
import { classificationRequest, readClassification } from '../../../src/core/modelRouting/classification';
import { routingConversation } from '../../../src/core/modelRouting/conversation';
import {
  DEFAULT_MOVE_DOWN_CONFIDENCE,
  DEFAULT_ROUTING_QUESTION,
  type RoutingQuestion,
} from '../../../src/core/modelRouting/question';
import { createModelRouter, selectModel, type RoutableModel } from '../../../src/core/modelRouting/router';
import type { ContextMessage } from '../../../src/core/runtime/AgentThread.types';
import { internalSystemMessage } from '../../../src/core/runtime/contextUtils';
import {
  buildAttachedArtifactsAnnouncement,
  buildUploadedFilesAnnouncement,
} from '../../../src/core/runtime/UserInputMessage';

const logger = createLogger({ silent: true });

const models: RoutableModel[] = [
  { name: 'a/claude-sonnet-5-5', canonical_model: 'anthropic/claude-sonnet-5-5', cost: 4 },
  { name: 'a/claude-haiku-5-5', canonical_model: 'anthropic/claude-haiku-5-5', cost: 0.5 },
  { name: 'b/claude-haiku-5-5', canonical_model: 'anthropic/claude-haiku-5-5', cost: 0.2 },
  { name: 'a/gpt-6-luna', canonical_model: 'openai/gpt-6-luna', cost: undefined },
  { name: 'a/claude-fable-5-2', canonical_model: 'anthropic/claude-fable-5-2', cost: 1 },
];
const haikuOnly = models.filter(model => model.canonical_model === 'anthropic/claude-haiku-5-5');

function decisionFor(category?: string, confidence = 0.9): Decision {
  return {
    model: 'jev',
    answers:
      category === undefined
        ? []
        : [
            {
              type: 'choice',
              name: 'category',
              choice: category,
              confidence,
              probabilities: [{ value: category, probability: 0.95 }],
            },
          ],
    usage: {
      input_tokens: 0,
      input_tokens_details: { cache_write_tokens: 0, cached_tokens: 0 },
      output_tokens: 0,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 0,
    },
  };
}

function classifiesAs(category?: string, confidence?: number): IDecisionModel {
  return { create: () => Promise.resolve(decisionFor(category, confidence)) };
}

describe('selectModel', () => {
  it('picks the cheapest pair in the cluster, across accounts', () => {
    expect(selectModel({ category: 'standard', models })).toMatchObject({
      model: 'b/claude-haiku-5-5',
      effort: 'high',
    });
  });

  it('gives a cost tie to the lower effort', () => {
    expect(selectModel({ category: 'basic', models })).toMatchObject({
      model: 'b/claude-haiku-5-5',
      effort: 'low',
    });
  });

  it('puts models without a cost last', () => {
    const withoutCostFirst = [models[3], models[0]].filter(model => model !== undefined);
    expect(selectModel({ category: 'standard', models: withoutCostFirst })?.model).toBe('a/claude-sonnet-5-5');
  });

  it('returns nothing when the user has none of the cluster models', () => {
    expect(selectModel({ category: 'advanced', models: haikuOnly })).toBeUndefined();
  });

  it('picks the cheapest pair in the frontier cluster', () => {
    expect(selectModel({ category: 'frontier', models })).toMatchObject({
      model: 'a/claude-fable-5-2',
      effort: 'medium',
    });
  });

  it('offers a model at max effort to frontier as well as advanced when it is in both clusters', () => {
    const sol: RoutableModel[] = [{ name: 'a/gpt-6-1-sol', canonical_model: 'openai/gpt-6-1-sol', cost: 4 }];
    expect(selectModel({ category: 'frontier', models: sol })).toMatchObject({
      model: 'a/gpt-6-1-sol',
      effort: 'max',
    });
    expect(selectModel({ category: 'advanced', models: sol })).toMatchObject({
      model: 'a/gpt-6-1-sol',
      effort: 'medium',
    });
  });

  it('returns nothing for frontier when the user has no frontier model', () => {
    expect(selectModel({ category: 'frontier', models: haikuOnly })).toBeUndefined();
  });
});

describe('createModelRouter', () => {
  const candidateModels = models.map(model => model.name);
  const noModel = 'Model routing picked no model';
  const routeInput = {
    threadId: 'child',
    input: 'Name: research\n\nTask:\nCompare pricing of three CI tools.',
    kind: 'task' as const,
    candidateModels,
  };

  function route(classifier: IDecisionModel, listModels = () => Promise.resolve(models)) {
    return createModelRouter(
      {
        classifier: () => Promise.resolve({ client: classifier, properties: { contextLength: 16_000 } }),
        question: DEFAULT_ROUTING_QUESTION,
        moveDownConfidence: DEFAULT_MOVE_DOWN_CONFIDENCE,
        listModels,
        candidateModels,
      },
      logger,
    )(routeInput);
  }

  it("routes to the classified cluster's cheapest pair", async () => {
    const create = jest.fn(() => Promise.resolve(decisionFor('standard')));
    await expect(route({ create })).resolves.toEqual({
      model: 'b/claude-haiku-5-5',
      effort: 'high',
      decision: {
        choice: 'standard',
        confidence: 0.9,
        probabilities: [{ value: 'standard', probability: 0.95 }],
      },
    });
    expect(create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        metadata: {
          'tfg.thread_id': 'child',
          'tfg.usage_reason': 'auto_selection',
          'tfg.model_type': 'fixed',
        },
      }),
    );
  });

  it('routes a conversation to the frontier cluster', async () => {
    const rootRoute = createModelRouter(
      {
        classifier: () => Promise.resolve({ client: classifiesAs('frontier'), properties: { contextLength: 16_000 } }),
        question: DEFAULT_ROUTING_QUESTION,
        moveDownConfidence: DEFAULT_MOVE_DOWN_CONFIDENCE,
        listModels: () => Promise.resolve(models),
        candidateModels,
      },
      logger,
    );
    await expect(rootRoute({ ...routeInput, kind: 'conversation' })).resolves.toEqual({
      model: 'a/claude-fable-5-2',
      effort: 'medium',
      decision: {
        choice: 'frontier',
        confidence: 0.9,
        probabilities: [{ value: 'frontier', probability: 0.95 }],
      },
    });
  });

  it("throws when the classifier answers a category the task's prompt does not offer", async () => {
    await expect(route(classifiesAs('frontier'))).rejects.toThrow(noModel);
  });

  it('throws for an unknown category', async () => {
    await expect(route(classifiesAs('unknown'))).rejects.toThrow(noModel);
  });

  it('throws when the decision has no category', async () => {
    await expect(route(classifiesAs())).rejects.toThrow(noModel);
  });

  it("throws when the user has none of the cluster's models", async () => {
    await expect(route(classifiesAs('advanced'), () => Promise.resolve(haikuOnly))).rejects.toThrow(noModel);
  });

  it('throws when the classifier fails', async () => {
    await expect(route({ create: () => Promise.reject(new Error('HTTP 403')) })).rejects.toThrow(noModel);
  });

  it('throws when listing models fails while the classifier is still starting', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (error: unknown) => {
      unhandled.push(error);
    };
    process.on('unhandledRejection', onUnhandled);
    let releaseClassifier: () => void = () => undefined;
    const classifierStarted = new Promise<void>(resolve => {
      releaseClassifier = resolve;
    });
    try {
      const pending = createModelRouter(
        {
          classifier: () =>
            classifierStarted.then(() => ({
              client: classifiesAs('basic'),
              properties: { contextLength: 16_000 },
            })),
          question: DEFAULT_ROUTING_QUESTION,
          moveDownConfidence: DEFAULT_MOVE_DOWN_CONFIDENCE,
          listModels: () => Promise.reject(new Error('catalog down')),
          candidateModels,
        },
        logger,
      )(routeInput);
      releaseClassifier();
      await expect(pending).rejects.toThrow(noModel);
      await new Promise<void>(resolve => {
        setImmediate(resolve);
      });
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('lists the models once per router', async () => {
    const listModels = jest.fn(() => Promise.resolve(models));
    const routeModel = createModelRouter(
      {
        classifier: () => Promise.resolve({ client: classifiesAs('basic'), properties: { contextLength: 16_000 } }),
        question: DEFAULT_ROUTING_QUESTION,
        moveDownConfidence: DEFAULT_MOVE_DOWN_CONFIDENCE,
        listModels,
        candidateModels,
      },
      logger,
    );
    await routeModel(routeInput);
    await routeModel(routeInput);
    expect(listModels).toHaveBeenCalledTimes(1);
  });

  it("asks the prompt for the route's kind", async () => {
    const create = jest.fn<ReturnType<IDecisionModel['create']>, Parameters<IDecisionModel['create']>>(() =>
      Promise.resolve(decisionFor('basic')),
    );
    const question = {
      conversation: { ...DEFAULT_ROUTING_QUESTION.conversation, instructions: 'What does the conversation need?' },
      task: { ...DEFAULT_ROUTING_QUESTION.task, instructions: 'What does the task need?' },
    };
    const routeModel = createModelRouter(
      {
        classifier: () => Promise.resolve({ client: { create }, properties: { contextLength: 16_000 } }),
        question,
        moveDownConfidence: DEFAULT_MOVE_DOWN_CONFIDENCE,
        listModels: () => Promise.resolve(models),
        candidateModels,
      },
      logger,
    );
    await routeModel(routeInput);
    await routeModel({ ...routeInput, kind: 'conversation' });
    const asked = create.mock.calls.map(([body]) => body.questions[0]);
    expect(asked.map(prompt => prompt?.instructions)).toEqual([
      question.task.instructions,
      question.conversation.instructions,
    ]);
    expect(asked.map(prompt => (prompt !== undefined && 'choices' in prompt ? prompt.choices[0] : undefined))).toEqual([
      { value: 'basic', description: question.task.categories.basic },
      { value: 'basic', description: question.conversation.categories.basic },
    ]);
  });

  describe('below the category the thread ran on', () => {
    const sonnetAdvanced = { name: 'a/claude-sonnet-5-5', effort: 'high' };
    const haikuBasic = { name: 'b/claude-haiku-5-5', effort: 'low' };

    function routeFrom(
      current: { name: string; effort: string | null },
      classifier: IDecisionModel,
      routeCandidates: readonly string[] = candidateModels,
    ) {
      return createModelRouter(
        {
          classifier: () => Promise.resolve({ client: classifier, properties: { contextLength: 16_000 } }),
          question: DEFAULT_ROUTING_QUESTION,
          moveDownConfidence: 0.7,
          listModels: () => Promise.resolve(models),
          candidateModels,
        },
        logger,
      )({ ...routeInput, kind: 'conversation', current, candidateModels: routeCandidates });
    }

    it('keeps that category when the lower answer is less confident than the threshold', async () => {
      await expect(routeFrom(sonnetAdvanced, classifiesAs('basic', 0.69))).resolves.toEqual({
        model: 'a/claude-sonnet-5-5',
        effort: 'high',
        decision: { choice: 'basic', confidence: 0.69, probabilities: [{ value: 'basic', probability: 0.95 }] },
      });
    });

    it('moves down when the answer is at least as confident as the threshold', async () => {
      await expect(routeFrom(sonnetAdvanced, classifiesAs('basic', 0.7))).resolves.toMatchObject({
        model: 'b/claude-haiku-5-5',
        effort: 'low',
      });
    });

    it('moves up however unsure the answer is', async () => {
      await expect(routeFrom(haikuBasic, classifiesAs('advanced', 0.3))).resolves.toMatchObject({
        model: 'a/claude-sonnet-5-5',
        effort: 'high',
      });
    });

    it('routes on the answer when the model it ran on is no longer a candidate', async () => {
      const haikus = haikuOnly.map(model => model.name);
      await expect(routeFrom(sonnetAdvanced, classifiesAs('basic', 0.3), haikus)).resolves.toMatchObject({
        model: 'b/claude-haiku-5-5',
        effort: 'low',
      });
    });

    it('routes on the answer when the model it ran on is in no category', async () => {
      await expect(
        routeFrom({ name: 'a/claude-sonnet-5-5', effort: 'low' }, classifiesAs('basic', 0.3)),
      ).resolves.toMatchObject({ model: 'b/claude-haiku-5-5', effort: 'low' });
    });
  });

  describe('with candidate models', () => {
    function routeAmong(routeCandidates: readonly string[], classifier: IDecisionModel) {
      return createModelRouter(
        {
          classifier: () => Promise.resolve({ client: classifier, properties: { contextLength: 16_000 } }),
          question: DEFAULT_ROUTING_QUESTION,
          moveDownConfidence: DEFAULT_MOVE_DOWN_CONFIDENCE,
          listModels: () => Promise.resolve(models),
          candidateModels,
        },
        logger,
      )({ ...routeInput, candidateModels: routeCandidates });
    }

    it('throws when there are no candidates', async () => {
      await expect(routeAmong([], classifiesAs('basic'))).rejects.toThrow(noModel);
    });

    it('never picks a model outside the candidates, even a cheaper one', async () => {
      await expect(routeAmong(['a/claude-haiku-5-5'], classifiesAs('standard'))).resolves.toEqual({
        model: 'a/claude-haiku-5-5',
        effort: 'high',
        decision: {
          choice: 'standard',
          confidence: 0.9,
          probabilities: [{ value: 'standard', probability: 0.95 }],
        },
      });
    });

    it('throws when the classifier answers a category the candidates do not serve', async () => {
      await expect(routeAmong(['a/claude-haiku-5-5'], classifiesAs('advanced'))).rejects.toThrow(noModel);
    });
  });
});

describe('classification', () => {
  it('keeps the start and the end of a task that exceeds the context window', () => {
    const task = `START${'x'.repeat(20_000)}END`;
    const { body, isTruncated } = classificationRequest({
      input: task,
      prompt: DEFAULT_ROUTING_QUESTION.task,
      contextLength: 4_000,
    });
    expect(isTruncated).toBe(true);
    expect(typeof body.input === 'string' && body.input.length <= 16_000).toBe(true);
    expect(body.input).toEqual(expect.stringMatching(/^START[\s\S]*END$/));
  });

  it('leaves a task inside the context window unchanged', () => {
    const task = `START${'x'.repeat(20_000)}END`;
    const { body, isTruncated } = classificationRequest({
      input: task,
      prompt: DEFAULT_ROUTING_QUESTION.task,
      contextLength: 64_000,
    });
    expect(isTruncated).toBe(false);
    expect(body.input).toBe(task);
  });

  it('keeps the newest messages of a conversation that fit, and asks about the latest one', () => {
    const conversation = Array.from({ length: 50 }, (_, index) => ({
      role: 'user' as const,
      content: `message ${String(index)} ${'x'.repeat(1_000)}`,
    }));
    const { body, isTruncated } = classificationRequest({
      input: conversation,
      prompt: DEFAULT_ROUTING_QUESTION.conversation,
      contextLength: 4_000,
    });
    expect(isTruncated).toBe(true);
    expect(Array.isArray(body.input) && body.input.length < conversation.length).toBe(true);
    expect(Array.isArray(body.input) && body.input.at(-1)).toEqual(conversation.at(-1));
    expect(body.questions[0]).toEqual(
      expect.objectContaining({ instructions: DEFAULT_ROUTING_QUESTION.conversation.instructions }),
    );
  });

  it('leaves headroom below the naive 4-chars-per-token context window', () => {
    const task = `START${'x'.repeat(12_000)}END`;
    const { body, isTruncated } = classificationRequest({
      input: task,
      prompt: DEFAULT_ROUTING_QUESTION.task,
      contextLength: 4_000,
    });
    expect(isTruncated).toBe(true);
    expect(typeof body.input === 'string' && body.input.length < 10_000).toBe(true);
    expect(body.input).toEqual(expect.stringMatching(/^START[\s\S]*END$/));
  });

  it('truncates safely when the remaining character budget is tiny or zero', () => {
    const task = `START${'x'.repeat(500)}END`;
    const { body, isTruncated } = classificationRequest({
      input: task,
      prompt: DEFAULT_ROUTING_QUESTION.task,
      contextLength: 100,
    });
    expect(isTruncated).toBe(true);
    expect(body.input).toBe('');
  });

  it('truncates an oversized latest message including its JSON wrapper', () => {
    const conversation = [{ role: 'user' as const, content: `START${'x'.repeat(20_000)}END` }];
    const { body, isTruncated } = classificationRequest({
      input: conversation,
      prompt: DEFAULT_ROUTING_QUESTION.conversation,
      contextLength: 4_000,
    });
    expect(isTruncated).toBe(true);
    expect(Array.isArray(body.input) && body.input.length === 1).toBe(true);
    const kept = Array.isArray(body.input) ? body.input[0] : undefined;
    expect(kept).toEqual({ role: 'user', content: expect.stringMatching(/^START[\s\S]*END$/) });
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(4_000 * 0.6 * 4);
  });

  it("offers the prompt's categories, so a task is never offered frontier", () => {
    const offered = (prompt: RoutingQuestion[keyof RoutingQuestion]) => {
      const question = classificationRequest({ input: 'task', prompt, contextLength: 16_000 }).body.questions[0];
      return question !== undefined && 'choices' in question ? question.choices.map(choice => choice.value) : [];
    };
    expect(offered(DEFAULT_ROUTING_QUESTION.conversation)).toEqual(['basic', 'standard', 'advanced', 'frontier']);
    expect(offered(DEFAULT_ROUTING_QUESTION.task)).toEqual(['basic', 'standard', 'advanced']);
  });

  it('returns the choice answer without its question name, or nothing when the decision has none', () => {
    const decision = decisionFor('advanced');
    const answer = decision.answers[0];
    if (answer === undefined || answer.type !== 'choice') {
      throw new Error('expected a choice answer');
    }
    answer.probabilities = [
      { value: 'basic', probability: 0.1 },
      { value: 'advanced', probability: 0.7 },
      { value: 'frontier', probability: 0.2 },
    ];
    const categories = ['basic', 'standard', 'advanced', 'frontier'];
    expect(readClassification({ decision, categories })).toEqual({
      choice: 'advanced',
      confidence: 0.9,
      probabilities: answer.probabilities,
    });
    expect(readClassification({ decision: decisionFor(), categories })).toBeUndefined();
  });

  it('keeps only offered labels with scores in [0, 1], since the result is persisted in session events', () => {
    const decision = decisionFor('advanced');
    const answer = decision.answers[0];
    if (answer === undefined || answer.type !== 'choice') {
      throw new Error('expected a choice answer');
    }
    answer.probabilities = [
      { value: 'advanced', probability: 0.7 },
      { value: 'injected-label', probability: 0.2 },
      { value: true, probability: 0.1 },
      { value: 'basic', probability: 7 },
      { value: 'standard', probability: Number.NaN },
      { value: 'frontier', probability: -0.5 },
    ];
    expect(readClassification({ decision, categories: ['basic', 'standard', 'advanced', 'frontier'] })).toEqual({
      choice: 'advanced',
      confidence: 0.9,
      probabilities: [{ value: 'advanced', probability: 0.7 }],
    });
  });
});

describe('routingConversation', () => {
  it('keeps user and assistant text in order, without tool calls or results, then the latest input', () => {
    const context = [
      { role: 'user', content: 'Find the failing test' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'run', arguments: '{}' } }],
      },
      { role: 'tool', tool_call_id: 'call-1', content: 'FAIL auth.test.ts' },
      { role: 'assistant', content: 'auth.test.ts fails on token expiry.' },
    ] as unknown as ContextMessage[];
    expect(routingConversation(context, [{ type: 'user.message', content: 'Fix it' }])).toEqual([
      { role: 'user', content: 'Find the failing test' },
      { role: 'assistant', content: 'auth.test.ts fails on token expiry.' },
      { role: 'user', content: 'Fix it' },
    ]);
  });

  it('skips internal system messages and names attachments instead of inlining them', () => {
    const context: ContextMessage[] = [
      internalSystemMessage('User memory: prefers short answers'),
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Look at this' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,YQ==' } },
          { type: 'file', file: { filename: 'spec.pdf', file_data: 'data:application/pdf;base64,YQ==' } },
          {
            type: 'text',
            text: buildUploadedFilesAnnouncement([
              { filename: 'report.csv', path: '/sandbox/report.csv', mime: 'text/csv', size: 4 },
            ]),
          },
          {
            type: 'text',
            text: buildAttachedArtifactsAnnouncement([
              { type: 'artifact', name: 'Q1 report', artifact_id: 'art-a' },
              { type: 'artifact', name: 'Q2 report', artifact_id: 'art-b' },
            ]),
          },
        ],
      },
    ];
    expect(
      routingConversation(context, [
        {
          type: 'user.message',
          content: [
            { type: 'text', text: 'Fix this' },
            { type: 'file', name: 'notes.txt', data: 'data:text/plain;base64,YQ==' },
            { type: 'artifact', name: 'Q3 report', artifact_id: 'art-1' },
          ],
        },
      ]),
    ).toEqual([
      {
        role: 'user',
        content:
          'Look at this\n[attached image: image/png]\n[attached file: spec.pdf, application/pdf]\n[attached file: report.csv, text/csv]\n[attached artifact: Q1 report]\n[attached artifact: Q2 report]',
      },
      { role: 'user', content: 'Fix this\n[attached file: notes.txt, text/plain]\n[attached artifact: Q3 report]' },
    ]);
  });
});
