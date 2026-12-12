import { AgentSpecSchema, parseStoredAgentSpec, RuntimeConfigSchema } from '../../src/agent-session/schemas/agentSpec';

const validManifest = {
  model: { type: 'fixed' as const, name: 'openai/gpt-4o' },
  instructions: 'hi',
};

describe('AgentSpecSchema strict validation', () => {
  it('accepts a valid manifest with known config fields', () => {
    const parsed = AgentSpecSchema.parse({
      ...validManifest,
      config: {
        iteration_limit: 7,
        sandbox: { enabled: true, file_downloads: false },
        context_management: {
          compaction: { enabled: true },
          large_tool_response: { enabled: false },
        },
        dynamic_sub_agents: { enabled: false },
        generative_ui: { enabled: false },
        ask_user_questions: { enabled: false },
        web_search: { enabled: true },
        memory: { enabled: true },
        artifacts: { enabled: true },
      },
      mcp_servers: [{ name: 'docs' }],
      messages: [{ type: 'user.message', content: 'hello' }],
    });

    expect(parsed.config.iteration_limit).toBe(7);
    expect(parsed.config.sandbox.enabled).toBe(true);
  });

  it('rejects unknown keys in manifest.config (e.g. typo iteraton_limit)', () => {
    const result = AgentSpecSchema.safeParse({
      ...validManifest,
      config: { iteraton_limit: 7 },
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some(issue => issue.code === 'unrecognized_keys')).toBe(true);
    }
  });

  it('rejects unknown keys at manifest top level', () => {
    const result = AgentSpecSchema.safeParse({
      ...validManifest,
      bogus_key: 1,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some(issue => issue.code === 'unrecognized_keys')).toBe(true);
    }
  });

  it('rejects unknown keys inside nested config objects, mcp_servers, and messages', () => {
    expect(
      RuntimeConfigSchema.safeParse({
        sandbox: { enabled: true, made_up: true },
      }).success,
    ).toBe(false);

    expect(
      RuntimeConfigSchema.safeParse({
        context_management: {
          large_tool_response: { enabled: true, extra_flag: 1 },
        },
      }).success,
    ).toBe(false);

    expect(
      AgentSpecSchema.safeParse({
        ...validManifest,
        mcp_servers: [{ name: 'docs', extra: true }],
      }).success,
    ).toBe(false);

    expect(
      AgentSpecSchema.safeParse({
        ...validManifest,
        messages: [{ type: 'user.message', content: 'hello', extra: 1 }],
      }).success,
    ).toBe(false);
  });
});

describe('parseStoredAgentSpec', () => {
  it('strips leftover unknown keys from persisted manifests while materializing defaults', () => {
    const parsed = parseStoredAgentSpec({
      model: {
        type: 'fixed',
        name: 'openai/gpt-4o',
        params: { temperature: 0.2, custom_provider_param: 'keep-me' },
      },
      instructions: 'hi',
      removed_top_level: true,
      config: {
        iteration_limit: 10,
        legacy_flag: 'old',
        sandbox: { enabled: true, removed_sandbox_key: 1 },
      },
      mcp_servers: [{ name: 'docs', removed_mcp_key: true }],
      skills: [{ name: 'my-skill', removed_skill_key: 2 }],
      response_format: { type: 'text', provider_ext: 'keep' },
    });

    expect(parsed.config.iteration_limit).toBe(10);
    expect(parsed.config.sandbox).toEqual({ enabled: true, file_downloads: true });
    expect(parsed.mcp_servers?.[0]?.name).toBe('docs');
    expect(parsed.skills?.[0]).toEqual({ name: 'my-skill', preload: false });
    expect(parsed.model.type === 'fixed' && parsed.model.params).toEqual({
      temperature: 0.2,
      custom_provider_param: 'keep-me',
    });
    expect(parsed.response_format).toEqual({ type: 'text', provider_ext: 'keep' });
    expect('removed_top_level' in parsed).toBe(false);
    expect('legacy_flag' in parsed.config).toBe(false);
  });

  it('strips leftover keys inside union model schemas while keeping loose params and response_format extensions', () => {
    const fixed = parseStoredAgentSpec({
      model: {
        type: 'fixed',
        name: 'openai/gpt-4o',
        removed_model_key: true,
        params: { temperature: 0.3, custom_provider_param: 'keep-me' },
      },
      response_format: {
        type: 'json_schema',
        provider_ext: 'keep',
        json_schema: { name: 'out', extra_schema_key: 1 },
      },
    });

    expect(fixed.model).toEqual({
      type: 'fixed',
      name: 'openai/gpt-4o',
      params: { temperature: 0.3, custom_provider_param: 'keep-me' },
    });
    expect(fixed.response_format).toEqual({
      type: 'json_schema',
      provider_ext: 'keep',
      json_schema: { name: 'out', extra_schema_key: 1 },
    });

    const auto = parseStoredAgentSpec({
      model: {
        type: 'auto',
        candidate_models: ['openai/gpt-4o', 'openai/gpt-4o-mini', 'openai/o3-mini'],
        removed_auto_key: 42,
      },
    });
    expect(auto.model).toEqual({
      type: 'auto',
      candidate_models: ['openai/gpt-4o', 'openai/gpt-4o-mini', 'openai/o3-mini'],
    });

    const legacy = parseStoredAgentSpec({
      model: {
        name: 'openai/gpt-4o',
        removed_legacy_key: 'drop-me',
      },
    });
    expect(legacy.model).toEqual({ type: 'fixed', name: 'openai/gpt-4o' });
  });

  it('still rejects invalid known field types on persisted manifests', () => {
    expect(() =>
      parseStoredAgentSpec({
        ...validManifest,
        config: { iteration_limit: -5 },
      }),
    ).toThrow();

    expect(() =>
      parseStoredAgentSpec({
        model: { type: 'bogus', name: 'openai/gpt-4o' },
      }),
    ).toThrow();
  });
});
