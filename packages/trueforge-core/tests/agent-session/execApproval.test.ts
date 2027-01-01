import { EventType } from '../../src/agent-session/schemas/events';
import { Sessions } from '../../src/agent-session/Sessions';
import { InMemorySessionStore } from '../../src/agent-session/store/InMemorySessionStore';
import type { DecisionModel } from '../../src/core/decision/IDecisionModel';
import { decisionWith, execToolCallStream, makeSandbox } from '../orchestration/helpers/execApproval';
import { createSubAgentStream, textReplyStream } from '../orchestration/helpers/helpers';
import { makeAgentSpec, makeTestResolver, TEST_ACTIVE_EXECUTOR_ID } from './testHelpers';

function decisionModelScoring(probability: number): DecisionModel {
  return {
    client: { create: () => Promise.resolve(decisionWith(probability)) },
    properties: { contextLength: 16_000 },
  };
}

function execStream(id: string) {
  return execToolCallStream({ id, arguments: JSON.stringify({ intent: 'List files', command: 'ls' }) });
}

/** Runs a turn where the root thread and then its sub-agent each run one shell command. */
async function runTurn(options: { decisionModel?: DecisionModel; execApprovalMinConfidence?: number }) {
  const sessions = new Sessions({ sessionStore: new InMemorySessionStore() });
  const session = await sessions.create({
    tenant_id: 'tenant-1',
    session_id: 's1',
    created_by_subject: { subject_id: 'user-1', subject_type: 'user', subject_display_name: 'user-1' },
    agent: {
      type: 'inline',
      spec: makeAgentSpec({ config: { sandbox: { enabled: true }, dynamic_sub_agents: { enabled: true } } }),
    },
    external_id: null,
  });
  const llmCreate = jest
    .fn()
    .mockImplementationOnce(() => execStream('call-root'))
    .mockImplementationOnce(() => createSubAgentStream())
    .mockImplementationOnce(() => execStream('call-child'))
    .mockImplementation(() => textReplyStream('done'));
  const abortController = new AbortController();
  const turn = await session.createTurn({
    turn_id: 'turn-exec-approval',
    active_executor_id: TEST_ACTIVE_EXECUTOR_ID,
    input: [{ type: EventType.USER_MESSAGE, content: 'list files' }],
    previous_turn_id: 'none',
    user_input_policy: undefined,
    abortController,
    resolver: makeTestResolver({ ...options, sandbox: makeSandbox(), llmCreate }),
  });

  const reviews: unknown[] = [];
  const responses: unknown[] = [];
  for await (const event of turn.stream()) {
    if (event.type === EventType.TOOL_AUTO_APPROVAL_REVIEW) {
      reviews.push({ tool_call_id: event.tool_call_id, ...event.review });
    } else if (event.type === EventType.TOOL_RESPONSE) {
      responses.push(event.tool_call_id);
    } else if (event.type === EventType.TOOL_APPROVAL_REQUIRED) {
      abortController.abort();
    }
  }
  return { reviews, responses };
}

describe('exec approval from the turn decision model', () => {
  it('reviews shell commands on the root thread and its sub-agents', async () => {
    const { reviews } = await runTurn({ decisionModel: decisionModelScoring(0.9) });
    expect(reviews).toEqual([
      { tool_call_id: 'call-root', decision: 'allow', confidence: 0.9 },
      { tool_call_id: 'call-child', decision: 'allow', confidence: 0.9 },
    ]);
  });

  it('asks for approval below the configured confidence', async () => {
    const { reviews, responses } = await runTurn({
      decisionModel: decisionModelScoring(0.9),
      execApprovalMinConfidence: 0.95,
    });
    expect(reviews).toEqual([{ tool_call_id: 'call-root', decision: 'ask_for_approval', confidence: 0.9 }]);
    expect(responses).toEqual([]);
  });

  it('runs shell commands unreviewed without a decision model', async () => {
    const { reviews, responses } = await runTurn({});
    expect(reviews).toEqual([]);
    expect(responses).toEqual(expect.arrayContaining(['call-root', 'call-child']));
  });
});
