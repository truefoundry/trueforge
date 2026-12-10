import { SlackApiError } from '@chat-adapter/slack/api';
import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { createTriggersRouter } from '../../../src/apis/triggers';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import {
  createdBySubjectFromRequestContext,
  STANDALONE_REQUEST_CONTEXT,
  type RequestContext,
} from '../../../src/auth/identity';
import type { SlackBotIdentity } from '../../../src/channels/slack/slackApi';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteTriggerStore } from '../../../src/db/sqlite/trigger-store/SqliteTriggerStore';
import { toRedactedSecretValue } from '../../../src/utils/secretRedaction';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const TENANT = STANDALONE_REQUEST_CONTEXT.tenant_id;
const APP_ID = 'A0SLACKAPP';
const SIGNING_SECRET = 'slack-signing-secret';
const BOT_TOKEN = 'xoxb-1111-2222-bot-token';
const IDENTITY: SlackBotIdentity = { app_id: APP_ID, bot_user_id: 'U0BOT', team_id: 'T0TEAM' };
const NON_ADMIN: RequestContext = { ...STANDALONE_REQUEST_CONTEXT, roles: [] };

const channelReadySpec = {
  model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
  instructions: 'Be helpful.',
  config: { generative_ui: { enabled: false }, ask_user_questions: { enabled: false } },
};

function slackManifest(overrides: Record<string, unknown> = {}) {
  return {
    type: 'slack',
    app_id: APP_ID,
    signing_secret: SIGNING_SECRET,
    bot_token: BOT_TOKEN,
    ...overrides,
  };
}

function jsonInit({ method, body }: { method: string; body: unknown }): RequestInit {
  return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

type WireTrigger = {
  id: string;
  agent_name: string;
  manifest: { signing_secret: string; bot_token: string; status: string; respond_to: string };
  bot_user_id: string;
  team_id: string;
  webhook_url: string;
};

async function setup({ requestContext = STANDALONE_REQUEST_CONTEXT }: { requestContext?: RequestContext } = {}) {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const agentStore = new SqliteAgentStore(db);
  const triggerStore = new SqliteTriggerStore(db);
  const verifySlackBotToken = jest.fn((_botToken: string) => Promise.resolve(IDENTITY));
  const router = mountWithErrorHandler(
    createTriggersRouter({
      triggerStore,
      resolveAgentStore: () => agentStore,
      verifySlackBotToken,
      withTransaction: callback => db.transaction().execute(callback),
      resolveRequestContext: () => requestContext,
      authorizer: new TrueForgeAuthorizer(),
    }),
  );
  async function seedAgent({ name, spec = channelReadySpec }: { name: string; spec?: unknown }) {
    return agentStore.createAgent({
      tenant_id: TENANT,
      created_by_subject: createdBySubjectFromRequestContext(STANDALONE_REQUEST_CONTEXT),
      name,
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse(spec),
      external_id: null,
    });
  }
  return { router, triggerStore, verifySlackBotToken, seedAgent };
}

describe('triggers router', () => {
  it('creates a Slack trigger with the bot identity from Slack and redacted secrets', async () => {
    const { router, triggerStore, verifySlackBotToken, seedAgent } = await setup();
    await seedAgent({ name: 'support' });

    const response = await router.request(
      '/',
      jsonInit({ method: 'POST', body: { agent_name: 'support', name: 'slack', manifest: slackManifest() } }),
    );

    expect(response.status).toBe(201);
    const { data } = (await response.json()) as { data: WireTrigger };
    expect(verifySlackBotToken).toHaveBeenCalledWith(BOT_TOKEN);
    expect(data).toMatchObject({
      agent_name: 'support',
      bot_user_id: 'U0BOT',
      team_id: 'T0TEAM',
      manifest: {
        signing_secret: toRedactedSecretValue(SIGNING_SECRET),
        bot_token: toRedactedSecretValue(BOT_TOKEN),
        respond_to: 'mention_and_dm',
        status: 'active',
      },
    });
    expect(data.webhook_url.endsWith('/api/v1/channels/slack/events')).toBe(true);
    const stored = await triggerStore.getTriggerByExternalRef({ type: 'slack', external_ref: APP_ID });
    expect(stored?.manifest.bot_token).toBe(BOT_TOKEN);
  });

  it('rejects writes from non-admins', async () => {
    const { router, seedAgent } = await setup({ requestContext: NON_ADMIN });
    await seedAgent({ name: 'support' });
    const response = await router.request(
      '/',
      jsonInit({ method: 'POST', body: { agent_name: 'support', name: 'slack', manifest: slackManifest() } }),
    );
    expect(response.status).toBe(403);
  });

  it('rejects agents that need someone in the TrueForge UI', async () => {
    const { router, verifySlackBotToken, seedAgent } = await setup();
    await seedAgent({
      name: 'chatty',
      spec: {
        model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
        mcp_servers: [{ name: 'github' }],
      },
    });
    const response = await router.request(
      '/',
      jsonInit({ method: 'POST', body: { agent_name: 'chatty', name: 'slack', manifest: slackManifest() } }),
    );
    expect(response.status).toBe(422);
    const { error } = (await response.json()) as { error: { message: string } };
    expect(error.message).toContain('Generative UI');
    expect(error.message).toContain('Ask-user questions');
    expect(error.message).toContain('MCP server "github"');
    expect(verifySlackBotToken).not.toHaveBeenCalled();
  });

  it('rejects a token Slack refuses or that belongs to another app', async () => {
    const { router, verifySlackBotToken, seedAgent } = await setup();
    await seedAgent({ name: 'support' });
    const body = { agent_name: 'support', name: 'slack', manifest: slackManifest() };

    verifySlackBotToken.mockRejectedValueOnce(
      new SlackApiError('Slack auth.test failed: invalid_auth', {
        method: 'auth.test',
        response: { ok: false, error: 'invalid_auth' },
      }),
    );
    expect((await router.request('/', jsonInit({ method: 'POST', body }))).status).toBe(400);

    verifySlackBotToken.mockResolvedValueOnce({ ...IDENTITY, app_id: 'A0OTHER' });
    expect((await router.request('/', jsonInit({ method: 'POST', body }))).status).toBe(400);
  });

  it('allows one trigger per Slack app', async () => {
    const { router, seedAgent } = await setup();
    await seedAgent({ name: 'support' });
    await seedAgent({ name: 'billing' });
    const first = await router.request(
      '/',
      jsonInit({ method: 'POST', body: { agent_name: 'support', name: 'slack', manifest: slackManifest() } }),
    );
    expect(first.status).toBe(201);
    const second = await router.request(
      '/',
      jsonInit({ method: 'POST', body: { agent_name: 'billing', name: 'slack', manifest: slackManifest() } }),
    );
    expect(second.status).toBe(409);
  });

  it('PUT keeps redacted secrets without asking Slack again, and can move the bot to another agent', async () => {
    const { router, triggerStore, verifySlackBotToken, seedAgent } = await setup();
    await seedAgent({ name: 'support' });
    await seedAgent({ name: 'billing' });
    const created = await router.request(
      '/',
      jsonInit({ method: 'POST', body: { agent_name: 'support', name: 'slack', manifest: slackManifest() } }),
    );
    const { data } = (await created.json()) as { data: WireTrigger };
    verifySlackBotToken.mockClear();

    const updated = await router.request(
      `/${data.id}`,
      jsonInit({
        method: 'PUT',
        body: {
          agent_name: 'billing',
          name: 'slack',
          manifest: { ...slackManifest(data.manifest), type: 'slack', app_id: APP_ID, status: 'paused' },
        },
      }),
    );

    expect(updated.status).toBe(200);
    expect(verifySlackBotToken).not.toHaveBeenCalled();
    const stored = await triggerStore.getTrigger({ tenant_id: TENANT, id: data.id });
    expect(stored).toMatchObject({ agent_name: 'billing', status: 'paused' });
    expect(stored?.manifest.signing_secret).toBe(SIGNING_SECRET);
    expect(stored?.manifest.bot_token).toBe(BOT_TOKEN);

    const rotated = await router.request(
      `/${data.id}`,
      jsonInit({
        method: 'PUT',
        body: { agent_name: 'billing', name: 'slack', manifest: slackManifest({ bot_token: 'xoxb-rotated-token' }) },
      }),
    );
    expect(rotated.status).toBe(200);
    expect(verifySlackBotToken).toHaveBeenCalledWith('xoxb-rotated-token');
  });

  it('lists by agent for readers, requires the agent filter for non-admins, and deletes', async () => {
    const { router, seedAgent } = await setup();
    await seedAgent({ name: 'support' });
    const created = await router.request(
      '/',
      jsonInit({ method: 'POST', body: { agent_name: 'support', name: 'slack', manifest: slackManifest() } }),
    );
    const { data } = (await created.json()) as { data: WireTrigger };

    const listed = await router.request('/?agent_name=support');
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as { data: WireTrigger[] }).data.map(trigger => trigger.id)).toEqual([data.id]);

    const nonAdmin = await setup({ requestContext: NON_ADMIN });
    expect((await nonAdmin.router.request('/')).status).toBe(403);

    expect((await router.request(`/${data.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await router.request(`/${data.id}`)).status).toBe(404);
    expect((await router.request(`/${data.id}`, { method: 'DELETE' })).status).toBe(404);
  });
});
