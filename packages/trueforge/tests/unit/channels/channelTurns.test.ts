import {
  AgentSpecSchema,
  EventType,
  Sessions,
  TurnDoneEventSchema,
  type TurnStreamingEvent,
} from '@truefoundry/trueforge-core/agent-session';
import { createLogger } from 'winston';
import { beginTurnExecution } from '../../../src/apis/turns';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import {
  channelTurnEventHandler,
  channelTurnSubject,
  startChannelTurn,
  type ChannelTurnClient,
} from '../../../src/channels/channelTurns';
import { EmptyCapabilitiesStore } from '../../../src/db/capabilitiesStore';
import type { ChannelSubscriptionRecord } from '../../../src/db/channelStore';
import { McpServerWithAuthStore } from '../../../src/db/McpServerWithAuthStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteSkillStore } from '../../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteOAuthTokenStore } from '../../../src/db/sqlite/token-store/SqliteOAuthTokenStore';
import { SqliteWebSearchProviderStore } from '../../../src/db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore';
import { ActiveTurnRegistry } from '../../../src/runtime/activeTurns';
import { EventSubscriptionRegistry } from '../../../src/runtime/event-subscription/index.js';
import { noModelRouting } from '../modelRoutingHelpers';

jest.mock('../../../src/apis/turns', () => {
  const actual = jest.requireActual<typeof import('../../../src/apis/turns')>('../../../src/apis/turns');
  return { ...actual, beginTurnExecution: jest.fn() };
});

const mockedBegin = jest.mocked(beginTurnExecution);

const THREAD_REF = 'slack:T0TEAM:C0ENG:1765371234.000100';
const MESSAGE_ID = '1765371300.000100';
const FAILED_NOTICE = 'Something went wrong. Please try again in a moment.';
const LOGGER = createLogger({ silent: true });
/** The turn engine is not under test: it stops each turn right after the session is chosen. */
const TURN_ENGINE_STOPPED = 'turn engine not under test';

async function setup() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const agentStore = new SqliteAgentStore(db);
  const agent = await agentStore.createAgent({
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
  const sessionStore = new SqliteSessionStore(db);
  const sessions = new Sessions({ sessionStore });
  const logger = createLogger({ silent: true });
  const execution = {
    activeTurns: new ActiveTurnRegistry({ logger }),
    resolveModelRouting: noModelRouting,
    eventSubscriptions: new EventSubscriptionRegistry<TurnStreamingEvent>(undefined),
    logger,
    agentStore,
    modelProviderStore: new SqliteModelProviderStore(db),
    mcpServerStore: new McpServerWithAuthStore({
      store: new SqliteMcpServerStore(db),
      tokenStore: new SqliteOAuthTokenStore(db),
      clientName: 'test-client',
    }),
    sandboxProviderStore: new SqliteSandboxProviderStore(db),
    sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
    webSearchProviderStore: new SqliteWebSearchProviderStore(db),
    configurationStore: new SqliteConfigurationStore(db),
    skillStore: new SqliteSkillStore(db),
    capabilitiesStore: new EmptyCapabilitiesStore(),
    memory: undefined,
    sessionStore,
  };
  const subscriptionKey = { tenant_id: channel.tenant_id, channel_id: channel.id, thread_ref: THREAD_REF };
  /** Starts a turn and returns the id of the session it started on. */
  const startWith = async (
    subscription: ChannelSubscriptionRecord | undefined,
    { client = fakeClient().client }: { client?: ChannelTurnClient } = {},
  ) => {
    await expect(
      startChannelTurn({
        channel,
        agent,
        threadRef: THREAD_REF,
        subscription,
        content: 'hary - why is the deploy failing?',
        client,
        messageId: MESSAGE_ID,
        mustAnswer: true,
        sessions,
        channelStore,
        execution,
      }),
    ).rejects.toThrow(TURN_ENGINE_STOPPED);
    const session = mockedBegin.mock.lastCall?.[0].session;
    if (session === undefined) {
      throw new Error('No turn was started');
    }
    return session.session_id;
  };
  const start = async (options: { client?: ChannelTurnClient } = {}) =>
    startWith(await channelStore.getChannelSubscription(subscriptionKey), options);
  return { agent, channel, channelStore, sessions, subscriptionKey, start, startWith };
}

function fakeClient({ posted = false }: { posted?: boolean } = {}) {
  const postInThread = jest.fn((_input: { thread_ref: string; markdown: string }) => Promise.resolve());
  const client: ChannelTurnClient = {
    name: 'slack',
    postInThread,
    postedIn: () => posted,
    react: () => Promise.resolve(),
    setStatus: () => Promise.resolve(),
    fetchThread: () => Promise.resolve({ messages: [] }),
  };
  return { client, postInThread };
}

function turnDone(state: Record<string, unknown>) {
  return TurnDoneEventSchema.parse({
    type: EventType.TURN_DONE,
    id: '01KTURNDONE',
    created_at: '2026-12-17T10:00:00.000Z',
    thread_id: null,
    state: { completed_at: '2026-12-17T10:00:00.000Z', ...state },
  });
}

const doneWithAnswer = turnDone({
  status: 'done',
  output: {
    type: EventType.MODEL_MESSAGE,
    id: '01KMODELMESSAGE',
    thread_id: 'main',
    created_at: '2026-12-17T10:00:00.000Z',
    content: [{ type: 'text', text: 'The 2pm deploy failed on migrations.' }],
  },
  required_actions: [],
});

/** Feeds a turn's end to the channel's event handler and lets the posts it triggers settle. */
async function endTurn({
  event,
  client,
  mustAnswer = true,
}: {
  event: TurnStreamingEvent;
  client: ChannelTurnClient;
  mustAnswer?: boolean;
}) {
  const onEvent = channelTurnEventHandler({ mustAnswer, client, threadRef: THREAD_REF, logger: LOGGER });
  await onEvent(event);
  await new Promise(resolve => setImmediate(resolve));
}

beforeEach(() => {
  mockedBegin.mockReset();
  mockedBegin.mockRejectedValue(new Error(TURN_ENGINE_STOPPED));
});

describe('startChannelTurn', () => {
  it('starts a new thread on a session owned by the agent and subscribes to the thread', async () => {
    const { agent, channel, channelStore, sessions, subscriptionKey, start } = await setup();

    const sessionId = await start();

    const session = await sessions.get({ tenant_id: channel.tenant_id, session_id: sessionId });
    expect(session?.record).toMatchObject({
      external_id: null,
      created_by_subject: channelTurnSubject(agent),
      agent: { type: 'reference', id: agent.id, name: agent.name },
      source: null,
      metadata: { 'tfg.source': 'channel' },
    });
    expect(await channelStore.getChannelSubscription(subscriptionKey)).toMatchObject({ session_id: sessionId });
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
    expect(second).toBe(first);
  });

  it('continues the session that subscribed first when another first message raced it', async () => {
    const { start, startWith } = await setup();
    const first = await start();
    const raced = await startWith(undefined);
    expect(raced).toBe(first);
  });

  it('gives the turn channel tools for the message it answers', async () => {
    const { start } = await setup();
    const { client } = fakeClient();
    await start({ client });
    expect(mockedBegin.mock.lastCall?.[0].deps.channelContext).toEqual({
      channels: [client],
      origin: { channel: client, thread_ref: THREAD_REF, message_id: MESSAGE_ID },
    });
  });

  it('tells a mention when its turn cannot start', async () => {
    const { start } = await setup();
    const { client, postInThread } = fakeClient();
    await start({ client });
    expect(postInThread).toHaveBeenCalledWith({ thread_ref: THREAD_REF, markdown: FAILED_NOTICE });
  });
});

describe('channelTurnEventHandler', () => {
  it('posts the final answer when a mention gets no reply from the agent', async () => {
    const { client, postInThread } = fakeClient();
    await endTurn({ event: doneWithAnswer, client });
    expect(postInThread).toHaveBeenCalledWith({
      thread_ref: THREAD_REF,
      markdown: 'The 2pm deploy failed on migrations.',
    });
  });

  it('tells a mention when its turn fails', async () => {
    const { client, postInThread } = fakeClient();
    await endTurn({ event: turnDone({ status: 'error', message: 'model unavailable' }), client });
    expect(postInThread).toHaveBeenCalledWith({ thread_ref: THREAD_REF, markdown: FAILED_NOTICE });
  });

  it('posts nothing more once the agent replied, for a cancelled turn, or in a subscribed thread', async () => {
    const replied = fakeClient({ posted: true });
    await endTurn({ event: doneWithAnswer, client: replied.client });
    expect(replied.postInThread).not.toHaveBeenCalled();

    const cancelled = fakeClient();
    await endTurn({
      event: turnDone({ status: 'cancelled', reason: 'cancelled-for-next-turn' }),
      client: cancelled.client,
    });
    expect(cancelled.postInThread).not.toHaveBeenCalled();

    const threadReply = fakeClient();
    await endTurn({ event: doneWithAnswer, client: threadReply.client, mustAnswer: false });
    await endTurn({
      event: turnDone({ status: 'error', message: 'model unavailable' }),
      client: threadReply.client,
      mustAnswer: false,
    });
    expect(threadReply.postInThread).not.toHaveBeenCalled();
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
