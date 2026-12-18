import { AgentSpecSchema } from '@truefoundry/trueforge-core/agent-session';
import { HTTPException } from 'hono/http-exception';
import type { IConfigurationStore } from '../../../src/db/configurationStore';
import { validateGitAgentSkills } from '../../../src/db/gitSkillMounts';
import { migrateSqliteToLatest } from '../../../src/db/migrateSqlite';
import type { ModelInfo } from '../../../src/db/modelProviderStore';
import type { ISkillStore } from '../../../src/db/skillStore';
import { createSqliteDb } from '../../../src/db/sqlite/client';
import { SqliteConfigurationStore } from '../../../src/db/sqlite/configuration-store/SqliteConfigurationStore';
import { SqliteMcpServerStore } from '../../../src/db/sqlite/mcp-server-store/SqliteMcpServerStore';
import { SqliteMemoryProviderStore } from '../../../src/db/sqlite/memory-provider-store/SqliteMemoryProviderStore';
import { SqliteModelProviderStore } from '../../../src/db/sqlite/model-provider-store/SqliteModelProviderStore';
import { SqliteSandboxEnvironmentStore } from '../../../src/db/sqlite/sandbox-environment-store/SqliteSandboxEnvironmentStore';
import { SqliteSandboxProviderStore } from '../../../src/db/sqlite/sandbox-provider-store/SqliteSandboxProviderStore';
import { SqliteSkillStore } from '../../../src/db/sqlite/skill-store/SqliteSkillStore';
import { SqliteWebSearchProviderStore } from '../../../src/db/sqlite/web-search-provider-store/SqliteWebSearchProviderStore';
import { getModelDetails, localSandboxSessionSegment, validateAgentSpec } from '../../../src/runtime/sessionResources';
import { setCachedLocalSandboxSupport } from '../../../src/sandbox/localRuntime';
import { NameSchema } from '../../../src/schemas/common';
import type { ReasoningEffort } from '../../../src/schemas/modelProvider';
import { StoredSandboxEnvironmentManifestSchema } from '../../../src/schemas/sandboxEnvironment';
import { hasConfiguredWebSearchProvider } from '../../../src/websearch/providers';
import { availableModelRouting, noModelRouting } from '../modelRoutingHelpers';

const SUBJECT = {
  subject_id: 'test-subject',
  subject_type: 'user' as const,
  subject_display_name: 'Tester',
};

const routableModel = (name: string, canonical_model: string | null): ModelInfo => ({
  name,
  model_id: name,
  provider: { name: 'acct' },
  properties: {},
  canonical_model,
  cost: 1,
});
// Together these serve every routing category: basic, standard, advanced and frontier.
const COVERING = [
  routableModel('acct/haiku', 'anthropic/claude-haiku-5-5'),
  routableModel('acct/sonnet', 'anthropic/claude-sonnet-5-5'),
  routableModel('acct/luna', 'openai/gpt-6-luna'),
  routableModel('acct/fable', 'anthropic/claude-fable-5-2'),
];
const autoModel = { type: 'auto', candidate_models: COVERING.map(model => model.name) };

async function createSandboxEnvironment(store: SqliteSandboxEnvironmentStore, name: string): Promise<void> {
  await store.createEnvironment({
    tenant_id: 'default',
    name: NameSchema.parse(name),
    description: `${name} description`,
    created_by_subject: SUBJECT,
    synced_secrets: [],
    buildVersion: () =>
      Promise.resolve({
        version: 1,
        manifest: StoredSandboxEnvironmentManifestSchema.parse({
          name,
          type: 'daytona',
          sandbox_provider: 'daytona',
        }),
        status: 'ready',
        status_reason: null,
        external_ref: `ref-${name}`,
        created_by_subject: SUBJECT,
      }),
  });
}

jest.mock('../../../src/websearch/providers', () => ({
  hasConfiguredWebSearchProvider: jest.fn(() => Promise.resolve(false)),
}));

describe('localSandboxSessionSegment', () => {
  it('keeps a single-segment session id and rejects missing or unsafe values', () => {
    expect(localSandboxSessionSegment('sess_1')).toBe('sess_1');
    expect(localSandboxSessionSegment(undefined)).toBe('_');
    expect(localSandboxSessionSegment('')).toBe('_');
    expect(localSandboxSessionSegment('a/b')).toBe('_');
    expect(localSandboxSessionSegment('..')).toBe('_');
    expect(localSandboxSessionSegment('foo..bar')).toBe('_');
  });
});

/** The default configuration has Auto off, so tests that reach the candidate checks turn it on first. */
async function turnAutoOn({ configurationStore }: { configurationStore: IConfigurationStore }) {
  await configurationStore.upsertConfiguration({
    tenant_id: 'default',
    manifest: {
      web_search: { enabled: true },
      memory: { enabled: true },
      auto_model_routing: { enabled: true, candidate_models: [] },
      models: { names: [] },
    },
  });
}

describe('validateAgentSpec', () => {
  afterEach(() => {
    setCachedLocalSandboxSupport(undefined);
    jest.mocked(hasConfiguredWebSearchProvider).mockReset();
    jest.mocked(hasConfiguredWebSearchProvider).mockResolvedValue(false);
  });

  async function setup(options?: { reasoningEfforts?: ReasoningEffort[] | undefined }) {
    const db = createSqliteDb(':memory:');
    await migrateSqliteToLatest(db);
    const modelProviderStore = new SqliteModelProviderStore(db);
    await modelProviderStore.upsertProvider({
      tenant_id: 'default',
      name: 'test-provider',
      manifest: {
        // Caller-named, so `custom` is the only type it can be.
        type: 'custom',
        name: 'test-provider',
        base_url: 'https://llm.test.example.com/v1',
        auth: { api_key: 'sk-test' },
        models: [
          {
            model_id: 'test-model',
            name: 'test-model',
            properties: {
              context_length: 128000,
              max_output_tokens: 4096,
              ...(options?.reasoningEfforts !== undefined ? { reasoning_efforts: options.reasoningEfforts } : {}),
            },
          },
        ],
      },
    });
    return {
      modelProviderStore,
      mcpServerStore: new SqliteMcpServerStore(db),
      skillStore: new SqliteSkillStore(db),
      sandboxProviderStore: new SqliteSandboxProviderStore(db),
      sandboxEnvironmentStore: new SqliteSandboxEnvironmentStore(db),
      webSearchProviderStore: new SqliteWebSearchProviderStore(db),
      memoryProviderStore: new SqliteMemoryProviderStore(db),
      configurationStore: new SqliteConfigurationStore(db),
      previousSpec: undefined,
      agentId: undefined,
      resolveModelRouting: noModelRouting,
    };
  }

  it('maps the configured model output limit to runtime max_tokens', async () => {
    const stores = await setup();

    await expect(
      getModelDetails({
        tenant_id: 'default',
        name: 'test-provider/test-model',
        store: stores.modelProviderStore,
      }),
    ).resolves.toMatchObject({
      providerConfig: {
        provider: { type: 'custom', name: 'test-provider' },
        model: { id: 'test-model', name: 'test-model' },
        name: 'test-provider/test-model',
      },
      defaultModelParams: { max_tokens: 4096 },
      modelProperties: { contextLength: 128000 },
    });
  });

  it('does not resolve the sandbox provider when the spec uses neither sandbox nor skills', async () => {
    const stores = await setup();
    const getSandboxProvider = jest
      .spyOn(stores.sandboxProviderStore, 'getSandboxProvider')
      .mockRejectedValue(new Error('invalid sandbox provider configuration'));

    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { sandbox: { enabled: false } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).resolves.toBeUndefined();
    expect(getSandboxProvider).not.toHaveBeenCalled();
  });

  it('rejects auto when model routing is off for the tenant', async () => {
    const stores = await setup();
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: autoModel,
          instructions: 'test',
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: 'Model "auto" requires model routing to be enabled for this tenant',
    } satisfies Partial<HTTPException>);
  });

  it('rejects auto when a candidate model is not accessible, without naming it', async () => {
    const stores = await setup();
    await turnAutoOn(stores);
    jest.spyOn(stores.modelProviderStore, 'listModels').mockResolvedValue(COVERING);
    const rejection = validateAgentSpec({
      spec: AgentSpecSchema.parse({
        model: { type: 'auto', candidate_models: [...autoModel.candidate_models, 'acct/secret'] },
        instructions: 'test',
      }),
      tenant_id: 'default',
      created_by_subject_id: 'test-subject',
      ...stores,
      resolveModelRouting: availableModelRouting,
    });

    await expect(rejection).rejects.toMatchObject({
      status: 422,
      message: 'candidate_models must only contain models you have access to',
    } satisfies Partial<HTTPException>);
    await expect(rejection).rejects.not.toMatchObject({ message: expect.stringContaining('acct/secret') });
  });

  it.each([
    ['has no canonical id', null],
    ['has a canonical id no cluster lists', 'acme/custom-llm'],
  ])('rejects auto when a candidate model %s, without naming it', async (_label, canonical_model) => {
    const stores = await setup();
    await turnAutoOn(stores);
    const custom = routableModel('acct/custom-llm', canonical_model);
    jest.spyOn(stores.modelProviderStore, 'listModels').mockResolvedValue([...COVERING, custom]);
    const rejection = validateAgentSpec({
      spec: AgentSpecSchema.parse({
        model: { type: 'auto', candidate_models: [...autoModel.candidate_models, custom.name] },
        instructions: 'test',
      }),
      tenant_id: 'default',
      created_by_subject_id: 'test-subject',
      ...stores,
      resolveModelRouting: availableModelRouting,
    });

    await expect(rejection).rejects.toMatchObject({
      status: 422,
      message: 'candidate_models must only contain models that support Auto routing',
    } satisfies Partial<HTTPException>);
    await expect(rejection).rejects.not.toMatchObject({ message: expect.stringContaining('custom-llm') });
  });

  it('rejects auto when its candidate models cannot route every category', async () => {
    const stores = await setup();
    await turnAutoOn(stores);
    const extras = [1, 2].map(index => routableModel(`acct/extra-${String(index)}`, 'google/gemini-3-8-flash'));
    jest.spyOn(stores.modelProviderStore, 'listModels').mockResolvedValue([...COVERING, ...extras]);
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          // Haiku, Luna and Flash serve the cheaper categories only; advanced and frontier get no model.
          model: { type: 'auto', candidate_models: ['acct/haiku', 'acct/luna', ...extras.map(model => model.name)] },
          instructions: 'test',
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        resolveModelRouting: availableModelRouting,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining("don't cover every tier"),
    } satisfies Partial<HTTPException>);
  });

  it('rejects auto until a decision model is configured', async () => {
    const stores = await setup();
    await turnAutoOn(stores);
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({ model: autoModel, instructions: 'test' }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        resolveModelRouting: () => Promise.resolve({ status: 'unavailable', reason: 'no_decision_model' }),
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: 'Model "auto" requires a decision model, which is not configured',
    } satisfies Partial<HTTPException>);
  });

  describe("auto against the tenant's Auto models", () => {
    const emptyAuto = AgentSpecSchema.parse({
      model: { type: 'auto', candidate_models: [] },
      instructions: 'test',
    });

    async function setupTenantList(tenantModels: ModelInfo[], accessibleModels = tenantModels) {
      const stores = await setup();
      jest.spyOn(stores.modelProviderStore, 'listModels').mockResolvedValue(accessibleModels);
      await stores.configurationStore.upsertConfiguration({
        tenant_id: 'default',
        manifest: {
          web_search: { enabled: true },
          memory: { enabled: true },
          auto_model_routing: { enabled: true, candidate_models: tenantModels.map(model => model.name) },
          models: { names: [] },
        },
      });
      return stores;
    }

    it('accepts listed candidates that the tenant enabled and that can route every category', async () => {
      const stores = await setupTenantList(COVERING);
      await expect(
        validateAgentSpec({
          spec: AgentSpecSchema.parse({ model: autoModel, instructions: 'test' }),
          tenant_id: 'default',
          created_by_subject_id: 'test-subject',
          ...stores,
          resolveModelRouting: availableModelRouting,
        }),
      ).resolves.toBeUndefined();
    });

    it('rejects a candidate the tenant did not enable, without naming it', async () => {
      const disabled = routableModel('acct/disabled', 'google/gemini-3-8-flash');
      const stores = await setupTenantList(COVERING, [...COVERING, disabled]);
      const rejection = validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'auto', candidate_models: [...autoModel.candidate_models, disabled.name] },
          instructions: 'test',
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        resolveModelRouting: availableModelRouting,
      });

      await expect(rejection).rejects.toMatchObject({
        status: 422,
        message: 'candidate_models must only contain models enabled for Auto',
      } satisfies Partial<HTTPException>);
      await expect(rejection).rejects.not.toMatchObject({ message: expect.stringContaining('disabled') });
    });

    it('keeps a candidate the stored spec already had after the tenant stopped enabling it', async () => {
      const retired = routableModel('acct/retired', 'google/gemini-3-8-flash');
      const stores = await setupTenantList(COVERING, [...COVERING, retired]);
      const spec = AgentSpecSchema.parse({
        model: { type: 'auto', candidate_models: [...autoModel.candidate_models, retired.name] },
        instructions: 'test',
      });
      await expect(
        validateAgentSpec({
          spec,
          tenant_id: 'default',
          created_by_subject_id: 'test-subject',
          ...stores,
          previousSpec: spec,
          resolveModelRouting: availableModelRouting,
        }),
      ).resolves.toBeUndefined();
    });

    it("accepts it in a chat when the tenant's models can route every category", async () => {
      const stores = await setupTenantList(COVERING);
      await expect(
        validateAgentSpec({
          spec: emptyAuto,
          tenant_id: 'default',
          created_by_subject_id: 'test-subject',
          ...stores,
          resolveModelRouting: availableModelRouting,
          allowDefaultCandidates: true,
        }),
      ).resolves.toBeUndefined();
    });

    it('rejects it on a saved agent, which must list its own models', async () => {
      const stores = await setupTenantList(COVERING);
      await expect(
        validateAgentSpec({
          spec: emptyAuto,
          tenant_id: 'default',
          created_by_subject_id: 'test-subject',
          ...stores,
          resolveModelRouting: availableModelRouting,
        }),
      ).rejects.toMatchObject({
        status: 422,
        message: 'model.candidate_models needs at least 3 models',
      } satisfies Partial<HTTPException>);
    });
  });

  it('rejects auto when the tenant turned Auto mode off, even with model routing on', async () => {
    const stores = await setup();
    await stores.configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: true },
        memory: { enabled: true },
        auto_model_routing: { enabled: false, candidate_models: [] },
        models: { names: [] },
      },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: autoModel,
          instructions: 'test',
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        resolveModelRouting: availableModelRouting,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: 'Auto mode is turned off for this tenant',
    } satisfies Partial<HTTPException>);
  });

  it('rejects malformed model FQN with 422', async () => {
    const stores = await setup();
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'not-a-fqn' },
          instructions: 'test',
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('fully qualified "provider/model"'),
    } satisfies Partial<HTTPException>);
  });

  it('rejects unknown model provider with 422', async () => {
    const stores = await setup();
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'missing-provider/test-model' },
          instructions: 'test',
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('provider not configured'),
    } satisfies Partial<HTTPException>);
  });

  it('rejects unknown model on provider with 422', async () => {
    const stores = await setup();
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/missing-model' },
          instructions: 'test',
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('not configured on provider'),
    } satisfies Partial<HTTPException>);
  });

  describe('TrueFoundry gateway model ids', () => {
    async function setupGateway() {
      const stores = await setup();
      await stores.modelProviderStore.upsertProvider({
        tenant_id: 'default',
        name: 'truefoundry',
        manifest: {
          type: 'truefoundry',
          base_url: 'https://tenant.truefoundry.example.com/api/llm',
          auth: { api_key: 'tfy-test' },
          models: [
            {
              // Names are hyphen-only, so the gateway's dotted name is kept only in model_id.
              model_id: 'tfy-managed/gpt-6.2-sol',
              name: 'gpt-6-2-sol',
              properties: { context_length: 200000, max_output_tokens: 32000 },
            },
          ],
        },
      });
      return stores;
    }

    it('resolves the id TrueFoundry mode lists (account/model) to the standalone truefoundry provider', async () => {
      const stores = await setupGateway();
      await expect(
        getModelDetails({ tenant_id: 'default', name: 'tfy-managed/gpt-6.2-sol', store: stores.modelProviderStore }),
      ).resolves.toMatchObject({
        providerConfig: {
          provider: { type: 'truefoundry', name: 'truefoundry' },
          model: { id: 'tfy-managed/gpt-6.2-sol', name: 'gpt-6-2-sol' },
          name: 'tfy-managed/gpt-6.2-sol',
        },
        defaultModelParams: { max_tokens: 32000 },
      });
    });

    it('accepts an agent spec that uses the gateway id', async () => {
      const stores = await setupGateway();
      await expect(
        validateAgentSpec({
          spec: AgentSpecSchema.parse({
            model: { type: 'fixed', name: 'tfy-managed/gpt-6.2-sol' },
            instructions: 'test',
          }),
          tenant_id: 'default',
          created_by_subject_id: 'test-subject',
          ...stores,
        }),
      ).resolves.toBeUndefined();
    });

    it('still resolves the standalone name', async () => {
      const stores = await setupGateway();
      await expect(
        getModelDetails({ tenant_id: 'default', name: 'truefoundry/gpt-6-2-sol', store: stores.modelProviderStore }),
      ).resolves.toMatchObject({ providerConfig: { model: { id: 'tfy-managed/gpt-6.2-sol', name: 'gpt-6-2-sol' } } });
    });

    it('does not match model_id on other provider types', async () => {
      const stores = await setup();
      // test-provider (custom) has model_id "test-model"; a bare id is not a provider/model ref, and a
      // custom provider's model_id is never used as an alias.
      await stores.modelProviderStore.upsertProvider({
        tenant_id: 'default',
        name: 'other',
        manifest: {
          type: 'custom',
          name: 'other',
          base_url: 'https://llm.other.example.com/v1',
          models: [{ model_id: 'acct/some.model', name: 'some-model', properties: {} }],
        },
      });
      await expect(
        getModelDetails({ tenant_id: 'default', name: 'acct/some.model', store: stores.modelProviderStore }),
      ).rejects.toMatchObject({ status: 422, message: expect.stringContaining('provider not configured') });
    });

    it('keeps the not-configured error for an unknown gateway id', async () => {
      const stores = await setupGateway();
      await expect(
        getModelDetails({ tenant_id: 'default', name: 'truefoundry/gpt-6.2-sol', store: stores.modelProviderStore }),
      ).rejects.toMatchObject({ status: 422, message: expect.stringContaining('not configured on provider') });
    });
  });

  it('rejects unsupported reasoning effort with 422', async () => {
    const stores = await setup({ reasoningEfforts: ['low', 'high'] });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model', params: { reasoning_effort: 'medium' } },
          instructions: 'test',
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('Reasoning effort "medium"'),
    } satisfies Partial<HTTPException>);
  });

  it('rejects unknown MCP server with 422', async () => {
    const stores = await setup();
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          mcp_servers: [{ name: 'missing-mcp' }],
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('Unknown MCP server "missing-mcp"'),
    } satisfies Partial<HTTPException>);
  });

  it('rejects unknown skill with 422', async () => {
    const stores = await setup();
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          skills: [{ name: 'missing-skill' }],
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('Unknown skill "missing-skill"'),
    } satisfies Partial<HTTPException>);
  });

  it('rejects sandbox.enabled when no sandbox provider is configured', async () => {
    const stores = await setup();
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { sandbox: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('PUT /settings/sandbox-providers'),
    } satisfies Partial<HTTPException>);
  });

  it('rejects web_search.enabled with 422 when no web-search provider is configured', async () => {
    const stores = await setup();
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { web_search: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('no web-search provider is configured'),
    } satisfies Partial<HTTPException>);
  });

  it('admits web_search.enabled when a web-search provider resolves', async () => {
    const stores = await setup();
    jest.mocked(hasConfiguredWebSearchProvider).mockResolvedValueOnce(true);
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { web_search: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).resolves.toBeUndefined();
  });

  it('rejects turning web_search on when the tenant disabled it', async () => {
    const stores = await setup();
    jest.mocked(hasConfiguredWebSearchProvider).mockResolvedValue(true);
    await stores.configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: false },
        memory: { enabled: true },
        auto_model_routing: { enabled: true, candidate_models: [] },
        models: { names: [] },
      },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { web_search: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('web_search cannot be enabled because it is disabled for this tenant'),
    } satisfies Partial<HTTPException>);
  });

  it('keeps web_search on a spec that already had it while the tenant is disabled', async () => {
    const stores = await setup();
    jest.mocked(hasConfiguredWebSearchProvider).mockResolvedValue(true);
    await stores.configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: false },
        memory: { enabled: true },
        auto_model_routing: { enabled: true, candidate_models: [] },
        models: { names: [] },
      },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { web_search: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        previousSpec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { web_search: { enabled: true } },
        }),
      }),
    ).resolves.toBeUndefined();
  });

  it('keeps web_search on a spec that already had it after the provider went away', async () => {
    const stores = await setup();
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { web_search: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        previousSpec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { web_search: { enabled: true } },
        }),
      }),
    ).resolves.toBeUndefined();
  });

  it('admits turning web_search off while the tenant is disabled', async () => {
    const stores = await setup();
    await stores.configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: false },
        memory: { enabled: true },
        auto_model_routing: { enabled: true, candidate_models: [] },
        models: { names: [] },
      },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { web_search: { enabled: false } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        previousSpec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { web_search: { enabled: true } },
        }),
      }),
    ).resolves.toBeUndefined();
  });

  it('rejects turning memory on when the tenant disabled it', async () => {
    const stores = await setup();
    await stores.configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: true },
        memory: { enabled: false },
        auto_model_routing: { enabled: true, candidate_models: [] },
        models: { names: [] },
      },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { memory: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('memory cannot be enabled because it is disabled for this tenant'),
    } satisfies Partial<HTTPException>);
  });

  it('keeps memory on a spec that already had it while the tenant is disabled', async () => {
    const stores = await setup();
    await stores.configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: true },
        memory: { enabled: false },
        auto_model_routing: { enabled: true, candidate_models: [] },
        models: { names: [] },
      },
    });
    const memorySpec = AgentSpecSchema.parse({
      model: { type: 'fixed', name: 'test-provider/test-model' },
      instructions: 'test',
      config: { memory: { enabled: true } },
    });
    await expect(
      validateAgentSpec({
        spec: memorySpec,
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        previousSpec: memorySpec,
      }),
    ).resolves.toBeUndefined();
  });

  it('rejects turning memory on over a spec that had it off while the tenant disabled it', async () => {
    const stores = await setup();
    await stores.memoryProviderStore.upsertProvider({
      tenant_id: 'default',
      manifest: { type: 'zep', auth: { api_key: 'zep-test-key' } },
    });
    await stores.configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: true },
        memory: { enabled: false },
        auto_model_routing: { enabled: true, candidate_models: [] },
        models: { names: [] },
      },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { memory: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        previousSpec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { memory: { enabled: false } },
        }),
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('memory cannot be enabled because it is disabled for this tenant'),
    } satisfies Partial<HTTPException>);
  });

  it('rejects turning memory on when no memory provider is configured', async () => {
    const stores = await setup();
    await stores.configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: true },
        memory: { enabled: true },
        auto_model_routing: { enabled: true, candidate_models: [] },
        models: { names: [] },
      },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { memory: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('memory is enabled but no memory provider is configured'),
    } satisfies Partial<HTTPException>);
  });

  it('admits turning memory on when the tenant has no stored configuration, since memory starts on', async () => {
    const stores = await setup();
    await stores.memoryProviderStore.upsertProvider({
      tenant_id: 'default',
      manifest: { type: 'zep', auth: { api_key: 'zep-test-key' } },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { memory: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).resolves.toBeUndefined();
  });

  it('admits memory on once the tenant allows it and a provider is configured', async () => {
    const stores = await setup();
    await stores.configurationStore.upsertConfiguration({
      tenant_id: 'default',
      manifest: {
        web_search: { enabled: true },
        memory: { enabled: true },
        auto_model_routing: { enabled: true, candidate_models: [] },
        models: { names: [] },
      },
    });
    await stores.memoryProviderStore.upsertProvider({
      tenant_id: 'default',
      manifest: { type: 'zep', auth: { api_key: 'zep-test-key' } },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { memory: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).resolves.toBeUndefined();
  });

  it('rejects skills when no sandbox provider is configured', async () => {
    const stores = await setup();
    await stores.skillStore.upsertSkill({
      tenant_id: 'default',
      name: 'demo',
      manifest: {
        type: 'git',
        name: 'demo',
        url: 'https://github.com/example/skills',
        ref: 'main',
        description: 'demo skill',
      },
    });

    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          skills: [{ name: 'demo' }],
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: expect.stringContaining('skills require a sandbox provider'),
    } satisfies Partial<HTTPException>);
  });

  it('admits sandbox.enabled when a sandbox provider row exists', async () => {
    const stores = await setup();
    await stores.sandboxProviderStore.upsertSandboxProvider({
      tenant_id: 'default',
      manifest: {
        type: 'daytona',
        auth: { api_key: 'dtn-test' },
        exec_timeout_ms: 60_000,
        auto_stop_interval_in_minutes: 5,
        auto_archive_interval_in_minutes: 60,
        auto_delete_interval_in_minutes: 7200,
      },
    });
    await createSandboxEnvironment(stores.sandboxEnvironmentStore, 'team-base');

    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { sandbox: { enabled: true, environment_name: 'team-base' } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).resolves.toBeUndefined();
  });

  it('rejects sandbox.enabled without environment_name when the provider supports environments', async () => {
    const stores = await setup();
    await stores.sandboxProviderStore.upsertSandboxProvider({
      tenant_id: 'default',
      manifest: {
        type: 'daytona',
        auth: { api_key: 'dtn-test' },
        exec_timeout_ms: 60_000,
        auto_stop_interval_in_minutes: 5,
        auto_archive_interval_in_minutes: 60,
        auto_delete_interval_in_minutes: 7200,
      },
    });

    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { sandbox: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: 'sandbox.environment_name is required when sandbox is enabled',
    } satisfies Partial<HTTPException>);
  });

  it('allows an agent to use a sandbox environment created by another tenant subject', async () => {
    const stores = await setup();
    await stores.sandboxProviderStore.upsertSandboxProvider({
      tenant_id: 'default',
      manifest: {
        type: 'daytona',
        auth: { api_key: 'dtn-test' },
        exec_timeout_ms: 60_000,
        auto_stop_interval_in_minutes: 5,
        auto_archive_interval_in_minutes: 60,
        auto_delete_interval_in_minutes: 7200,
      },
    });
    const getEnvironment = jest
      .spyOn(stores.sandboxEnvironmentStore, 'getEnvironment')
      .mockResolvedValue({ environment: { enabled: true } } as never);

    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { sandbox: { enabled: true, environment_name: 'shared-env' } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'agent-author',
        ...stores,
      }),
    ).resolves.toBeUndefined();
    expect(getEnvironment).toHaveBeenCalledWith({
      tenant_id: 'default',
      name: 'shared-env',
    });
  });

  describe('a sandbox environment that has since been disabled', () => {
    async function setupWithDisabledEnvironment() {
      const stores = await setup();
      await stores.sandboxProviderStore.upsertSandboxProvider({
        tenant_id: 'default',
        manifest: {
          type: 'daytona',
          auth: { api_key: 'dtn-test' },
          exec_timeout_ms: 60_000,
          auto_stop_interval_in_minutes: 5,
          auto_archive_interval_in_minutes: 60,
          auto_delete_interval_in_minutes: 7200,
        },
      });
      jest
        .spyOn(stores.sandboxEnvironmentStore, 'getEnvironment')
        .mockResolvedValue({ environment: { enabled: false } } as never);
      const spec = AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'test-provider/test-model' },
        instructions: 'test',
        config: { sandbox: { enabled: true, environment_name: 'retired-env' } },
      });
      return { stores, spec };
    }

    it('still keeps a spec that already named it', async () => {
      const { stores, spec } = await setupWithDisabledEnvironment();

      await expect(
        validateAgentSpec({
          spec,
          tenant_id: 'default',
          created_by_subject_id: 'agent-author',
          ...stores,
          previousSpec: spec,
        }),
      ).resolves.toBeUndefined();
    });

    it('cannot be newly selected', async () => {
      const { stores, spec } = await setupWithDisabledEnvironment();

      await expect(
        validateAgentSpec({
          spec,
          tenant_id: 'default',
          created_by_subject_id: 'agent-author',
          ...stores,
        }),
      ).rejects.toMatchObject({ status: 422 });
    });
  });

  it('admits sandbox.enabled when local fallback is cached and the store is empty', async () => {
    const stores = await setup();
    setCachedLocalSandboxSupport({
      supported: true,
      platform: 'darwin',
      shell: '/bin/bash',
      python: '/usr/bin/python3',
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          config: { sandbox: { enabled: true } },
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).resolves.toBeUndefined();
    expect(await stores.sandboxProviderStore.getSandboxProvider('default')).toBeUndefined();
  });

  it('rejects registry catalog rows as git mounts (standalone)', async () => {
    const stores = await setup();
    setCachedLocalSandboxSupport({
      supported: true,
      platform: 'darwin',
      shell: '/bin/bash',
      python: '/usr/bin/python3',
    });
    const fqn = 'agent-skill:acme/team-a/echo:1';
    const now = '2026-01-01T00:00:00.000Z';
    const skillStore: ISkillStore = {
      listSkills: async () => [
        {
          tenant_id: 'default',
          name: fqn,
          manifest: {
            type: 'truefoundry' as const,
            name: fqn,
            display_name: 'echo',
            description: 'Echo',
            repository_name: 'team-a',
            version: 1,
          },
          created_at: now,
          updated_at: now,
        },
      ],
      createSkill: async () => {
        throw new Error('unused');
      },
      upsertSkill: async () => {
        throw new Error('unused');
      },
      deleteSkill: async () => {
        throw new Error('unused');
      },
      listSkillVersions: async () => [],
      async validateAgentSkills(input) {
        return validateGitAgentSkills(this, input);
      },
      resolveTurnSkills: async () => {
        throw new Error('unused');
      },
    };
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          skills: [{ name: fqn }],
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
        skillStore,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: `Skill "${fqn}" is not a git skill`,
    });
  });

  it('validates skills via skillStore.validateAgentSkills', async () => {
    const stores = await setup();
    setCachedLocalSandboxSupport({
      supported: true,
      platform: 'darwin',
      shell: '/bin/bash',
      python: '/usr/bin/python3',
    });
    const validateAgentSkills = jest.spyOn(stores.skillStore, 'validateAgentSkills').mockResolvedValue(undefined);
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          skills: [{ name: 'agent-skill:acme/team-a/echo:3', preload: false }],
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).resolves.toBeUndefined();
    expect(validateAgentSkills).toHaveBeenCalledWith({
      tenant_id: 'default',
      skills: [{ name: 'agent-skill:acme/team-a/echo:3', preload: false }],
      agent_id: undefined,
    });
  });

  it('rejects preload on git skills', async () => {
    const stores = await setup();
    setCachedLocalSandboxSupport({
      supported: true,
      platform: 'darwin',
      shell: '/bin/bash',
      python: '/usr/bin/python3',
    });
    await stores.skillStore.upsertSkill({
      tenant_id: 'default',
      name: 'echo',
      manifest: {
        type: 'git',
        name: 'echo',
        description: 'Echo',
        url: 'https://github.com/acme/skills',
        ref: 'main',
      },
    });
    await expect(
      validateAgentSpec({
        spec: AgentSpecSchema.parse({
          model: { type: 'fixed', name: 'test-provider/test-model' },
          instructions: 'test',
          skills: [{ name: 'echo', preload: true }],
        }),
        tenant_id: 'default',
        created_by_subject_id: 'test-subject',
        ...stores,
      }),
    ).rejects.toMatchObject({
      status: 422,
      message: 'Skill "echo": preload is not supported for git skills',
    });
  });
});
