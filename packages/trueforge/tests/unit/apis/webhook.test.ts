import { AgentSpecSchema, Sessions, type TurnStreamingEvent } from '@truefoundry/trueforge-core/agent-session';
import type { Context } from 'hono';
import { createHmac } from 'node:crypto';
import { createLogger } from 'winston';
import { startTurnInProcess } from '../../../src/apis/turns';
import { createSlackWebhookRouter } from '../../../src/apis/webhook';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { CHANNEL_USER_INPUT_POLICY } from '../../../src/channels/channelTurns';
import { slackUserName } from '../../../src/channels/slack/api';
import configuration from '../../../src/config';
import type { AgentRecord } from '../../../src/db/agentStore';
import { McpServerWithAuthStore } from '../../../src/db/McpServerWithAuthStore';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { PlainSecretStore, type ISecretStore } from '../../../src/db/secretStore';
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
jest.mock('../../../src/channels/slack/api', () => {
  const actual = jest.requireActual<typeof import('../../../src/channels/slack/api')>(
    '../../../src/channels/slack/api',
  );
  return { ...actual, slackUserName: jest.fn() };
});

const mockedStartTurn = jest.mocked(startTurnInProcess);
const mockedSlackUserName = jest.mocked(slackUserName);

/** The turn engine is not under test: each turn stops right after it is prepared. */
const TURN_ENGINE_STOPPED = 'turn engine not under test';
/** Event-loop turns to wait after answering, for the webhook to prepare and start its turn. */
const BACKGROUND_TICKS = 10;

const APP_ID = 'A0SLACKAPP';
const SIGNING_SECRET = 'test-signing-secret';
const THREAD_TS = '1765371234.000100';
const THREAD_REF = `slack:C0ENG:${THREAD_TS}`;

function eventCallback({
  appId = APP_ID,
  teamId = 'T0TEAM',
  event = {},
}: {
  appId?: string;
  teamId?: string;
  event?: Record<string, unknown>;
} = {}) {
  return {
    type: 'event_callback',
    api_app_id: appId,
    team_id: teamId,
    authorizations: [{ user_id: 'U0BOT', is_bot: true }],
    event: { type: 'app_mention', channel: 'C0ENG', user: 'U0HUMAN', ts: THREAD_TS, text: '<@U0BOT> hi', ...event },
  };
}

const threadReply = {
  type: 'message',
  channel_type: 'channel',
  ts: '1765371300.000100',
  thread_ts: THREAD_TS,
  text: 'and then?',
};

/** A POST signed the way Slack signs it; `secret` defaults to the channel's signing secret. */
function signedPost({
  body,
  secret = SIGNING_SECRET,
  headers = {},
}: {
  body: unknown;
  secret?: string;
  headers?: Record<string, string>;
}): RequestInit {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${raw}`).digest('hex')}`;
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-slack-request-timestamp': timestamp,
      'x-slack-signature': signature,
      ...headers,
    },
    body: raw,
  };
}

async function setup({
  status = 'active',
  secretStore = new PlainSecretStore(),
}: { status?: 'active' | 'paused'; secretStore?: ISecretStore } = {}) {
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
    status,
    manifest: {
      type: 'slack',
      app_id: APP_ID,
      team_id: 'T0TEAM',
      signing_secret: SIGNING_SECRET,
      bot_token: 'xoxb-test',
      continues_conversation: true,
      self_subscribe: false,
    },
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
  });
  const sessionStore = new SqliteSessionStore(db);
  const logger = createLogger({ silent: true });
  const info = jest.spyOn(logger, 'info');
  const modelProviderStore = new SqliteModelProviderStore(db);
  const mcpServerStore = new McpServerWithAuthStore({
    store: new SqliteMcpServerStore(db),
    tokenStore: new SqliteOAuthTokenStore(db),
    clientName: 'test-client',
  });
  const resolveModelProviderStore = jest.fn((_input: { c: Context; runAsAgent?: AgentRecord }) => modelProviderStore);
  const router = createSlackWebhookRouter({
    activeTurns: new ActiveTurnRegistry({ logger }),
    agentStore,
    resolveModelRouting: noModelRouting,
    eventSubscriptions: new EventSubscriptionRegistry<TurnStreamingEvent>(undefined),
    logger,
    resolveMcpServerStore: () => mcpServerStore,
    resolveModelProviderStore,
    resolveTurnSkillsStore: () => new SqliteSkillStore(db),
    sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
    sandboxProviderStore: new SqliteSandboxProviderStore(db),
    sessionStore,
    webSearchProviderStore: new SqliteWebSearchProviderStore(db),
    configurationStore: new SqliteConfigurationStore(db),
    channelStore,
    secretStore,
    sessions: new Sessions({ sessionStore }),
  });
  /** Posts to the webhook, then lets the turn it prepares and starts after answering run. */
  const send = async (init: RequestInit) => {
    const response = await router.request('/', init);
    for (let tick = 0; tick < BACKGROUND_TICKS; tick += 1) {
      await new Promise(resolve => setImmediate(resolve));
    }
    return response;
  };
  return { send, agent, channel, channelStore, sessionStore, resolveModelProviderStore, info };
}

const CLASSIFIED = 'Slack webhook: message classified';

const initialChannelsEnabled = configuration.CHANNELS_ENABLED;

beforeEach(() => {
  configuration.CHANNELS_ENABLED = true;
  mockedStartTurn.mockReset();
  mockedStartTurn.mockRejectedValue(new Error(TURN_ENGINE_STOPPED));
  mockedSlackUserName.mockReset();
  mockedSlackUserName.mockResolvedValue('hary');
});

afterAll(() => {
  configuration.CHANNELS_ENABLED = initialChannelsEnabled;
});

describe('slack webhook', () => {
  it('acknowledges with 200 without starting a turn when CHANNELS_ENABLED is false', async () => {
    configuration.CHANNELS_ENABLED = false;
    const { send, info } = await setup();
    const response = await send(signedPost({ body: eventCallback() }));
    expect(response.status).toBe(200);
    expect(mockedStartTurn).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
  });

  it('echoes the url_verification challenge', async () => {
    const { send } = await setup();
    const response = await send(signedPost({ body: { type: 'url_verification', challenge: 'c-123' } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ challenge: 'c-123' });
  });

  it('starts a turn for a mention, running as the agent and naming the speaker', async () => {
    const { send, agent, channel, channelStore, resolveModelProviderStore, info } = await setup();
    const response = await send(signedPost({ body: eventCallback() }));

    expect(response.status).toBe(200);
    expect(info).toHaveBeenCalledWith(
      CLASSIFIED,
      expect.objectContaining({ channel_id: channel.id, thread_ref: THREAD_REF, action: 'respond', reason: 'mention' }),
    );
    expect(mockedSlackUserName).toHaveBeenCalledWith({ botToken: 'xoxb-test', userId: 'U0HUMAN' });
    expect(resolveModelProviderStore).toHaveBeenCalledWith(expect.objectContaining({ runAsAgent: agent }));
    expect(resolveModelProviderStore.mock.calls[0]?.[0].c.get('request_context')?.subject).toEqual({
      id: agent.id,
      type: 'agent',
      display_name: 'support',
    });
    expect(mockedStartTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [
          {
            type: 'user.message',
            content: `[From: hary in a Slack channel, thread ${THREAD_REF}, message ${THREAD_TS}, mentioned you]\n@U0BOT hi`,
          },
        ],
        previous_turn_id: 'auto',
        userRef: agent.id,
        userInputPolicy: CHANNEL_USER_INPUT_POLICY,
      }),
    );
    const sessionId = mockedStartTurn.mock.calls[0]?.[0].session.session_id;
    expect(
      await channelStore.getChannelSubscription({
        tenant_id: channel.tenant_id,
        channel_id: channel.id,
        thread_ref: THREAD_REF,
      }),
    ).toMatchObject({ session_id: sessionId });
  });

  it('names the speaker by user id when Slack cannot look them up', async () => {
    const { send } = await setup();
    mockedSlackUserName.mockRejectedValueOnce(new Error('users.info failed'));
    await send(signedPost({ body: eventCallback() }));
    expect(mockedStartTurn.mock.calls[0]?.[0].input?.[0]?.content).toMatch(/^\[From: U0HUMAN in a Slack channel,/);
  });

  it('continues a subscribed thread on a plain reply and ignores replies elsewhere', async () => {
    const unsubscribed = await setup();
    await unsubscribed.send(signedPost({ body: eventCallback({ event: threadReply }) }));
    expect(mockedStartTurn).not.toHaveBeenCalled();

    const subscribed = await setup();
    await subscribed.sessionStore.createSession({
      tenant_id: subscribed.channel.tenant_id,
      session_id: 'session-1',
      external_id: null,
      agent: { type: 'reference', id: subscribed.agent.id, name: subscribed.agent.name },
      created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
      custom: null,
      metadata: {},
      source: null,
    });
    await subscribed.channelStore.getOrCreateChannelSubscription({
      tenant_id: subscribed.channel.tenant_id,
      channel_id: subscribed.channel.id,
      thread_ref: THREAD_REF,
      session_id: 'session-1',
    });
    await subscribed.send(signedPost({ body: eventCallback({ event: threadReply }) }));
    const started = mockedStartTurn.mock.calls[0]?.[0];
    expect(started?.session.session_id).toBe('session-1');
    expect(started?.input?.[0]?.content).toContain(`message ${threadReply.ts}, thread you follow]`);
  });

  it('rejects a request not signed with the channel signing secret, even for a paused channel', async () => {
    const active = await setup();
    const response = await active.send(signedPost({ body: eventCallback(), secret: 'wrong-secret' }));
    expect(response.status).toBe(401);
    expect(active.info).not.toHaveBeenCalledWith(CLASSIFIED, expect.anything());

    const paused = await setup({ status: 'paused' });
    const unsigned = await paused.send(signedPost({ body: eventCallback(), secret: 'wrong-secret' }));
    expect(unsigned.status).toBe(401);
    expect(paused.info).not.toHaveBeenCalledWith('Slack webhook: channel paused', expect.anything());
    expect(mockedStartTurn).not.toHaveBeenCalled();
  });

  it('asks Slack to retry when the signing secret cannot be read', async () => {
    const secretStore = new PlainSecretStore();
    jest.spyOn(secretStore, 'getSecretValue').mockRejectedValue(new Error('secret store is down'));
    const { send } = await setup({ secretStore });
    const response = await send(signedPost({ body: eventCallback() }));
    expect(response.status).toBe(503);
    expect(mockedStartTurn).not.toHaveBeenCalled();
  });

  it('ignores a signed event from another workspace the app is installed in', async () => {
    const { send, info } = await setup();
    const response = await send(signedPost({ body: eventCallback({ teamId: 'T0OTHER' }) }));
    expect(response.status).toBe(200);
    expect(info).not.toHaveBeenCalledWith(CLASSIFIED, expect.anything());
    expect(mockedStartTurn).not.toHaveBeenCalled();
  });

  it('handles a timed-out retry like a new delivery', async () => {
    const { send } = await setup();
    const retry = signedPost({
      body: eventCallback(),
      headers: { 'x-slack-retry-num': '1', 'x-slack-retry-reason': 'http_timeout' },
    });
    expect((await send(retry)).status).toBe(200);
    expect(mockedStartTurn).toHaveBeenCalledTimes(1);
  });

  it('acknowledges unknown apps, paused channels and app-less payloads without handling them', async () => {
    const active = await setup();
    expect((await active.send(signedPost({ body: eventCallback({ appId: 'A0UNKNOWN' }) }))).status).toBe(200);
    expect((await active.send(signedPost({ body: { type: 'app_rate_limited' } }))).status).toBe(200);
    expect(active.info).not.toHaveBeenCalledWith(CLASSIFIED, expect.anything());

    const paused = await setup({ status: 'paused' });
    expect((await paused.send(signedPost({ body: eventCallback() }))).status).toBe(200);
    expect(paused.info).not.toHaveBeenCalledWith(CLASSIFIED, expect.anything());
    expect(mockedStartTurn).not.toHaveBeenCalled();
  });

  it('acknowledges a turn that could not start', async () => {
    const { send } = await setup();
    mockedStartTurn.mockRejectedValueOnce(new Error('boom'));
    expect((await send(signedPost({ body: eventCallback() }))).status).toBe(200);
  });

  it('rejects a body that is not a Slack JSON payload', async () => {
    const { send } = await setup();
    expect((await send(signedPost({ body: 'not json' }))).status).toBe(400);
  });
});
