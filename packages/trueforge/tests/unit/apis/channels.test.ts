import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { createChannelsRouter } from '../../../src/apis/channels';
import { TrueForgeAuthorizer } from '../../../src/auth/authorizer';
import { createdBySubjectFromRequestContext, type RequestContext } from '../../../src/auth/identity';
import {
  SlackManifestRejectedError,
  SlackUnavailableError,
  verifySlackManifest,
} from '../../../src/channels/slack/api';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import { PlainSecretStore, type ISecretStore } from '../../../src/db/secretStore';
import { SqliteAgentStore } from '../../../src/db/sqlite/agent-store/SqliteAgentStore';
import { SqliteChannelStore } from '../../../src/db/sqlite/channel-store/SqliteChannelStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { TrueFoundrySecretStore } from '../../../src/truefoundry/TrueFoundrySecretStore';
import { toRedactedSecretValue } from '../../../src/utils/secretRedaction';
import { mountWithErrorHandler } from '../mountWithErrorHandler';

jest.mock('../../../src/channels/slack/api', () => {
  const actual = jest.requireActual<typeof import('../../../src/channels/slack/api')>(
    '../../../src/channels/slack/api',
  );
  return { ...actual, verifySlackManifest: jest.fn() };
});

const mockedVerifySlackManifest = jest.mocked(verifySlackManifest);

const TENANT = 'default';
const APP_ID = 'A0SLACKAPP';
const TEAM_ID = 'T0TEAM';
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

/** The app and workspace Slack reports for each test token; any other token is refused. */
const SLACK_IDENTITIES: Record<string, { app_id: string; team_id: string }> = {
  [BOT_TOKEN]: { app_id: APP_ID, team_id: TEAM_ID },
  'xoxb-test-rotated': { app_id: APP_ID, team_id: TEAM_ID },
  'xoxb-test-second': { app_id: 'A0SECOND', team_id: 'T0OTHER' },
};

beforeEach(() => {
  mockedVerifySlackManifest.mockReset();
  mockedVerifySlackManifest.mockImplementation(({ app_id, team_id, bot_token }) => {
    const identity = SLACK_IDENTITIES[bot_token];
    if (identity === undefined) {
      return Promise.reject(new SlackManifestRejectedError('Slack rejected the bot token: invalid_auth'));
    }
    if (identity.app_id !== app_id || identity.team_id !== team_id) {
      return Promise.reject(new SlackManifestRejectedError('The bot token belongs to another Slack app'));
    }
    return Promise.resolve();
  });
});

const AGENT_SPEC = {
  model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
  instructions: 'Be helpful.',
};

function slackManifest(overrides: Record<string, unknown> = {}) {
  return {
    type: 'slack',
    app_id: APP_ID,
    team_id: TEAM_ID,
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

async function setup({ secretStore = new PlainSecretStore() }: { secretStore?: ISecretStore } = {}) {
  const db = createSqliteDb(':memory:');
  await migrateSqliteToLatest(db);
  const agentStore = new SqliteAgentStore(db);
  const channelStore = new SqliteChannelStore(db);
  let caller = ALICE;
  const router = mountWithErrorHandler(
    createChannelsRouter({
      channelStore,
      secretStore,
      resolveAgentStore: () => agentStore,
      withTransaction: callback => db.transaction().execute(callback),
      resolveRequestContext: () => caller,
      authorizer: new TrueForgeAuthorizer(),
    }),
  );
  async function seedAgent({ name }: { name: string }) {
    return agentStore.createAgent({
      tenant_id: TENANT,
      created_by_subject: createdBySubjectFromRequestContext(ALICE),
      name,
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse(AGENT_SPEC),
      external_id: null,
    });
  }
  async function createChannel(body: Record<string, unknown>): Promise<Response> {
    return router.request('/', jsonInit({ method: 'POST', body }));
  }
  const actAs = (next: RequestContext) => {
    caller = next;
  };
  return { router, channelStore, seedAgent, createChannel, actAs };
}

describe('channels router', () => {
  it('creates a Slack channel checked with Slack, storing the manifest as sent and returning secrets redacted', async () => {
    const { channelStore, seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });

    const response = await createChannel({ agent_name: 'support', manifest: slackManifest() });

    expect(response.status).toBe(201);
    expect(mockedVerifySlackManifest).toHaveBeenCalledWith(expect.objectContaining({ bot_token: BOT_TOKEN }));
    const { data } = (await response.json()) as { data: WireChannel };
    expect(Object.keys(data).sort()).toEqual([
      'agent_name',
      'created_at',
      'created_by_subject',
      'id',
      'manifest',
      'status',
      'updated_at',
    ]);
    expect(data).toMatchObject({ agent_name: 'support', status: 'active' });
    expect(data.manifest).toEqual({
      type: 'slack',
      app_id: APP_ID,
      team_id: TEAM_ID,
      signing_secret: toRedactedSecretValue(SIGNING_SECRET),
      bot_token: toRedactedSecretValue(BOT_TOKEN),
      continues_conversation: true,
      self_subscribe: false,
    });
    const stored = await channelStore.getChannel({ tenant_id: TENANT, id: data.id });
    expect(stored?.manifest).toEqual({ ...slackManifest(), continues_conversation: true, self_subscribe: false });
  });

  it('rejects redacted secrets on create and unknown manifest fields', async () => {
    const { seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });
    const redacted = await createChannel({
      agent_name: 'support',
      manifest: slackManifest({ bot_token: toRedactedSecretValue(BOT_TOKEN) }),
    });
    expect(redacted.status).toBe(400);

    const unknownField = await createChannel({
      agent_name: 'support',
      manifest: slackManifest({ respond_to: ['mention'] }),
    });
    expect(unknownField.status).toBe(400);

    const statusInManifest = await createChannel({
      agent_name: 'support',
      manifest: slackManifest({ status: 'paused' }),
    });
    expect(statusInManifest.status).toBe(400);
    expect(mockedVerifySlackManifest).not.toHaveBeenCalled();
  });

  it('rejects a token Slack refuses or that belongs to another app, and answers 502 when Slack is unavailable', async () => {
    const { seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });

    const refused = await createChannel({
      agent_name: 'support',
      manifest: slackManifest({ bot_token: 'xoxb-test-revoked' }),
    });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: { message: 'Slack rejected the bot token: invalid_auth' } });

    const otherApp = await createChannel({
      agent_name: 'support',
      manifest: slackManifest({ bot_token: 'xoxb-test-second' }),
    });
    expect(otherApp.status).toBe(400);
    expect(await otherApp.json()).toEqual({ error: { message: 'The bot token belongs to another Slack app' } });

    mockedVerifySlackManifest.mockRejectedValueOnce(
      new SlackUnavailableError('Slack could not check the bot token: ratelimited'),
    );
    const unavailable = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    expect(unavailable.status).toBe(502);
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
      manifest: slackManifest({ app_id: 'A0SECOND', team_id: 'T0OTHER', bot_token: 'xoxb-test-second' }),
    });
    expect(secondSlack.status).toBe(409);
    expect(await secondSlack.json()).toEqual({ error: { message: 'Agent already has a slack channel' } });
  });

  it('PUT takes a GET result back unchanged without asking Slack, and re-checks a rotated token', async () => {
    const { router, channelStore, seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });
    const created = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    const { data } = (await created.json()) as { data: WireChannel };
    mockedVerifySlackManifest.mockClear();

    const paused = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { status: 'paused', manifest: { ...data.manifest, self_subscribe: true } } }),
    );

    expect(paused.status).toBe(200);
    expect(mockedVerifySlackManifest).not.toHaveBeenCalled();
    const stored = await channelStore.getChannel({ tenant_id: TENANT, id: data.id });
    expect(stored).toMatchObject({ agent_name: 'support', status: 'paused', manifest: { self_subscribe: true } });
    expect(stored?.manifest).toMatchObject({ signing_secret: SIGNING_SECRET, bot_token: BOT_TOKEN, team_id: TEAM_ID });

    const withoutStatus = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { manifest: data.manifest } }),
    );
    expect(withoutStatus.status).toBe(400);
    expect(await channelStore.getChannel({ tenant_id: TENANT, id: data.id })).toMatchObject({ status: 'paused' });

    const rotated = await router.request(
      `/${data.id}`,
      jsonInit({
        method: 'PUT',
        body: { status: 'active', manifest: slackManifest({ bot_token: 'xoxb-test-rotated' }) },
      }),
    );
    expect(rotated.status).toBe(200);
    expect(mockedVerifySlackManifest).toHaveBeenCalledWith(expect.objectContaining({ bot_token: 'xoxb-test-rotated' }));
    const afterRotation = await channelStore.getChannel({ tenant_id: TENANT, id: data.id });
    expect(afterRotation?.manifest.bot_token).toBe('xoxb-test-rotated');

    const refused = await router.request(
      `/${data.id}`,
      jsonInit({
        method: 'PUT',
        body: { status: 'active', manifest: slackManifest({ bot_token: 'xoxb-test-revoked' }) },
      }),
    );
    expect(refused.status).toBe(400);
  });

  it('PUT cannot move a channel to another agent', async () => {
    const { router, seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });
    const created = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    const { data } = (await created.json()) as { data: WireChannel };

    const moved = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { agent_name: 'billing', status: 'active', manifest: slackManifest() } }),
    );
    expect(moved.status).toBe(400);
  });

  it('lists the channels of the named agents, gets, and deletes', async () => {
    const { router, seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });
    await seedAgent({ name: 'billing' });
    await seedAgent({ name: 'sales' });
    const support = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    const billing = await createChannel({
      agent_name: 'billing',
      manifest: slackManifest({ app_id: 'A0SECOND', team_id: 'T0OTHER', bot_token: 'xoxb-test-second' }),
    });
    const { data } = (await support.json()) as { data: WireChannel };
    const { data: billingChannel } = (await billing.json()) as { data: WireChannel };

    const ids = async (path: string) =>
      ((await (await router.request(path)).json()) as { data: WireChannel[] }).data.map(channel => channel.id);
    expect(await ids('/?agent_names=support')).toEqual([data.id]);
    expect((await ids('/?agent_names=support,billing')).sort()).toEqual([data.id, billingChannel.id].sort());
    expect(await ids('/?agent_names=sales')).toEqual([]);
    expect((await router.request('/')).status).toBe(400);
    expect(await ids('/?agent_names=support,missing')).toEqual([data.id]);

    expect((await router.request(`/${data.id}`)).status).toBe(200);
    expect((await router.request(`/${data.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await router.request(`/${data.id}`)).status).toBe(404);
    expect((await router.request(`/${data.id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('hides channels from a caller who neither created them nor manages the agent', async () => {
    const { router, channelStore, seedAgent, createChannel, actAs } = await setup();
    await seedAgent({ name: 'support' });
    const created = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    const { data } = (await created.json()) as { data: WireChannel };

    actAs(BOB);
    expect(
      (await createChannel({ agent_name: 'support', manifest: slackManifest({ bot_token: 'xoxb-test-rotated' }) }))
        .status,
    ).toBe(404);
    const listed = await router.request('/?agent_names=support');
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as { data: WireChannel[] }).data).toEqual([]);
    expect((await router.request(`/${data.id}`)).status).toBe(404);
    const put = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { status: 'active', manifest: data.manifest } }),
    );
    expect(put.status).toBe(404);
    expect((await router.request(`/${data.id}`, { method: 'DELETE' })).status).toBe(404);
    expect(await channelStore.getChannel({ tenant_id: TENANT, id: data.id })).toBeDefined();
  });

  it('refuses secret references where there is no secret store', async () => {
    const { seedAgent, createChannel } = await setup();
    await seedAgent({ name: 'support' });

    const response = await createChannel({
      agent_name: 'support',
      manifest: slackManifest({ bot_token: 'tfy-secret://default:slack:bot-token' }),
    });

    expect(response.status).toBe(400);
    expect(mockedVerifySlackManifest).not.toHaveBeenCalled();
  });

  it('with a secret store, saves references only and checks the caller can read them on every save', async () => {
    const tokenRef = 'tfy-secret://default:slack:bot-token';
    const signingRef = 'tfy-secret://default:slack:signing-secret';
    const values: Record<string, string> = { [tokenRef]: BOT_TOKEN, [signingRef]: SIGNING_SECRET };
    const canReadSecrets = jest.fn(() => Promise.resolve(true));
    const secretStore = new TrueFoundrySecretStore({
      listSecretFqns: () => Promise.resolve([]),
      canReadSecrets,
      getSecretValues: ({ refs }) => Promise.resolve(refs.map(ref => values[ref] ?? '')),
    });
    const { router, channelStore, seedAgent, createChannel, actAs } = await setup({ secretStore });
    actAs({ ...ALICE, user_credential: 'alice-token' });
    await seedAgent({ name: 'support' });

    const raw = await createChannel({ agent_name: 'support', manifest: slackManifest() });
    expect(raw.status).toBe(400);

    const manifest = slackManifest({ bot_token: tokenRef, signing_secret: signingRef });
    const created = await createChannel({ agent_name: 'support', manifest });
    expect(created.status).toBe(201);
    expect(mockedVerifySlackManifest).toHaveBeenCalledWith(expect.objectContaining({ bot_token: BOT_TOKEN }));
    const { data } = (await created.json()) as { data: WireChannel };
    expect(data.manifest).toMatchObject({ bot_token: tokenRef, signing_secret: signingRef });
    const stored = await channelStore.getChannel({ tenant_id: TENANT, id: data.id });
    expect(stored?.manifest).toMatchObject({ bot_token: tokenRef, signing_secret: signingRef });

    canReadSecrets.mockResolvedValue(false);
    const paused = await router.request(
      `/${data.id}`,
      jsonInit({ method: 'PUT', body: { status: 'paused', manifest: data.manifest } }),
    );
    expect(paused.status).toBe(400);
    for (const fqn of ['default:slack:bot-token', 'default:slack:signing-secret']) {
      expect(canReadSecrets).toHaveBeenCalledWith({ accessToken: 'alice-token', fqns: [fqn] });
    }
    expect(await channelStore.getChannel({ tenant_id: TENANT, id: data.id })).toMatchObject({ status: 'active' });
  });
});
