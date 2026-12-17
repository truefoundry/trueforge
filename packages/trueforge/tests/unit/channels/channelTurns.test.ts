import { AgentSpecSchema, Sessions } from '@truefoundry/trueforge-core/agent-session';
import { beginTurnExecution, drainTurnEvents, type BeginTurnExecutionDeps } from '../../../src/apis/turns';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { channelTurnSubject, startChannelTurn } from '../../../src/channels/channelTurns';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';

jest.mock('../../../src/apis/turns', () => {
  const actual = jest.requireActual<typeof import('../../../src/apis/turns')>('../../../src/apis/turns');
  return { ...actual, beginTurnExecution: jest.fn(), drainTurnEvents: jest.fn() };
});

const mockedBegin = jest.mocked(beginTurnExecution);
const mockedDrain = jest.mocked(drainTurnEvents);

const THREAD_REF = 'slack:T0TEAM:C0ENG:1765371234.000100';
/** The turn engine is mocked, so its deps are never read. */
const EXECUTION = {} as BeginTurnExecutionDeps<never>;

async function setup() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const agent = await new SqliteAgentStore(db).createAgent({
    tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
    name: 'support',
    description: 'Test agent.',
    manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
    external_id: null,
  });
  const channelStore = new SqliteChannelStore(db);
  const channel = await channelStore.createChannel({
    tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
    agent_id: agent.id,
    agent_name: agent.name,
    manifest: {
      type: 'slack',
      app_id: 'A0APP',
      signing_secret: 'test-signing-secret',
      bot_token: 'xoxb-test',
      continues_conversation: true,
      status: 'active',
      team_id: 'T0TEAM',
    },
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
  });
  const sessions = new Sessions({ sessionStore: new SqliteSessionStore(db) });
  const subscriptionKey = { tenant_id: channel.tenant_id, channel_id: channel.id, thread_ref: THREAD_REF };
  const startWith = (subscription: Awaited<ReturnType<typeof channelStore.getChannelSubscription>>) =>
    startChannelTurn({
      channel,
      agent,
      threadRef: THREAD_REF,
      subscription,
      content: 'hary - why is the deploy failing?',
      sessions,
      channelStore,
      execution: EXECUTION,
    });
  const start = async () => startWith(await channelStore.getChannelSubscription(subscriptionKey));
  return { agent, channel, channelStore, sessions, subscriptionKey, start, startWith };
}

beforeEach(() => {
  mockedBegin.mockReset();
  mockedDrain.mockReset();
  mockedBegin.mockImplementation(params =>
    Promise.resolve({
      turn: { id: `turn-for-${params.session.session_id}` },
      drainInput: {},
    } as unknown as Awaited<ReturnType<typeof beginTurnExecution>>),
  );
  mockedDrain.mockResolvedValue(undefined);
});

describe('startChannelTurn', () => {
  it('starts a new thread on a session owned by the agent and subscribes to the thread', async () => {
    const { agent, channel, channelStore, sessions, subscriptionKey, start } = await setup();

    const started = await start();

    const session = await sessions.get({ tenant_id: channel.tenant_id, session_id: started.session_id });
    expect(session?.record).toMatchObject({
      external_id: null,
      created_by_subject: channelTurnSubject(agent),
      agent: { type: 'reference', id: agent.id, name: agent.name },
      source: null,
      metadata: { 'tfg.source': 'channel' },
    });
    expect(await channelStore.getChannelSubscription(subscriptionKey)).toMatchObject({
      session_id: started.session_id,
    });
    expect(mockedBegin).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [{ type: 'user.message', content: 'hary - why is the deploy failing?' }],
        previous_turn_id: 'auto',
        userRef: agent.id,
      }),
    );
  });

  it('continues the session a thread is subscribed to', async () => {
    const { start } = await setup();
    const first = await start();
    const second = await start();
    expect(second.session_id).toBe(first.session_id);
  });

  it('continues the session that subscribed first when another message raced it', async () => {
    const { start, startWith } = await setup();
    const first = await start();
    const raced = await startWith(undefined);
    expect(raced.session_id).toBe(first.session_id);
  });
});

describe('channelTurnSubject', () => {
  it('is the agent, by its TrueFoundry id when it has one', async () => {
    const { agent } = await setup();
    expect(channelTurnSubject(agent)).toEqual({
      subject_id: agent.id,
      subject_type: 'agent',
      subject_display_name: 'support',
    });
    expect(channelTurnSubject({ ...agent, external_id: 'tf-agent-1' }).subject_id).toBe('tf-agent-1');
  });
});
