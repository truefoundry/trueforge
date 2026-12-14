import { AgentSpecSchema, type Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IAgentStore } from '../../src/db/agentStore';
import {
  ChannelAgentTypeConflictError,
  ChannelExternalRefConflictError,
  type IChannelStore,
} from '../../src/db/channelStore';
import type { ChannelStatus, StoredChannelManifest } from '../../src/schemas/channel';

const TENANT = 'default';
const USER_SUBJECT: Subject = { subject_id: 'tester', subject_type: 'user', subject_display_name: 'tester' };

function manifest(overrides: Partial<StoredChannelManifest> = {}): StoredChannelManifest {
  return {
    type: 'slack',
    app_id: 'A0APP',
    signing_secret: 'test-signing-secret',
    bot_token: 'xoxb-test',
    status: 'active',
    bot_user_id: 'U0BOT',
    team_id: 'T0TEAM',
    ...overrides,
  };
}

export function runChannelStoreContractSuite<TTransaction>(deps: {
  getAgentStore: () => IAgentStore<TTransaction>;
  getChannelStore: () => IChannelStore<TTransaction>;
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

  it('creates a channel and finds it by id', async () => {
    const store = deps.getChannelStore();
    const agent = await seedAgent();
    const created = await store.createChannel({
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'slack',
      manifest: manifest(),
      created_by_subject: USER_SUBJECT,
    });

    expect(created).toMatchObject({
      tenant_id: TENANT,
      type: 'slack',
      agent_id: agent.id,
      name: 'slack',
      external_ref: 'A0APP',
      status: 'active',
      manifest: manifest(),
      created_by_subject: USER_SUBJECT,
    });
    expect(await store.getChannel({ tenant_id: TENANT, id: created.id })).toEqual(created);
    expect(await store.getChannel({ tenant_id: TENANT, id: 'missing' })).toBeUndefined();
  });

  it('rejects a second Slack channel for one agent and a second channel for one Slack app', async () => {
    const store = deps.getChannelStore();
    const agent = await seedAgent();
    const other = await seedAgent();
    const base = { tenant_id: TENANT, agent_id: agent.id, agent_name: agent.name, created_by_subject: USER_SUBJECT };
    await store.createChannel({ ...base, name: 'slack', manifest: manifest() });

    await expect(
      store.createChannel({ ...base, name: 'slack-two', manifest: manifest({ app_id: 'A0SECOND' }) }),
    ).rejects.toBeInstanceOf(ChannelAgentTypeConflictError);
    await expect(
      store.createChannel({ ...base, agent_id: other.id, agent_name: other.name, name: 'slack', manifest: manifest() }),
    ).rejects.toBeInstanceOf(ChannelExternalRefConflictError);
  });

  it('updates the name and manifest, and filters the list by agent and status', async () => {
    const store = deps.getChannelStore();
    const agent = await seedAgent();
    const other = await seedAgent();
    const created = await store.createChannel({
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'slack',
      manifest: manifest(),
      created_by_subject: USER_SUBJECT,
    });
    const list = (filter: { agent_id: string; status: ChannelStatus | undefined }) =>
      store.listChannels({ tenant_id: TENANT, ...filter, limit: 10, page_token: undefined });
    expect((await list({ agent_id: agent.id, status: 'active' })).data.map(channel => channel.id)).toEqual([
      created.id,
    ]);

    const paused = await store.updateChannel({
      tenant_id: TENANT,
      id: created.id,
      name: 'slack-bot',
      manifest: manifest({ status: 'paused' }),
    });
    expect(paused).toMatchObject({ agent_id: agent.id, name: 'slack-bot', status: 'paused' });
    expect((await list({ agent_id: agent.id, status: 'active' })).data).toEqual([]);
    expect((await list({ agent_id: agent.id, status: undefined })).data.map(channel => channel.id)).toEqual([
      created.id,
    ]);
    expect((await list({ agent_id: other.id, status: undefined })).data).toEqual([]);
  });

  it('deletes a channel, freeing the type for that agent, and deleting the agent removes its channel', async () => {
    const store = deps.getChannelStore();
    const agent = await seedAgent();
    const base = { tenant_id: TENANT, agent_id: agent.id, agent_name: agent.name, created_by_subject: USER_SUBJECT };
    const first = await store.createChannel({ ...base, name: 'first', manifest: manifest({ app_id: 'A0FIRST' }) });

    expect(await store.deleteChannel({ tenant_id: TENANT, id: first.id })).toBe(true);
    expect(await store.deleteChannel({ tenant_id: TENANT, id: first.id })).toBe(false);

    const second = await store.createChannel({ ...base, name: 'second', manifest: manifest({ app_id: 'A0SECOND' }) });
    await deps.getAgentStore().deleteAgent({ tenant_id: TENANT, id: agent.id });
    expect(await store.getChannel({ tenant_id: TENANT, id: second.id })).toBeUndefined();
  });
}
