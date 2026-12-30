import { AgentSpecSchema, Sessions } from '@truefoundry/trueforge-core/agent-session';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { CHANNEL_USER_INPUT_POLICY, channelTurnSubject, prepareChannelTurn } from '../../../src/channels/channelTurns';
import type { ChannelSubscriptionRecord } from '../../../src/db/channelStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';

const THREAD_REF = 'slack:C0ENG:1765371234.000100';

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
    status: 'active',
    manifest: {
      type: 'slack',
      app_id: 'A0APP',
      signing_secret: 'test-signing-secret',
      bot_token: 'xoxb-test',
      continues_conversation: true,
      self_subscribe: false,
      team_id: 'T0TEAM',
    },
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
  });
  const sessions = new Sessions({ sessionStore: new SqliteSessionStore(db) });
  const subscriptionKey = { tenant_id: channel.tenant_id, channel_id: channel.id, thread_ref: THREAD_REF };
  const prepareWith = (subscription: ChannelSubscriptionRecord | undefined) =>
    prepareChannelTurn({
      channel,
      agent,
      threadRef: THREAD_REF,
      subscription,
      content: 'hary - why is the deploy failing?',
      sessions,
      channelStore,
    });
  const prepare = async () => prepareWith(await channelStore.getChannelSubscription(subscriptionKey));
  return { agent, channel, channelStore, sessions, subscriptionKey, prepare, prepareWith };
}

describe('prepareChannelTurn', () => {
  it('starts a new thread on a session owned by the agent and subscribes to the thread', async () => {
    const { agent, channel, channelStore, sessions, subscriptionKey, prepare } = await setup();

    const turn = await prepare();

    expect(turn).toMatchObject({
      input: [{ type: 'user.message', content: 'hary - why is the deploy failing?' }],
      previous_turn_id: 'auto',
      userRef: agent.id,
      userInputPolicy: CHANNEL_USER_INPUT_POLICY,
    });
    const session = await sessions.get({ tenant_id: channel.tenant_id, session_id: turn.session.session_id });
    expect(session?.record).toMatchObject({
      external_id: null,
      created_by_subject: channelTurnSubject(agent),
      agent: { type: 'reference', id: agent.id, name: agent.name },
      source: null,
      metadata: {},
    });
    expect(await channelStore.getChannelSubscription(subscriptionKey)).toMatchObject({
      session_id: turn.session.session_id,
    });
  });

  it('continues the session a thread is subscribed to', async () => {
    const { prepare } = await setup();
    const first = await prepare();
    const second = await prepare();
    expect(second.session.session_id).toBe(first.session.session_id);
  });

  it('continues the session that subscribed first when another first message raced it', async () => {
    const { prepare, prepareWith } = await setup();
    const first = await prepare();
    const raced = await prepareWith(undefined);
    expect(raced.session.session_id).toBe(first.session.session_id);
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
