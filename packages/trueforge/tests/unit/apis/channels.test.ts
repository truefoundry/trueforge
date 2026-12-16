import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { createChannelsRouter } from '../../../src/apis/channels';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import { createdBySubjectFromRequestContext, type RequestContext } from '../../../src/auth/identity';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { toRedactedSecretValue } from '../../../src/utils/secretRedaction';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

const TENANT = 'default';
const APP_ID = 'A0SLACKAPP';
const SIGNING_SECRET = 'test-signing-secret';
const BOT_TOKEN = 'xoxb-test';

const ALICE: RequestContext = {
  tenant_id: TENANT,
  subject: { id: 'alice', type: 'user', display_name: 'alice' },
  roles: [],
  user_credential: null,
};
const BOB: RequestContext = {
  tenant_id: TENANT,
  subject: { id: 'bob', type: 'user', display_name: 'bob' },
  roles: [],
  user_credential: null,
};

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

type WireChannel = {
  id: string;
  agent_name: string;
  manifest: Record<string, unknown> & { signing_secret: string; bot_token: string };
};

async function setup() {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const agentStore = new SqliteAgentStore(db);
  const channelStore = new SqliteChannelStore(db);
  let caller = ALICE;
  const router = mountWithErrorHandler(
    createChannelsRouter({
      channelStore,
      resolveAgentStore: () => agentStore,
      withTransaction: callback => db.transaction().execute(callback),
      resolveRequestContext: () => caller,
      authorizer: new TrueForgeAuthorizer(),
    }),
  );
  async function seedAgent({ name, spec = channelReadySpec }: { name: string; spec?: unknown }) {
    return agentStore.createAgent({
      tenant_id: TENANT,
      created_by_subject: createdBySubjectFromRequestContext(ALICE),
      name,
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse(spec),
      external_id: null,
    });
  }
  async function createChannel(body: Record<string, unknown>): Promise<Response> {
    return router.request('/', jsonInit({ method: 'POST', body }));
  }
  const actAs = (next: RequestContext) => {
    caller = next;
  };
  return { router, agentStore, channelStore, seedAgent, createChannel, actAs };
}

describe('channels router', () => {
  it('creates a Slack channel, storing the manifest as sent and returning secrets redacted', async () => {
    const { channelStore, seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });

    const response = await createChannel({ agent_name: 'support', manifest: slackManifest() });

    expect(response.status).toBe(201);
    const { data } = (await response.json()) as { data: WireChannel };
    expect(Object.keys(data).sort()).toEqual([
      'agent_name',
      'created_at',
      'created_by_subject',
      'id',
      'manifest',
      'updated_at',
    ]);
    expect(data).toMatchObject({ agent_name: 'support' });
    expect(data.manifest).toEqual({
      type: 'slack',
      app_id: APP_ID,
      signing_secret: toRedactedSecretValue(SIGNING_SECRET),
      bot_token: toRedactedSecretValue(BOT_TOKEN),
      status: 'active',
    });
    const stored = await channelStore.getChannel({ tenant_id: TENANT, id: data.id });
    expect(stored?.manifest).toEqual({ ...slackManifest(), status: 'active' });
  });

  it('rejects redacted secrets on create and unknown fields', async () => {
    const { seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });
    const redacted = await createChannel({
      agent_name: 'support',
      manifest: slackManifest({ bot_token: toRedactedSecretValue(BOT_TOKEN) }),
    });
    expect(redacted.status).toBe(400);

    const unknownField = await createChannel({
      agent_name: 'support',
      manifest: slackManifest({ bot_user_id: 'U0BOT' }),
    });
    expect(unknownField.status).toBe(400);
    const named = await createChannel({ agent_name: 'support', name: 'slack', manifest: slackManifest() });
    expect(named.status).toBe(400);
  });

  it('rejects agents that need someone in the TrueForge UI', async () => {
    const { seedAgent, createChannel } = await setup();
    await seedAgent({
      name: 'chatty',
      spec: {
        model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
        mcp_servers: [{ name: 'github' }],
      },
    });
    const response = await createChannel({ agent_name: 'chatty', manifest: slackManifest() });
    expect(response.status).toBe(422);
    const { error } = (await response.json()) as { error: { message: string } };
    expect(error.message).toContain('Generative UI');
    expect(error.message).toContain('Ask-user questions');
    expect(error.message).toContain('MCP server "github"');
  });

  it('allows one channel per Slack app and one Slack channel per agent', async () => {
    const { seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });
    await seedAgent({ name: 'billing' });
    expect((await createChannel({ agent_name: 'support', manifest: slackManifest() })).status).toBe(201);

    const sameApp = await createChannel({ agent_name: 'billing', manifest: slackManifest() });
    expect(sameApp.status).toBe(409);

    const secondSlack = await createChannel({
      agent_name: 'support',
      manifest: slackManifest({ app_id: 'A0SECOND' }),
    });
    expect(secondSlack.status).toBe(409);
    expect(await secondSlack.json()).toEqual({ error: { message: 'Agent already has a slack channel' } });
  });

  it('PUT takes a GET result back unchanged, keeps redacted secrets, and stores a rotated token', async () => {
    const { router, channelStore, seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });
    const created = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    const { data } = (await created.json()) as { data: WireChannel };

    const paused = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { manifest: { ...data.manifest, status: 'paused' } } }),
    );

    expect(paused.status).toBe(200);
    const stored = await channelStore.getChannel({ tenant_id: TENANT, id: data.id });
    expect(stored).toMatchObject({ agent_name: 'support', status: 'paused' });
    expect(stored?.manifest).toMatchObject({ signing_secret: SIGNING_SECRET, bot_token: BOT_TOKEN });

    const rotated = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { manifest: slackManifest({ bot_token: 'xoxb-test-rotated' }) } }),
    );
    expect(rotated.status).toBe(200);
    const afterRotation = await channelStore.getChannel({ tenant_id: TENANT, id: data.id });
    expect(afterRotation?.manifest.bot_token).toBe('xoxb-test-rotated');
  });

  it('PUT re-checks the agent whenever the channel ends up active', async () => {
    const { router, agentStore, seedAgent, createChannel } = await setup();
    const agent = await seedAgent({ name: 'support' });
    const created = await createChannel({ agent_name: 'support', manifest: slackManifest({ status: 'paused' }) });
    const { data } = (await created.json()) as { data: WireChannel };
    await agentStore.updateAgent({
      tenant_id: TENANT,
      id: agent.id,
      manifest: AgentSpecSchema.parse({ ...channelReadySpec, config: { generative_ui: { enabled: true } } }),
    });

    const stillPaused = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { manifest: data.manifest } }),
    );
    expect(stillPaused.status).toBe(200);

    const reactivated = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { manifest: { ...data.manifest, status: 'active' } } }),
    );
    expect(reactivated.status).toBe(422);
    const { error } = (await reactivated.json()) as { error: { message: string } };
    expect(error.message).toContain('Generative UI');
  });

  it('PUT cannot move a channel to another agent', async () => {
    const { router, seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });
    const created = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    const { data } = (await created.json()) as { data: WireChannel };

    const moved = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { agent_name: 'billing', manifest: slackManifest() } }),
    );
    expect(moved.status).toBe(400);
  });

  it('lists the channels of the named agents, gets, and deletes', async () => {
    const { router, seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });
    await seedAgent({ name: 'billing' });
    await seedAgent({ name: 'sales' });
    const support = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    const billing = await createChannel({ agent_name: 'billing', manifest: slackManifest({ app_id: 'A0BILLING' }) });
    const { data } = (await support.json()) as { data: WireChannel };
    const { data: billingChannel } = (await billing.json()) as { data: WireChannel };

    const ids = async (path: string) =>
      ((await (await router.request(path)).json()) as { data: WireChannel[] }).data.map(channel => channel.id);
    expect(await ids('/?agent_names=support')).toEqual([data.id]);
    expect((await ids('/?agent_names=support,billing')).sort()).toEqual([data.id, billingChannel.id].sort());
    expect(await ids('/?agent_names=sales')).toEqual([]);
    expect((await router.request('/')).status).toBe(400);
    const missing = await router.request('/?agent_names=support,missing');
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: { message: 'Agent not found: missing' } });

    expect((await router.request(`/${data.id}`)).status).toBe(200);
    expect((await router.request(`/${data.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await router.request(`/${data.id}`)).status).toBe(404);
    expect((await router.request(`/${data.id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('answers 404 to a caller who cannot manage the agent', async () => {
    const { router, channelStore, seedAgent, createChannel, actAs } = await setup();
    await seedAgent({ name: 'support' });
    const created = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    const { data } = (await created.json()) as { data: WireChannel };

    actAs(BOB);
    expect((await createChannel({ agent_name: 'support', manifest: slackManifest({ app_id: 'A0BOB' }) })).status).toBe(
      404,
    );
    expect((await router.request('/?agent_names=support')).status).toBe(404);
    expect((await router.request(`/${data.id}`)).status).toBe(404);
    const put = await router.request(`/${data.id}`, jsonInit({ method: 'PUT', body: { manifest: data.manifest } }));
    expect(put.status).toBe(404);
    expect((await router.request(`/${data.id}`, { method: 'DELETE' })).status).toBe(404);
    expect(await channelStore.getChannel({ tenant_id: TENANT, id: data.id })).toBeDefined();
  });
});
