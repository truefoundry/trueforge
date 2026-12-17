import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { createLogger } from 'winston';
import { createSlackWebhookRouter } from '../../../src/apis/webhook';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import type { InboundMessage } from '../../../src/channels/slack/gate';
import { handleSlackWebhook } from '../../../src/channels/slack/slackBot';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';

jest.mock('../../../src/channels/slack/slackBot', () => {
  const actual = jest.requireActual<typeof import('../../../src/channels/slack/slackBot')>(
    '../../../src/channels/slack/slackBot',
  );
  return { ...actual, handleSlackWebhook: jest.fn() };
});

const mockedHandleSlackWebhook = jest.mocked(handleSlackWebhook);

const APP_ID = 'A0SLACKAPP';

const appMention: InboundMessage = {
  route: 'mention',
  isMention: true,
  fromBot: false,
  event: { type: 'app_mention', ts: '1765371234.000100' },
};

function post({ body, headers = {} }: { body: unknown; headers?: Record<string, string> }): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  };
}

function eventCallback(appId = APP_ID) {
  return { type: 'event_callback', api_app_id: appId, team_id: 'T0TEAM', event: { type: 'app_mention' } };
}

async function setup({ status = 'active' }: { status?: 'active' | 'paused' } = {}) {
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
      app_id: APP_ID,
      team_id: 'T0TEAM',
      signing_secret: 'test-signing-secret',
      bot_token: 'xoxb-test',
      continues_conversation: true,
      status,
    },
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
  });
  const logger = createLogger({ silent: true });
  const info = jest.spyOn(logger, 'info');
  const router = createSlackWebhookRouter({ channelStore, logger });
  return { router, channel, info };
}

beforeEach(() => {
  mockedHandleSlackWebhook.mockReset();
  // Stands in for the Chat SDK: acknowledges and delivers one app mention.
  mockedHandleSlackWebhook.mockImplementation(async ({ onMessage }) => {
    await onMessage({
      message: appMention,
      messageId: '1765371234.000100',
      threadId: 'slack:C0ENG:1765371234.000100',
    });
    return new Response(null, { status: 200 });
  });
});

describe('slack webhook', () => {
  it('echoes the url_verification challenge', async () => {
    const { router } = await setup();
    const response = await router.request('/', post({ body: { type: 'url_verification', challenge: 'c-123' } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ challenge: 'c-123' });
    expect(mockedHandleSlackWebhook).not.toHaveBeenCalled();
  });

  it('hands an event for a known app to the Slack bot and classifies its message', async () => {
    const { router, channel, info } = await setup();
    const response = await router.request('/', post({ body: eventCallback() }));
    expect(response.status).toBe(200);
    expect(mockedHandleSlackWebhook).toHaveBeenCalledTimes(1);
    expect(mockedHandleSlackWebhook.mock.calls[0]?.[0].channel.id).toBe(channel.id);
    expect(info).toHaveBeenCalledWith(
      'Slack webhook: message classified',
      expect.objectContaining({ channel_id: channel.id, action: 'respond', reason: 'mention' }),
    );
  });

  it('handles a timed-out retry like a new delivery', async () => {
    const { router } = await setup();
    const retry = post({
      body: eventCallback(),
      headers: { 'x-slack-retry-num': '1', 'x-slack-retry-reason': 'http_timeout' },
    });
    expect((await router.request('/', retry)).status).toBe(200);
    expect(mockedHandleSlackWebhook).toHaveBeenCalledTimes(1);
  });

  it('acknowledges unknown apps, paused channels and app-less payloads without handling them', async () => {
    const active = await setup();
    expect((await active.router.request('/', post({ body: eventCallback('A0UNKNOWN') }))).status).toBe(200);
    expect((await active.router.request('/', post({ body: { type: 'app_rate_limited' } }))).status).toBe(200);

    const paused = await setup({ status: 'paused' });
    expect((await paused.router.request('/', post({ body: eventCallback() }))).status).toBe(200);
    expect(mockedHandleSlackWebhook).not.toHaveBeenCalled();
  });

  it('rejects a body that is not a Slack JSON payload', async () => {
    const { router } = await setup();
    expect((await router.request('/', post({ body: 'not json' }))).status).toBe(400);
  });

  it('answers 500 when the Slack bot fails unexpectedly', async () => {
    const { router } = await setup();
    mockedHandleSlackWebhook.mockRejectedValueOnce(new Error('boom'));
    expect((await router.request('/', post({ body: eventCallback() }))).status).toBe(500);
  });
});
