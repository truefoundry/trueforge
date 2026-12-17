import { AgentSpecSchema, Sessions, type TurnStreamingEvent } from '@truefoundry/trueforge-core/agent-session';
import type { IChannelAdapter } from '@truefoundry/trueforge-core/core';
import { createLogger } from 'winston';
import { startTurnInProcess } from '../../../src/apis/turns';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { channelTurnSubject, startChannelTurn } from '../../../src/channels/channelTurns';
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
  return { ...actual, startTurnInProcess: jest.fn() };
});

const mockedStart = jest.mocked(startTurnInProcess);

const THREAD_REF = 'slack:C0ENG:1765371234.000100';
const MESSAGE_ID = '1765371300.000100';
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
    channelAdapter: undefined,
    sessionStore,
  };
  const subscriptionKey = { tenant_id: channel.tenant_id, channel_id: channel.id, thread_ref: THREAD_REF };
  /** Starts a turn and returns the id of the session it started on. */
  const startWith = async (
    subscription: ChannelSubscriptionRecord | undefined,
    { adapter = fakeAdapter().adapter }: { adapter?: IChannelAdapter } = {},
  ) => {
    await expect(
      startChannelTurn({
        channel,
        agent,
        threadRef: THREAD_REF,
        subscription,
        content: 'hary - why is the deploy failing?',
        adapter,
        sessions,
        channelStore,
        execution,
      }),
    ).rejects.toThrow(TURN_ENGINE_STOPPED);
    const session = mockedStart.mock.lastCall?.[0].session;
    if (session === undefined) {
      throw new Error('No turn was started');
    }
    return session.session_id;
  };
  const start = async (options: { adapter?: IChannelAdapter } = {}) =>
    startWith(await channelStore.getChannelSubscription(subscriptionKey), options);
  return { agent, channel, channelStore, sessions, subscriptionKey, start, startWith };
}

function fakeAdapter() {
  const reply = jest.fn((_input: { thread_ref: string; markdown: string }) => Promise.resolve());
  const adapter: IChannelAdapter = {
    reply,
    react: () => Promise.resolve(),
    fetchMessages: () => Promise.resolve({ messages: [] }),
  };
  return { adapter, reply };
}

beforeEach(() => {
  mockedStart.mockReset();
  mockedStart.mockRejectedValue(new Error(TURN_ENGINE_STOPPED));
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
    expect(mockedStart).toHaveBeenCalledWith(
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

  it("gives the turn channel tools that act only in the session's subscribed threads", async () => {
    const { start } = await setup();
    const { adapter, reply } = fakeAdapter();
    await start({ adapter });
    const channelAdapter = mockedStart.mock.lastCall?.[0].deps.channelAdapter;
    if (channelAdapter === undefined) {
      throw new Error('expected a channel adapter');
    }

    await channelAdapter.reply({ thread_ref: THREAD_REF, markdown: 'Rolled back.' });
    expect(reply).toHaveBeenCalledWith({ thread_ref: THREAD_REF, markdown: 'Rolled back.' });

    const otherThread = 'slack:C0PAYROLL:1765371999.000100';
    await expect(channelAdapter.reply({ thread_ref: otherThread, markdown: 'hi' })).rejects.toThrow(
      `This conversation does not follow thread ${otherThread}.`,
    );
    await expect(
      channelAdapter.react({ thread_ref: otherThread, message_id: MESSAGE_ID, emoji: 'eyes' }),
    ).rejects.toThrow('does not follow');
    await expect(channelAdapter.fetchMessages({ thread_ref: otherThread, limit: 10 })).rejects.toThrow(
      'does not follow',
    );
    expect(reply).not.toHaveBeenCalledWith(expect.objectContaining({ thread_ref: otherThread }));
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
