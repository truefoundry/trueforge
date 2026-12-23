/**
 * Backend-agnostic behavioural contract for IAgentStore.
 * Runs under jest against a fresh store per test (see backend test files).
 */
import { AgentSpecSchema, type AgentSpec, type Subject } from '@truefoundry/trueforge-core/agent-session';
import type { z } from 'zod';
import type { IAccessControlStore } from '../../src/db/accessControlStore';
import { AgentExternalIdConflictError, AgentNameConflictError, type IAgentStore } from '../../src/db/agentStore';

const TENANT = 'default';
const OTHER_TENANT = 'other';

const CREATED_BY_SUBJECT: Subject = {
  subject_id: 'tester',
  subject_type: 'user',
  subject_display_name: 'tester',
};

/** Overrides are schema input, so callers may omit fields that carry defaults. */
function manifest(overrides: Partial<z.input<typeof AgentSpecSchema>> = {}): AgentSpec {
  return AgentSpecSchema.parse({
    model: { type: 'fixed', name: 'anthropic/claude-sonnet-4-6' },
    instructions: 'Be helpful.',
    ...overrides,
  });
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export function runAgentStoreContractSuite({
  getStore,
  getAccessControlStore,
}: {
  getStore: () => IAgentStore;
  getAccessControlStore: () => IAccessControlStore;
}): void {
  it('createAgent allocates an id and round-trips the manifest', async () => {
    const store = getStore();
    const created = await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'research',
      description: 'Research helper.',
      manifest: manifest(),
      external_id: null,
    });

    expect(created.tenant_id).toBe(TENANT);
    expect(created.name).toBe('research');
    expect(created.description).toBe('Research helper.');
    expect(created.id.length).toBeGreaterThan(0);
    expect(created.manifest).toEqual(manifest());
    expect(created.external_id).toBeNull();
    expect(created.created_by_subject).toEqual(CREATED_BY_SUBJECT);
    expect(created.created_at).toMatch(ISO_UTC);
    expect(created.updated_at).toBe(created.created_at);

    const byName = await store.getAgent({ tenant_id: TENANT, name: 'research' });
    expect(byName).toEqual(created);

    const byId = await store.getAgent({ tenant_id: TENANT, id: created.id });
    expect(byId).toEqual(created);
  });

  it('getAgent returns undefined for unknown id or name', async () => {
    const store = getStore();
    expect(await store.getAgent({ tenant_id: TENANT, id: 'missing' })).toBeUndefined();
    expect(await store.getAgent({ tenant_id: TENANT, name: 'missing' })).toBeUndefined();
  });

  it('updateAgent by id replaces manifest but keeps id, name, and created_at', async () => {
    const store = getStore();
    const created = await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'research',
      description: 'Research helper.',
      manifest: manifest(),
      external_id: null,
    });

    const replacement = manifest({ instructions: 'Updated instructions.' });
    const updated = await store.updateAgent({
      tenant_id: TENANT,
      id: created.id,
      description: 'Updated research helper.',
      manifest: replacement,
    });

    expect(updated).toEqual(
      expect.objectContaining({
        id: created.id,
        name: 'research',
        description: 'Updated research helper.',
        manifest: replacement,
        created_at: created.created_at,
      }),
    );
    expect(updated).toBeDefined();
    if (updated === undefined) {
      throw new Error('expected updateAgent to return a record');
    }
    expect(Date.parse(updated.updated_at)).toBeGreaterThanOrEqual(Date.parse(created.updated_at));

    expect(await store.getAgent({ tenant_id: TENANT, name: 'research' })).toEqual(updated);
  });

  it('updateAgent returns undefined for unknown ids', async () => {
    const store = getStore();
    expect(
      await store.updateAgent({
        tenant_id: TENANT,
        id: 'missing',
        manifest: manifest(),
      }),
    ).toBeUndefined();
  });

  it('createAgent throws AgentNameConflictError on name clash', async () => {
    const store = getStore();
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'research',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });

    await expect(
      store.createAgent({
        tenant_id: TENANT,
        created_by_subject: CREATED_BY_SUBJECT,
        name: 'research',
        description: 'Test agent.',
        manifest: manifest(),
        external_id: null,
      }),
    ).rejects.toBeInstanceOf(AgentNameConflictError);
  });

  it('listAgents returns only the tenant', async () => {
    const store = getStore();
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'zeta',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'alpha',
      description: 'Test agent.',
      manifest: manifest({ instructions: 'Alpha agent.' }),
      external_id: null,
    });
    await store.createAgent({
      tenant_id: 'other-tenant',
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'research',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });

    const agents = await store.listAgents({
      tenant_id: TENANT,
      agent_name: undefined,
      limit: undefined,
      page_token: undefined,
    });
    expect(agents.data.map(agent => agent.name).sort()).toEqual(['alpha', 'zeta']);
    expect(agents.data.every(agent => agent.tenant_id === TENANT)).toBe(true);
  });

  it('listAgents can filter by external_ids', async () => {
    const store = getStore();
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'local-only',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
    const linked = await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'linked',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: 'sf-agent-1',
    });
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'other-linked',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: 'sf-agent-2',
    });

    expect(
      await store.listAgents({
        tenant_id: TENANT,
        external_ids: ['sf-agent-1'],
        agent_name: undefined,
        limit: undefined,
        page_token: undefined,
      }),
    ).toEqual({ data: [linked], pagination: { limit: 1 } });
    expect(
      (
        await store.listAgents({
          tenant_id: TENANT,
          external_ids: ['sf-agent-1', 'sf-agent-2'],
          agent_name: undefined,
          limit: undefined,
          page_token: undefined,
        })
      ).data
        .map(agent => agent.name)
        .sort(),
    ).toEqual(['linked', 'other-linked']);
    expect(
      await store.listAgents({
        tenant_id: TENANT,
        external_ids: ['missing'],
        agent_name: undefined,
        limit: undefined,
        page_token: undefined,
      }),
    ).toEqual({ data: [], pagination: { limit: 0 } });
    expect(
      await store.listAgents({
        tenant_id: TENANT,
        external_ids: [],
        agent_name: undefined,
        limit: undefined,
        page_token: undefined,
      }),
    ).toEqual({ data: [], pagination: { limit: 0 } });
  });

  it('listAgents filters by agent_name substring case-insensitively', async () => {
    const store = getStore();
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'alpha-bot',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'bravo-bot',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'unrelated',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });

    const matched = await store.listAgents({
      tenant_id: TENANT,
      agent_name: 'BOT',
      limit: undefined,
      page_token: undefined,
    });
    expect(matched.data.map(agent => agent.name).sort()).toEqual(['alpha-bot', 'bravo-bot']);

    const none = await store.listAgents({
      tenant_id: TENANT,
      agent_name: 'missing',
      limit: undefined,
      page_token: undefined,
    });
    expect(none.data).toEqual([]);
  });

  it('listAgents paginates with limit and page_token', async () => {
    const store = getStore();
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'charlie',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'alpha',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'bravo',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });

    const page1 = await store.listAgents({
      tenant_id: TENANT,
      agent_name: undefined,
      limit: 2,
      page_token: undefined,
    });
    expect(page1.data.map(agent => agent.name).sort()).toEqual(['alpha', 'bravo']);
    expect(page1.pagination.limit).toBe(2);
    expect(page1.pagination.next_page_token).toEqual(expect.any(String));

    const page2 = await store.listAgents({
      tenant_id: TENANT,
      agent_name: undefined,
      limit: 2,
      page_token: page1.pagination.next_page_token,
    });
    expect(page2.data.map(agent => agent.name)).toEqual(['charlie']);
    expect(page2.pagination.previous_page_token).toEqual(expect.any(String));
    expect(page2.pagination.next_page_token).toBeUndefined();
  });

  it('getAgent by id is tenant-scoped', async () => {
    const store = getStore();
    const created = await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'research',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });

    expect(await store.getAgent({ tenant_id: 'other-tenant', id: created.id })).toBeUndefined();
  });

  it('createAgent persists external_id', async () => {
    const store = getStore();
    const created = await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'research',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: 'sf-agent-1',
    });
    expect(created.external_id).toBe('sf-agent-1');
    expect(await store.getAgent({ tenant_id: TENANT, id: created.id })).toEqual(created);
  });

  it('createAgent unique external_id within a tenant; nulls and other tenants do not collide', async () => {
    const store = getStore();
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'alpha',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: 'shared-key',
    });
    await expect(
      store.createAgent({
        tenant_id: TENANT,
        created_by_subject: CREATED_BY_SUBJECT,
        name: 'beta',
        description: 'Test agent.',
        manifest: manifest(),
        external_id: 'shared-key',
      }),
    ).rejects.toBeInstanceOf(AgentExternalIdConflictError);
    await store.createAgent({
      tenant_id: 'other-tenant',
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'alpha',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: 'shared-key',
    });
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'gamma',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'delta',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
  });

  it('updateAgent can write and clear external_id', async () => {
    const store = getStore();
    const created = await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'research',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
    const updated = await store.updateAgent({
      tenant_id: TENANT,
      id: created.id,
      external_id: 'sf-agent-1',
    });
    expect(updated?.external_id).toBe('sf-agent-1');
    const cleared = await store.updateAgent({
      tenant_id: TENANT,
      id: created.id,
      external_id: null,
    });
    expect(cleared?.external_id).toBeNull();
  });

  it('listAgents can filter to agents with given ids or created by a subject', async () => {
    const store = getStore();
    const create = (name: string, subject_id: string) =>
      store.createAgent({
        tenant_id: TENANT,
        created_by_subject: { ...CREATED_BY_SUBJECT, subject_id },
        name,
        description: '',
        manifest: manifest(),
        external_id: null,
      });
    const listed = await create('listed', 'someone');
    const mine = await create('mine', 'me');
    await create('other', 'someone');

    const names = async (ids: readonly string[]) =>
      (
        await store.listAgents({
          tenant_id: TENANT,
          ids_or_created_by: { ids, created_by_subject_id: 'me' },
          agent_name: undefined,
          limit: undefined,
          page_token: undefined,
        })
      ).data
        .map(agent => agent.name)
        .sort();

    expect(await names([listed.id])).toEqual(['listed', 'mine']);
    expect(await names([])).toEqual(['mine']);
    expect(mine.name).toBe('mine');
  });

  describe('listAgentCatalogUsage', () => {
    async function seedReferencingAgents(store: IAgentStore): Promise<void> {
      await store.createAgent({
        tenant_id: TENANT,
        created_by_subject: CREATED_BY_SUBJECT,
        name: 'support',
        description: 'Test agent.',
        manifest: manifest({
          model: { type: 'fixed', name: 'openai/gpt-5' },
          mcp_servers: [{ name: 'github' }],
          skills: [{ name: 'pdf-extract' }],
        }),
        external_id: null,
      });
      await store.createAgent({
        tenant_id: TENANT,
        created_by_subject: CREATED_BY_SUBJECT,
        name: 'triage',
        description: 'Test agent.',
        manifest: manifest({
          model: { type: 'fixed', name: 'openai/gpt-5-mini' },
          mcp_servers: [{ name: 'github' }, { name: 'linear' }],
        }),
        external_id: null,
      });
      await store.createAgent({
        tenant_id: 'other-tenant',
        created_by_subject: CREATED_BY_SUBJECT,
        name: 'stranger',
        description: 'Test agent.',
        manifest: manifest({ model: { type: 'fixed', name: 'openai/gpt-5' }, mcp_servers: [{ name: 'github' }] }),
        external_id: null,
      });
    }

    it('matches a provider through the prefix of every model name it owns', async () => {
      const store = getStore();
      await seedReferencingAgents(store);

      expect(
        await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'model_provider', names: ['openai'] }),
      ).toEqual([
        { agent_name: 'support', reference_name: 'openai' },
        { agent_name: 'triage', reference_name: 'openai' },
      ]);
      expect(
        await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'model_provider', names: ['anthropic'] }),
      ).toEqual([]);
    });

    it('matches a single model by its fully qualified name', async () => {
      const store = getStore();
      await seedReferencingAgents(store);

      expect(
        await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'model', names: ['openai/gpt-5'] }),
      ).toEqual([{ agent_name: 'support', reference_name: 'openai/gpt-5' }]);
    });

    it('matches an auto agent through each of its candidate models and their providers', async () => {
      const store = getStore();
      await seedReferencingAgents(store);
      await store.createAgent({
        tenant_id: TENANT,
        created_by_subject: CREATED_BY_SUBJECT,
        name: 'router',
        description: 'Test agent.',
        manifest: manifest({
          model: {
            type: 'auto',
            candidate_models: ['openai/gpt-5', 'anthropic/claude-haiku-5-5', 'google/gemini-4', 'xai/grok-4'],
          },
        }),
        external_id: null,
      });

      expect(
        await store.listAgentCatalogUsage({
          tenant_id: TENANT,
          entity: 'model',
          names: ['anthropic/claude-haiku-5-5'],
        }),
      ).toEqual([{ agent_name: 'router', reference_name: 'anthropic/claude-haiku-5-5' }]);
      expect(
        await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'model', names: ['openai/gpt-5'] }),
      ).toEqual([
        { agent_name: 'router', reference_name: 'openai/gpt-5' },
        { agent_name: 'support', reference_name: 'openai/gpt-5' },
      ]);
      expect(
        await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'model_provider', names: ['anthropic'] }),
      ).toEqual([{ agent_name: 'router', reference_name: 'anthropic' }]);
    });

    it('matches MCP servers and skills nested in manifest arrays', async () => {
      const store = getStore();
      await seedReferencingAgents(store);

      expect(
        await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'mcp_server', names: ['github', 'linear'] }),
      ).toEqual([
        { agent_name: 'support', reference_name: 'github' },
        { agent_name: 'triage', reference_name: 'github' },
        { agent_name: 'triage', reference_name: 'linear' },
      ]);
      expect(await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'skill', names: ['pdf-extract'] })).toEqual(
        [{ agent_name: 'support', reference_name: 'pdf-extract' }],
      );
      expect(await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'skill', names: ['unused'] })).toEqual([]);
    });

    it('ignores agents without the array and returns nothing for an empty name list', async () => {
      const store = getStore();
      await store.createAgent({
        tenant_id: TENANT,
        created_by_subject: CREATED_BY_SUBJECT,
        name: 'bare',
        description: 'Test agent.',
        manifest: manifest(),
        external_id: null,
      });

      expect(await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'mcp_server', names: ['github'] })).toEqual(
        [],
      );
      expect(await store.listAgentCatalogUsage({ tenant_id: TENANT, entity: 'skill', names: [] })).toEqual([]);
    });
  });

  it('deleteAgent removes the agent with its role grants and keeps those of other agents', async () => {
    const store = getStore();
    const [deleted, kept] = await Promise.all(
      ['deleted', 'kept'].map(name =>
        store.createAgent({
          tenant_id: TENANT,
          created_by_subject: CREATED_BY_SUBJECT,
          name,
          description: 'Test agent.',
          manifest: manifest(),
          external_id: null,
        }),
      ),
    );
    if (deleted === undefined || kept === undefined) {
      throw new Error('Expected two agents');
    }
    await getAccessControlStore().createRoleGrants({
      tenant_id: TENANT,
      grants: [deleted.id, kept.id].map(resource_id => ({
        resource_type: 'agent',
        resource_id,
        subject: { subject_type: 'team', subject_id: 'eng' },
        role: 'agent-access',
      })),
    });
    const grants = async (resource_id: string) => {
      const { data } = await getAccessControlStore().listResourceRoleGrants({
        tenant_id: TENANT,
        resource_type: 'agent',
        resource_id,
        limit: 10,
        page_token: undefined,
      });
      return data;
    };

    await store.deleteAgent({ tenant_id: OTHER_TENANT, id: deleted.id });
    expect(await store.getAgent({ tenant_id: TENANT, id: deleted.id })).toEqual(deleted);
    expect(await grants(deleted.id)).toHaveLength(1);

    await store.deleteAgent({ tenant_id: TENANT, id: deleted.id });
    expect(await store.getAgent({ tenant_id: TENANT, id: deleted.id })).toBeUndefined();
    expect(await grants(deleted.id)).toEqual([]);
    expect(await grants(kept.id)).toHaveLength(1);
    await store.deleteAgent({ tenant_id: TENANT, id: deleted.id });
  });

  it('updateAgent throws AgentExternalIdConflictError when external_id is taken', async () => {
    const store = getStore();
    await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'alpha',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: 'shared-key',
    });
    const beta = await store.createAgent({
      tenant_id: TENANT,
      created_by_subject: CREATED_BY_SUBJECT,
      name: 'beta',
      description: 'Test agent.',
      manifest: manifest(),
      external_id: null,
    });
    await expect(
      store.updateAgent({ tenant_id: TENANT, id: beta.id, external_id: 'shared-key' }),
    ).rejects.toBeInstanceOf(AgentExternalIdConflictError);
  });
}
