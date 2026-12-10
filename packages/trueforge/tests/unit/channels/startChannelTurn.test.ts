import { parseSlackWebhookBody } from '@chat-adapter/slack/webhook';
import { AgentSpecSchema, Sessions } from '@truefoundry/trueforge-core/agent-session';
import { createLogger } from 'winston';
import { startTurnInProcess, type BeginTurnExecutionDeps } from '../../../src/apis/turns';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { KeyedMutex } from '../../../src/channels/keyedMutex';
import type { SlackInboundMessage } from '../../../src/channels/slack/gate';
import { postSlackThreadMessage } from '../../../src/channels/slack/slackApi';
import { startChannelTurn } from '../../../src/channels/startChannelTurn';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteTriggerStore } from '../../../src/db/sqlite/trigger-store/SqliteTriggerStore';

jest.mock('../../../src/apis/turns', () => {
  const actual = jest.requireActual<typeof import('../../../src/apis/turns')>('../../../src/apis/turns');
  return { ...actual, startTurnInProcess: jest.fn() };
});
jest.mock('../../../src/channels/slack/slackApi', () => {
  const actual = jest.requireActual<typeof import('../../../src/channels/slack/slackApi')>(
    '../../../src/channels/slack/slackApi',
  );
  return { ...actual, postSlackThreadMessage: jest.fn().mockResolvedValue(undefined) };
});

const mockedStartTurn = startTurnInProcess as jest.MockedFunction<typeof startTurnInProcess>;
const mockedPost = postSlackThreadMessage as jest.MockedFunction<typeof postSlackThreadMessage>;

const THREAD_REF = 'slack:T0TEAM:C0ENG:1765371234.000100';
// Execution deps are opaque here: startTurnInProcess is mocked.
const EXECUTION = {} as BeginTurnExecutionDeps<never>;

function mentionMessage(text: string): SlackInboundMessage {
  const payload = parseSlackWebhookBody(
    JSON.stringify({
      type: 'event_callback',
      api_app_id: 'A0APP',
      team_id: 'T0TEAM',
      event_id: 'Ev0001',
      event: { type: 'app_mention', user: 'U0HEER', text, ts: '1765371234.000100', channel: 'C0ENG' },
    }),
    { contentType: 'application/json' },
  );
  if (payload.kind !== 'app_mention') {
    throw new Error('expected app_mention');
  }
  return payload;
}

async function setup() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const agentStore = new SqliteAgentStore(db);
  const agent = await agentStore.createAgent({
    tenant_id: 'default',
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
    name: 'support',
    description: 'Test agent.',
    manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
    external_id: null,
  });
  const triggerStore = new SqliteTriggerStore(db);
  const trigger = await triggerStore.createTrigger({
    tenant_id: 'default',
    agent_id: agent.id,
    agent_name: agent.name,
    name: 'slack',
    manifest: {
      type: 'slack',
      app_id: 'A0APP',
      signing_secret: 'signing-secret',
      bot_token: 'xoxb-bot-token',
      respond_to: 'mention_and_dm',
      continue_threads: true,
      status: 'active',
      bot_user_id: 'U0BOT',
      team_id: 'T0TEAM',
    },
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
  });
  const sessions = new Sessions({ sessionStore: new SqliteSessionStore(db) });
  const deps = { sessions, triggerStore, logger: createLogger({ silent: true }), threadLocks: new KeyedMutex() };
  mockedStartTurn.mockReset();
  mockedStartTurn.mockImplementation(params =>
    Promise.resolve({ id: `turn-for-${params.session.session_id}` } as never),
  );
  mockedPost.mockClear();
  return { agent, trigger, triggerStore, sessions, deps };
}

describe('startChannelTurn', () => {
  it('creates a bot-owned session for a new thread, maps the thread, and starts a turn on it', async () => {
    const { agent, trigger, triggerStore, deps } = await setup();

    await startChannelTurn({
      request: { trigger, agent, message: mentionMessage('<@U0BOT> why did latency go up?'), threadRef: THREAD_REF },
      execution: EXECUTION,
      deps,
    });

    const mapped = await triggerStore.getChannelThread({ trigger_id: trigger.id, thread_ref: THREAD_REF });
    expect(mapped).toBeDefined();
    const params = mockedStartTurn.mock.calls[0]?.[0];
    expect(params?.session.session_id).toBe(mapped?.session_id);
    expect(params?.session.record).toMatchObject({
      created_by_subject: { subject_id: trigger.id, subject_type: 'agent_channel' },
      source: { type: 'trigger', id: trigger.id, thread_ref: THREAD_REF },
      metadata: { 'tfg.source': 'slack' },
    });
    expect(params?.previous_turn_id).toBeUndefined();
    expect(params?.input).toEqual([{ type: 'user.message', content: 'why did latency go up?\n\n— <@U0HEER>' }]);
  });

  it('continues the mapped session for later messages in the thread', async () => {
    const { agent, trigger, deps } = await setup();
    const request = { trigger, agent, message: mentionMessage('<@U0BOT> first'), threadRef: THREAD_REF };

    await startChannelTurn({ request, execution: EXECUTION, deps });
    await startChannelTurn({
      request: { ...request, message: mentionMessage('<@U0BOT> second') },
      execution: EXECUTION,
      deps,
    });

    const [first, second] = mockedStartTurn.mock.calls.map(([params]) => params.session.session_id);
    expect(second).toBe(first);
  });

  it('posts a notice in the thread when the turn cannot start', async () => {
    const { agent, trigger, deps } = await setup();
    mockedStartTurn.mockRejectedValueOnce(new Error('Unknown model'));

    await startChannelTurn({
      request: { trigger, agent, message: mentionMessage('<@U0BOT> hi'), threadRef: THREAD_REF },
      execution: EXECUTION,
      deps,
    });

    expect(mockedPost).toHaveBeenCalledWith(
      expect.objectContaining({ botToken: 'xoxb-bot-token', channel: 'C0ENG', threadTs: '1765371234.000100' }),
    );
  });
});
