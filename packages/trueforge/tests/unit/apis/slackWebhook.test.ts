import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { createHmac } from 'node:crypto';
import { createLogger } from 'winston';
import { createSlackWebhookRouter } from '../../../src/apis/slackWebhook';
import { createdBySubjectFromRequestContext, STANDALONE_REQUEST_CONTEXT } from '../../../src/auth/identity';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteTriggerStore } from '../../../src/db/sqlite/trigger-store/SqliteTriggerStore';

const APP_ID = 'A0SLACKAPP';
const SIGNING_SECRET = 'slack-signing-secret';
const EVENTS_PATH = '/events';

function signedInit({ body, secret = SIGNING_SECRET }: { body: unknown; secret?: string }): RequestInit {
  const raw = JSON.stringify(body);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${raw}`).digest('hex')}`;
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-slack-request-timestamp': timestamp,
      'x-slack-signature': signature,
    },
    body: raw,
  };
}

function mentionEvent(appId = APP_ID) {
  return {
    type: 'event_callback',
    api_app_id: appId,
    team_id: 'T0TEAM',
    event_id: 'Ev0001',
    event: {
      type: 'app_mention',
      user: 'U0HUMAN',
      text: '<@U0BOT> why did latency go up?',
      ts: '1765371234.000100',
      channel: 'C0ENG',
    },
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
  const triggerStore = new SqliteTriggerStore(db);
  await triggerStore.createTrigger({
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
      status,
      bot_user_id: 'U0BOT',
      team_id: 'T0TEAM',
    },
    created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
  });
  const logger = createLogger({ silent: true });
  const info = jest.spyOn(logger, 'info');
  const router = createSlackWebhookRouter({ triggerStore, logger });
  return { router, info };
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

  it('verifies the signature with the matched trigger and classifies the event', async () => {
    const { router, info } = await setup();
    const response = await router.request(EVENTS_PATH, signedInit({ body: mentionEvent() }));
    expect(response.status).toBe(200);
    expect(info).toHaveBeenCalledWith(
      'Slack webhook: event classified',
      expect.objectContaining({
        event_id: 'Ev0001',
        action: 'respond',
        reason: 'mention',
        thread_ref: 'slack:T0TEAM:C0ENG:1765371234.000100',
      }),
    );
  });

  it('returns 401 for a bad signature', async () => {
    const { router } = await setup();
    const response = await router.request(EVENTS_PATH, signedInit({ body: mentionEvent(), secret: 'wrong-secret' }));
    expect(response.status).toBe(401);
  });

  it('acknowledges events for unknown apps, paused triggers and unsupported payloads without acting', async () => {
    const unknown = await setup();
    expect((await unknown.router.request(EVENTS_PATH, signedInit({ body: mentionEvent('A0UNKNOWN') }))).status).toBe(
      200,
    );
    expect((await unknown.router.request(EVENTS_PATH, signedInit({ body: { type: 'app_rate_limited' } }))).status).toBe(
      200,
    );

    const paused = await setup({ status: 'paused' });
    expect((await paused.router.request(EVENTS_PATH, signedInit({ body: mentionEvent() }))).status).toBe(200);
    expect(paused.info).not.toHaveBeenCalledWith('Slack webhook: event classified', expect.anything());
  });
});
