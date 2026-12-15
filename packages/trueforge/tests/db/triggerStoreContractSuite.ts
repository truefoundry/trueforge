import { AgentSpecSchema, type ISessionStore, type Subject } from '@truefoundry/trueforge-core/agent-session';
import type { IAgentStore } from '../../src/db/agentStore';
import {
  TriggerExternalRefConflictError,
  TriggerNameConflictError,
  type ITriggerStore,
} from '../../src/db/triggerStore';
import type { StoredTriggerManifest } from '../../src/schemas/trigger';

const TENANT = 'default';
const USER_SUBJECT: Subject = { subject_id: 'tester', subject_type: 'user', subject_display_name: 'tester' };

function manifest(overrides: Partial<StoredTriggerManifest> = {}): StoredTriggerManifest {
  return {
    type: 'slack',
    app_id: 'A0APP',
    signing_secret: 'signing-secret',
    bot_token: 'xoxb-token',
    respond_to: 'mention_and_dm',
    continue_threads: true,
    status: 'active',
    bot_user_id: 'U0BOT',
    team_id: 'T0TEAM',
    ...overrides,
  };
}

export function runTriggerStoreContractSuite<TTransaction>(deps: {
  getAgentStore: () => IAgentStore<TTransaction>;
  getTriggerStore: () => ITriggerStore<TTransaction>;
  getSessionStore: () => Pick<ISessionStore<TTransaction>, 'createSession'>;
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

  it('creates a trigger and finds it by id and by Slack app id', async () => {
    const store = deps.getTriggerStore();
    const agent = await seedAgent();
    const created = await store.createTrigger({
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
    expect(await store.getTrigger({ tenant_id: TENANT, id: created.id })).toEqual(created);
    expect(await store.getTriggerByExternalRef({ type: 'slack', external_ref: 'A0APP' })).toEqual(created);
    expect(await store.getTriggerByExternalRef({ type: 'slack', external_ref: 'A0OTHER' })).toBeUndefined();
  });

  it('rejects a duplicate name for one agent and a second trigger for one Slack app', async () => {
    const store = deps.getTriggerStore();
    const agent = await seedAgent();
    const other = await seedAgent();
    const base = { tenant_id: TENANT, agent_id: agent.id, agent_name: agent.name, created_by_subject: USER_SUBJECT };
    await store.createTrigger({ ...base, name: 'slack', manifest: manifest() });

    await expect(
      store.createTrigger({ ...base, name: 'slack', manifest: manifest({ app_id: 'A0SECOND' }) }),
    ).rejects.toBeInstanceOf(TriggerNameConflictError);
    await expect(
      store.createTrigger({ ...base, agent_id: other.id, agent_name: other.name, name: 'slack', manifest: manifest() }),
    ).rejects.toBeInstanceOf(TriggerExternalRefConflictError);
  });

  it('updates the binding and manifest, and lists active triggers per agent', async () => {
    const store = deps.getTriggerStore();
    const agent = await seedAgent();
    const other = await seedAgent();
    const created = await store.createTrigger({
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'slack',
      manifest: manifest(),
      created_by_subject: USER_SUBJECT,
    });
    expect((await store.listActiveTriggersByAgent({ tenant_id: TENANT, agent_id: agent.id })).map(t => t.id)).toEqual([
      created.id,
    ]);

    const moved = await store.updateTrigger({
      tenant_id: TENANT,
      id: created.id,
      agent_id: other.id,
      agent_name: other.name,
      name: 'slack-bot',
      manifest: manifest({ status: 'paused' }),
    });
    expect(moved).toMatchObject({ agent_id: other.id, name: 'slack-bot', status: 'paused' });
    expect(await store.listActiveTriggersByAgent({ tenant_id: TENANT, agent_id: agent.id })).toEqual([]);
    expect(await store.listActiveTriggersByAgent({ tenant_id: TENANT, agent_id: other.id })).toEqual([]);

    const { data } = await store.listTriggers({
      tenant_id: TENANT,
      agent_id: other.id,
      limit: 10,
      page_token: undefined,
    });
    expect(data.map(t => t.id)).toEqual([created.id]);
  });

  it('maps a thread to a session once, and later upserts only refresh activity', async () => {
    const store = deps.getTriggerStore();
    const agent = await seedAgent();
    const trigger = await store.createTrigger({
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'slack',
      manifest: manifest(),
      created_by_subject: USER_SUBJECT,
    });
    for (const session_id of ['session-a', 'session-b']) {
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
    }
    const key = { trigger_id: trigger.id, thread_ref: 'slack:T0TEAM:C0ENG:1.1' };
    expect(await store.getChannelThread(key)).toBeUndefined();

    const mapped = await store.upsertChannelThread({ ...key, session_id: 'session-a' });
    expect(mapped).toMatchObject({ ...key, session_id: 'session-a' });

    const again = await store.upsertChannelThread({ ...key, session_id: 'session-b' });
    expect(again.session_id).toBe('session-a');
    expect(await store.getChannelThread(key)).toMatchObject({ session_id: 'session-a' });

    await store.deleteTrigger({ tenant_id: TENANT, id: trigger.id });
    expect(await store.getChannelThread(key)).toBeUndefined();
  });

  it('deletes a trigger, and deleting the agent removes its triggers', async () => {
    const store = deps.getTriggerStore();
    const agent = await seedAgent();
    const first = await store.createTrigger({
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'first',
      manifest: manifest({ app_id: 'A0FIRST' }),
      created_by_subject: USER_SUBJECT,
    });
    const second = await store.createTrigger({
      tenant_id: TENANT,
      agent_id: agent.id,
      agent_name: agent.name,
      name: 'second',
      manifest: manifest({ app_id: 'A0SECOND' }),
      created_by_subject: USER_SUBJECT,
    });

    expect(await store.deleteTrigger({ tenant_id: TENANT, id: first.id })).toBe(true);
    expect(await store.deleteTrigger({ tenant_id: TENANT, id: first.id })).toBe(false);

    await deps.getAgentStore().deleteAgent({ tenant_id: TENANT, id: agent.id });
    expect(await store.getTrigger({ tenant_id: TENANT, id: second.id })).toBeUndefined();
  });
}
