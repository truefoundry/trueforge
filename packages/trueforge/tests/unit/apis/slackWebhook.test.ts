import { AgentSpecSchema, Sessions, type TurnStreamingEvent } from '@truefoundry/trueforge-core/agent-session';
import { createHmac } from 'node:crypto';
import { createLogger } from 'winston';
import { createSlackWebhookRouter } from '../../../src/apis/slackWebhook';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { postChannelNotice, startChannelTurn } from '../../../src/channels/startChannelTurn';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteSessionStore } from '../../../src/db/sqlite/session-store/SqliteSessionStore';
import { SqliteTriggerStore } from '../../../src/db/sqlite/trigger-store/SqliteTriggerStore';
import { ActiveTurnRegistry } from '../../../src/runtime/activeTurns';
import { EventSubscriptionRegistry } from '../../../src/runtime/event-subscription';
import { noModelRouting } from '../modelRoutingHelpers';

jest.mock('../../../src/channels/startChannelTurn', () => {
  const actual = jest.requireActual<typeof import('../../../src/channels/startChannelTurn')>(
    '../../../src/channels/startChannelTurn',
  );
  return {
    ...actual,
    startChannelTurn: jest.fn().mockResolvedValue(undefined),
    postChannelNotice: jest.fn().mockResolvedValue(undefined),
  };
});

const mockedStartChannelTurn = startChannelTurn as jest.MockedFunction<typeof startChannelTurn>;
const mockedPostChannelNotice = postChannelNotice as jest.MockedFunction<typeof postChannelNotice>;

const APP_ID = 'A0SLACKAPP';
const SIGNING_SECRET = 'slack-signing-secret';
const EVENTS_PATH = '/events';
const CHANNEL_READY_SPEC = {
  model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
  config: { generative_ui: { enabled: false }, ask_user_questions: { enabled: false } },
};

function signedInit({
  body,
  secret = SIGNING_SECRET,
  headers = {},
}: {
  body: unknown;
  secret?: string;
  headers?: Record<string, string>;
}): RequestInit {
  const raw = JSON.stringify(body);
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

function eventCallback(event: Record<string, unknown>, appId = APP_ID) {
  return { type: 'event_callback', api_app_id: appId, team_id: 'T0TEAM', event_id: 'Ev0001', event };
}

const mention = (appId = APP_ID) =>
  eventCallback(
    {
      type: 'app_mention',
      user: 'U0HUMAN',
      text: '<@U0BOT> why did latency go up?',
      ts: '1765371234.000100',
      channel: 'C0ENG',
    },
    appId,
  );

async function setup({
  status = 'active',
  spec = CHANNEL_READY_SPEC,
}: { status?: 'active' | 'paused'; spec?: unknown } = {}) {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const agentStore = new SqliteAgentStore(db);
  const agent = await agentStore.createAgent({
    tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
    name: 'support',
    description: 'Test agent.',
    manifest: AgentSpecSchema.parse(spec),
    external_id: null,
  });
  const triggerStore = new SqliteTriggerStore(db);
  const trigger = await triggerStore.createTrigger({
    tenant_id: STANDALONE_REQUEST_CONTEXT.tenant_id,
    agent_id: agent.id,
    agent_name: agent.name,
    name: 'slack',
    manifest: {
      type: 'slack',
      app_id: APP_ID,
      signing_secret: SIGNING_SECRET,
      bot_token: 'xoxb-bot-token',
      respond_to: 'mention_and_dm',
      continue_threads: true,
      status,
      bot_user_id: 'U0BOT',
      team_id: 'T0TEAM',
    },
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
  });
  const sessionStore = new SqliteSessionStore(db);
  const logger = createLogger({ silent: true });
  const info = jest.spyOn(logger, 'info');
  const router = createSlackWebhookRouter({
    resolveAgentCapabilities: undefined,
    activeTurns: new ActiveTurnRegistry({ logger }),
    agentStore,
    resolveModelRouting: noModelRouting,
    eventSubscriptions: new EventSubscriptionRegistry<TurnStreamingEvent>(undefined),
    logger,
    resolveMcpServerStore: () => ({}) as never,
    resolveModelProviderStore: () => ({}) as never,
    resolveTurnSkillsStore: () => ({ resolveTurnSkills: async () => [] }),
    sandboxEnvironmentStore: {} as never,
    sandboxProviderStore: {} as never,
    sessions: new Sessions({ sessionStore }),
    sessionStore,
    webSearchProviderStore: {} as never,
    configurationStore: {} as never,
    triggerStore,
  });
  mockedStartChannelTurn.mockClear();
  mockedPostChannelNotice.mockClear();
  return { router, info, trigger, triggerStore, sessionStore };
}

describe('slack webhook', () => {
  it('echoes the url_verification challenge', async () => {
    const { router } = await setup();
    const response = await router.request(
      EVENTS_PATH,
      signedInit({ body: { type: 'url_verification', token: 't', challenge: 'c-123' } }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ challenge: 'c-123' });
  });

  it('starts a turn for a mention, as the trigger bot, keyed by the thread', async () => {
    const { router, trigger } = await setup();
    const response = await router.request(EVENTS_PATH, signedInit({ body: mention() }));
    expect(response.status).toBe(200);
    expect(mockedStartChannelTurn).toHaveBeenCalledTimes(1);
    expect(mockedStartChannelTurn.mock.calls[0]?.[0].request).toMatchObject({
      trigger: { id: trigger.id },
      threadRef: 'slack:T0TEAM:C0ENG:1765371234.000100',
      message: { kind: 'app_mention' },
    });
  });

  it('continues a subscribed thread on a plain reply, and ignores replies elsewhere', async () => {
    const { router, trigger, triggerStore, sessionStore } = await setup();
    const reply = eventCallback({
      type: 'message',
      channel_type: 'channel',
      user: 'U0HUMAN',
      text: 'and the deploy?',
      ts: '1765371300.000100',
      thread_ts: '1765371234.000100',
      channel: 'C0ENG',
    });

    expect((await router.request(EVENTS_PATH, signedInit({ body: reply }))).status).toBe(200);
    expect(mockedStartChannelTurn).not.toHaveBeenCalled();

    await sessionStore.createSession({
      tenant_id: trigger.tenant_id,
      session_id: 'session-1',
      external_id: null,
      agent: { type: 'reference', id: trigger.agent_id, name: trigger.agent_name },
      created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
      custom: null,
      metadata: {},
      source: null,
    });
    await triggerStore.upsertChannelThread({
      trigger_id: trigger.id,
      thread_ref: 'slack:T0TEAM:C0ENG:1765371234.000100',
      session_id: 'session-1',
    });
    expect((await router.request(EVENTS_PATH, signedInit({ body: reply }))).status).toBe(200);
    expect(mockedStartChannelTurn).toHaveBeenCalledTimes(1);
  });

  it('posts a notice instead of starting a turn when the agent cannot run from a channel', async () => {
    const { router } = await setup({ spec: { model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } } });
    expect((await router.request(EVENTS_PATH, signedInit({ body: mention() }))).status).toBe(200);
    expect(mockedStartChannelTurn).not.toHaveBeenCalled();
    expect(mockedPostChannelNotice).toHaveBeenCalledTimes(1);
  });

  it('returns 401 for a bad signature', async () => {
    const { router } = await setup();
    const response = await router.request(EVENTS_PATH, signedInit({ body: mention(), secret: 'wrong-secret' }));
    expect(response.status).toBe(401);
    expect(mockedStartChannelTurn).not.toHaveBeenCalled();
  });

  it('ignores timed-out retries, unknown apps, paused triggers and unsupported payloads', async () => {
    const active = await setup();
    const retry = signedInit({
      body: mention(),
      headers: { 'x-slack-retry-num': '1', 'x-slack-retry-reason': 'http_timeout' },
    });
    expect((await active.router.request(EVENTS_PATH, retry)).status).toBe(200);
    expect((await active.router.request(EVENTS_PATH, signedInit({ body: mention('A0UNKNOWN') }))).status).toBe(200);
    expect((await active.router.request(EVENTS_PATH, signedInit({ body: { type: 'app_rate_limited' } }))).status).toBe(
      200,
    );
    expect(mockedStartChannelTurn).not.toHaveBeenCalled();

    const paused = await setup({ status: 'paused' });
    expect((await paused.router.request(EVENTS_PATH, signedInit({ body: mention() }))).status).toBe(200);
    expect(mockedStartChannelTurn).not.toHaveBeenCalled();
  });
});
