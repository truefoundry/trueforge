import { AgentSpecSchema, RuntimeConfigSchema } from '../../src/agent-session/schemas/agentSpec';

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
