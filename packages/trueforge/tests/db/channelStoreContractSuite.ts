import { AgentSpecSchema, type ISessionStore, type Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IAgentStore } from '../../src/db/agentStore';
import {
  ChannelAgentNotFoundError,
  ChannelAgentTypeConflictError,
  ChannelExternalRefConflictError,
  type CreateChannelInput,
  type IChannelStore,
} from '../../src/db/channelStore';
import type { WithTransaction } from '../../src/db/transaction';
import type { ChannelManifest } from '../../src/schemas/channel';

const TENANT = 'default';
const USER_SUBJECT: Subject = { subject_id: 'tester', subject_type: 'user', subject_display_name: 'tester' };
const SETTINGS: Pick<CreateChannelInput, 'status' | 'self_subscribe'> = { status: 'active', self_subscribe: false };

function manifest(overrides: Partial<ChannelManifest> = {}): ChannelManifest {
  return {
    type: 'slack',
    app_id: 'A0APP',
    signing_secret: 'test-signing-secret',
    bot_token: 'xoxb-test',
    continues_conversation: true,
    team_id: 'T0TEAM',
    ...overrides,
  };
}

export function runChannelStoreContractSuite<TTransaction>(deps: {
  getAgentStore: () => IAgentStore<TTransaction>;
  getChannelStore: () => IChannelStore<TTransaction>;
  getWithTransaction: () => WithTransaction<TTransaction>;
  getSessionStore: () => ISessionStore<TTransaction>;
}): void {
  async function seedAgent(): Promise<{ id: string; name: string }> {
    const agent = await deps.getAgentStore().createAgent({
      tenant_id: TENANT,
      created_by_subject: USER_SUBJECT,
      name: `agent-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`,
      description: 'Test agent.',
      manifest: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' } }),
      external_id: null,
    });
    return { id: agent.id, name: agent.name };
  }

  it('creates a channel and finds it by id and by Slack app id', async () => {
    const store = deps.getChannelStore();
    const agent = await seedAgent();
    const created = await store.createChannel({
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      ...SETTINGS,
      manifest: manifest(),
      created_by_subject: USER_SUBJECT,
    });

    expect(created).toMatchObject({
      tenant_id: TENANT,
      type: 'slack',
      agent_id: agent.id,
      external_ref: 'A0APP',
      status: 'active',
      self_subscribe: false,
      manifest: manifest(),
      created_by_subject: USER_SUBJECT,
    });
    expect(await store.getChannel({ tenant_id: TENANT, id: created.id })).toEqual(created);
    expect(await store.getChannel({ tenant_id: TENANT, id: 'missing' })).toBeUndefined();
    expect(await store.getChannelByExternalRef({ type: 'slack', external_ref: 'A0APP' })).toEqual(created);
    expect(await store.getChannelByExternalRef({ type: 'slack', external_ref: 'A0OTHER' })).toBeUndefined();
  });

  it('rejects a second Slack channel for one agent and a second channel for one Slack app', async () => {
    const store = deps.getChannelStore();
    const agent = await seedAgent();
    const other = await seedAgent();
    const base = {
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      ...SETTINGS,
      created_by_subject: USER_SUBJECT,
    };
    await store.createChannel({ ...base, manifest: manifest() });

    await expect(store.createChannel({ ...base, manifest: manifest({ app_id: 'A0SECOND' }) })).rejects.toBeInstanceOf(
      ChannelAgentTypeConflictError,
    );
    await expect(
      store.createChannel({ ...base, agent_id: other.id, agent_name: other.name, manifest: manifest() }),
    ).rejects.toBeInstanceOf(ChannelExternalRefConflictError);
  });

  it('updates the settings and manifest, and lists by agent names within the visibility filter', async () => {
    const store = deps.getChannelStore();
    const agent = await seedAgent();
    const other = await seedAgent();
    const created = await store.createChannel({
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      ...SETTINGS,
      manifest: manifest(),
      created_by_subject: USER_SUBJECT,
    });

    const paused = await store.updateChannel({
      tenant_id: TENANT,
      id: created.id,
      status: 'paused',
      self_subscribe: true,
      manifest: manifest({ continues_conversation: false }),
    });
    expect(paused).toMatchObject({
      agent_id: agent.id,
      status: 'paused',
      self_subscribe: true,
      manifest: manifest({ continues_conversation: false }),
    });

    const page = (agentNames: string[], createdByOrAgentIds?: { created_by_subject_id: string; agent_ids: string[] }) =>
      store.listChannels({
        tenant_id: TENANT,
        agent_names: agentNames,
        created_by_or_agent_ids: createdByOrAgentIds,
        limit: 10,
        page_token: undefined,
      });
    expect((await page([agent.name, other.name])).data).toEqual([paused]);
    expect((await page([other.name])).data).toEqual([]);
    expect((await page([])).data).toEqual([]);
    expect((await page([agent.name], { created_by_subject_id: 'tester', agent_ids: [] })).data).toEqual([paused]);
    expect((await page([agent.name], { created_by_subject_id: 'someone', agent_ids: [agent.id] })).data).toEqual([
      paused,
    ]);
    expect((await page([agent.name], { created_by_subject_id: 'someone', agent_ids: [other.id] })).data).toEqual([]);
  });

  it('rejects a channel for an agent that no longer exists', async () => {
    const store = deps.getChannelStore();
    const agent = await seedAgent();
    await deps.getAgentStore().deleteAgent({ tenant_id: TENANT, id: agent.id });

    await expect(
      store.createChannel({
        tenant_id: TENANT,
        agent_id: agent.id,
        agent_name: agent.name,
        ...SETTINGS,
        manifest: manifest(),
        created_by_subject: USER_SUBJECT,
      }),
    ).rejects.toBeInstanceOf(ChannelAgentNotFoundError);
  });

  it('deletes a channel, freeing the type for that agent, and deleting the agent removes its channel', async () => {
    const store = deps.getChannelStore();
    const agent = await seedAgent();
    const base = {
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      ...SETTINGS,
      created_by_subject: USER_SUBJECT,
    };
    const first = await store.createChannel({ ...base, manifest: manifest({ app_id: 'A0FIRST' }) });

    expect(await store.deleteChannel({ tenant_id: TENANT, id: first.id })).toBe(true);
    expect(await store.deleteChannel({ tenant_id: TENANT, id: first.id })).toBe(false);

    const second = await store.createChannel({ ...base, manifest: manifest({ app_id: 'A0SECOND' }) });
    await deps.getAgentStore().deleteAgent({ tenant_id: TENANT, id: agent.id });
    expect(await store.getChannel({ tenant_id: TENANT, id: second.id })).toBeUndefined();
  });

  it('holds a channel locked for update until the transaction ends', async () => {
    const store = deps.getChannelStore();
    const withTransaction = deps.getWithTransaction();
    const agent = await seedAgent();
    const channel = await store.createChannel({
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      ...SETTINGS,
      manifest: manifest(),
      created_by_subject: USER_SUBJECT,
    });
    const key = { tenant_id: TENANT, id: channel.id };
    const events: string[] = [];
    const { promise: firstLocked, resolve: markLocked } = Promise.withResolvers<null>();
    const { promise: released, resolve: release } = Promise.withResolvers<null>();

    const first = withTransaction(async transaction => {
      expect(await store.getChannelForUpdate(key, transaction)).toMatchObject({ id: channel.id });
      events.push('first locked');
      markLocked(null);
      await released;
      events.push('first done');
    });
    await firstLocked;
    const second = withTransaction(async transaction => {
      await store.getChannelForUpdate(key, transaction);
      events.push('second locked');
    });
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(events).toEqual(['first locked']);

    release(null);
    await Promise.all([first, second]);
    expect(events).toEqual(['first locked', 'first done', 'second locked']);
    expect(
      await withTransaction(transaction =>
        store.getChannelForUpdate({ tenant_id: TENANT, id: 'missing' }, transaction),
      ),
    ).toBeUndefined();
  });

  describe('subscriptions', () => {
    const THREAD_REF = 'slack:C0ENG:1765371234.000100';

    async function seedSession(agent: { id: string; name: string }): Promise<string> {
      const session_id = `session-${String(Math.random()).slice(2, 12)}`;
      await deps.getSessionStore().createSession({
        tenant_id: TENANT,
        session_id,
        external_id: null,
        agent: { type: 'reference', id: agent.id, name: agent.name },
        created_by_subject: USER_SUBJECT,
        custom: null,
        metadata: {},
        source: null,
      });
      return session_id;
    }

    async function seedChannel() {
      const agent = await seedAgent();
      const channel = await deps.getChannelStore().createChannel({
        tenant_id: TENANT,
        agent_id: agent.id,
        agent_name: agent.name,
        ...SETTINGS,
        manifest: manifest({ app_id: `A0${String(Math.random()).slice(2, 10)}` }),
        created_by_subject: USER_SUBJECT,
      });
      return { agent, channel };
    }

    it('subscribes a session to a thread, and keeps the first session when subscribed again', async () => {
      const store = deps.getChannelStore();
      const { agent, channel } = await seedChannel();
      const first = await seedSession(agent);
      const second = await seedSession(agent);
      const key = { tenant_id: TENANT, channel_id: channel.id, thread_ref: THREAD_REF };
      expect(await store.getChannelSubscription(key)).toBeUndefined();

      expect(await store.getOrCreateChannelSubscription({ ...key, session_id: first })).toMatchObject({
        ...key,
        session_id: first,
      });
      expect(await store.getOrCreateChannelSubscription({ ...key, session_id: second })).toMatchObject({
        session_id: first,
      });
      expect(await store.getChannelSubscription(key)).toMatchObject({ session_id: first });
      expect(await store.getChannelSubscription({ ...key, tenant_id: 'other-tenant' })).toBeUndefined();
    });

    it('forgets a channel’s subscriptions when the channel is deleted', async () => {
      const store = deps.getChannelStore();
      const { agent, channel } = await seedChannel();
      const key = { tenant_id: TENANT, channel_id: channel.id, thread_ref: THREAD_REF };
      await store.getOrCreateChannelSubscription({ ...key, session_id: await seedSession(agent) });

      await store.deleteChannel({ tenant_id: TENANT, id: channel.id });
      expect(await store.getChannelSubscription(key)).toBeUndefined();
    });
  });
}
