import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { createHmac } from 'node:crypto';
import { createLogger } from 'winston';
import { createSlackWebhookRouter } from '../../../src/apis/webhook';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';

const APP_ID = 'A0SLACKAPP';
const SIGNING_SECRET = 'test-signing-secret';

function eventCallback(appId = APP_ID) {
  return {
    type: 'event_callback',
    api_app_id: appId,
    team_id: 'T0TEAM',
    authorizations: [{ user_id: 'U0BOT', is_bot: true }],
    event: { type: 'app_mention', channel: 'C0ENG', user: 'U0HUMAN', ts: '1765371234.000100', text: '<@U0BOT> hi' },
  };
}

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
      signing_secret: SIGNING_SECRET,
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

const CLASSIFIED = 'Slack webhook: message classified';

describe('slack webhook', () => {
  it('echoes the url_verification challenge', async () => {
    const { router } = await setup();
    const response = await router.request('/', signedPost({ body: { type: 'url_verification', challenge: 'c-123' } }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ challenge: 'c-123' });
  });

  it('classifies a signed event for a known app', async () => {
    const { router, channel, info } = await setup();
    const response = await router.request('/', signedPost({ body: eventCallback() }));
    expect(response.status).toBe(200);
    expect(info).toHaveBeenCalledWith(
      CLASSIFIED,
      expect.objectContaining({
        channel_id: channel.id,
        message_id: '1765371234.000100',
        thread_id: 'slack:C0ENG:1765371234.000100',
        action: 'respond',
        reason: 'mention',
      }),
    );
  });

  it('rejects a request not signed with the channel signing secret, even for a paused channel', async () => {
    const active = await setup();
    const response = await active.router.request('/', signedPost({ body: eventCallback(), secret: 'wrong-secret' }));
    expect(response.status).toBe(401);
    expect(active.info).not.toHaveBeenCalledWith(CLASSIFIED, expect.anything());

    const paused = await setup({ status: 'paused' });
    const unsigned = await paused.router.request('/', signedPost({ body: eventCallback(), secret: 'wrong-secret' }));
    expect(unsigned.status).toBe(401);
    expect(paused.info).not.toHaveBeenCalledWith('Slack webhook: channel paused', expect.anything());
  });

  it('handles a timed-out retry like a new delivery', async () => {
    const { router, info } = await setup();
    const retry = signedPost({
      body: eventCallback(),
      headers: { 'x-slack-retry-num': '1', 'x-slack-retry-reason': 'http_timeout' },
    });
    expect((await router.request('/', retry)).status).toBe(200);
    expect(info).toHaveBeenCalledWith(CLASSIFIED, expect.objectContaining({ action: 'respond' }));
  });

  it('acknowledges unknown apps, paused channels and app-less payloads without handling them', async () => {
    const active = await setup();
    expect((await active.router.request('/', signedPost({ body: eventCallback('A0UNKNOWN') }))).status).toBe(200);
    expect((await active.router.request('/', signedPost({ body: { type: 'app_rate_limited' } }))).status).toBe(200);
    expect(active.info).not.toHaveBeenCalledWith(CLASSIFIED, expect.anything());

    const paused = await setup({ status: 'paused' });
    expect((await paused.router.request('/', signedPost({ body: eventCallback() }))).status).toBe(200);
    expect(paused.info).not.toHaveBeenCalledWith(CLASSIFIED, expect.anything());
  });

  it('rejects a body that is not a Slack JSON payload', async () => {
    const { router } = await setup();
    expect((await router.request('/', signedPost({ body: 'not json' }))).status).toBe(400);
  });
});
