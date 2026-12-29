import { builtinsFromSpec } from '../../src/agent-session/builtinsFromSpec';
import type { UserInputPolicy } from '../../src/agent-session/models/TurnRecord';
import { AgentSpecSchema } from '../../src/agent-session/schemas/agentSpec';
import type { IArtifactsProvider } from '../../src/core/artifacts/ArtifactsProvider';
import {
  ARTIFACTS_SERVER_ID,
  LIST_ARTIFACTS_TOOL_NAME,
  PULL_ARTIFACT_TOOL_NAME,
  PUSH_ARTIFACT_TOOL_NAME,
  UPDATE_ARTIFACT_TOOL_NAME,
} from '../../src/core/capabilities/builtins/Artifacts';
import { CHANNEL_TOOLS_SERVER_ID } from '../../src/core/capabilities/builtins/ChannelTools';
import {
  GET_OPENUI_INSTRUCTIONS_TOOL_NAME,
  OPENUI_SERVER_NAME,
  buildOpenUIInstruction,
} from '../../src/core/capabilities/builtins/OpenUI';
import {
  WEB_FETCH_TOOL_NAME,
  WEB_SEARCH_SERVER_ID,
  WEB_SEARCH_TOOL_NAME,
  buildWebSearchInstruction,
} from '../../src/core/capabilities/builtins/WebSearch';
import type { IChannelAdapter } from '../../src/core/channels/ChannelAdapter';
import { NOOP_AGENT_TRACING } from '../../src/core/tracing/NoopAgentTracing';
import { WebSearchProviders, type IWebSearchProvider } from '../../src/core/web-search/WebSearchProvider';
import { makeSilentLogger, makeStubPublicSandbox } from '../core/harnessMocks';

function runBuiltins(input: {
  spec: ReturnType<typeof AgentSpecSchema.parse>;
  isChild?: boolean;
  webSearchProvider?: Parameters<typeof builtinsFromSpec>[0]['webSearchProvider'];
  sandbox?: Parameters<typeof builtinsFromSpec>[0]['sandbox'];
  artifactsProvider?: IArtifactsProvider;
  channelAdapter?: IChannelAdapter;
  userInputPolicy?: UserInputPolicy;
}): ReturnType<typeof builtinsFromSpec> {
  return builtinsFromSpec({
    spec: input.spec,
    isChild: input.isChild ?? false,
    sandbox: input.sandbox,
    tracing: NOOP_AGENT_TRACING,
    webSearchProvider: input.webSearchProvider,
    artifactsProvider: input.artifactsProvider,
    channelAdapter: input.channelAdapter,
    userInputPolicy: input.userInputPolicy ?? {},
    logger: makeSilentLogger(),
  });
}

function hasOpenUITool(capabilities: ReturnType<typeof builtinsFromSpec>): boolean {
  return capabilities.some(cap => cap.systemToolSets?.some(ts => ts.name === OPENUI_SERVER_NAME));
}

function hasCompactionProcessor(capabilities: ReturnType<typeof builtinsFromSpec>): boolean {
  return capabilities.some(cap => (cap.preLLMProcessors?.length ?? 0) > 0);
}

describe('builtinsFromSpec compaction', () => {
  it('enables compaction by default', () => {
    const capabilities = runBuiltins({
      spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'provider/model' } }),
    });
    expect(hasCompactionProcessor(capabilities)).toBe(true);
  });

  it('disables compaction from the context-management Agent Spec setting', () => {
    const capabilities = runBuiltins({
      spec: AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'provider/model' },
        config: { context_management: { compaction: { enabled: false } } },
      }),
    });
    expect(hasCompactionProcessor(capabilities)).toBe(false);
  });
});

describe('builtinsFromSpec generative_ui', () => {
  it('enables OpenUI with preload false when generative_ui is omitted', () => {
    const capabilities = runBuiltins({
      spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'provider/model' } }),
    });
    expect(hasOpenUITool(capabilities)).toBe(true);
    const openUICap = capabilities.find(cap => cap.systemToolSets?.some(ts => ts.name === OPENUI_SERVER_NAME));
    expect(openUICap?.instructionBuilders?.[0]).not.toBe(buildOpenUIInstruction);
    expect(openUICap?.instructionBuilders).toHaveLength(1);
  });

  it('disables OpenUI when generative_ui.enabled is false', () => {
    const capabilities = runBuiltins({
      spec: AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'provider/model' },
        config: { generative_ui: { enabled: false } },
      }),
    });
    expect(hasOpenUITool(capabilities)).toBe(false);
  });

  it('never enables OpenUI on child threads', () => {
    const capabilities = runBuiltins({
      spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'provider/model' } }),
      isChild: true,
    });
    expect(hasOpenUITool(capabilities)).toBe(false);
  });

  it('registers get_openui_instructions for root threads', async () => {
    const capabilities = runBuiltins({
      spec: AgentSpecSchema.parse({ model: { type: 'fixed', name: 'provider/model' } }),
    });
    const toolSet = capabilities
      .flatMap(cap => [...(cap.systemToolSets ?? [])])
      .find(ts => ts.name === OPENUI_SERVER_NAME);
    const listed = await toolSet?.listTools();
    if (!listed || 'authRequired' in listed) {
      throw new Error('expected listTools result');
    }
    expect(listed.result.tools.map(t => t.name)).toEqual([GET_OPENUI_INSTRUCTIONS_TOOL_NAME]);
  });
});

describe('builtinsFromSpec web_search', () => {
  const provider: IWebSearchProvider = {
    id: WebSearchProviders.Parallel,
    search: () => Promise.resolve({ hits: [] }),
    fetch: () => Promise.resolve({ pages: [] }),
  };

  it('omits web search tools when the provider is missing', () => {
    const capabilities = runBuiltins({
      spec: AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'provider/model' },
        config: { web_search: { enabled: true } },
      }),
    });
    expect(capabilities.some(cap => cap.systemToolSets?.some(ts => ts.name === WEB_SEARCH_SERVER_ID))).toBe(false);
  });

  it('omits web search tools when enabled is false', () => {
    const capabilities = runBuiltins({
      spec: AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'provider/model' },
        config: { web_search: { enabled: false } },
      }),
      webSearchProvider: provider,
    });
    expect(capabilities.some(cap => cap.systemToolSets?.some(ts => ts.name === WEB_SEARCH_SERVER_ID))).toBe(false);
  });

  it('registers web_search and web_fetch with instruction guidance when enabled', async () => {
    const capabilities = runBuiltins({
      spec: AgentSpecSchema.parse({
        model: { type: 'fixed', name: 'provider/model' },
        config: { web_search: { enabled: true } },
      }),
      webSearchProvider: provider,
    });
    const webSearchCap = capabilities.find(cap => cap.systemToolSets?.some(ts => ts.name === WEB_SEARCH_SERVER_ID));
    expect(webSearchCap?.instructionBuilders?.[0]).toBe(buildWebSearchInstruction);
    const toolSet = webSearchCap?.systemToolSets?.find(ts => ts.name === WEB_SEARCH_SERVER_ID);
    const listed = await toolSet?.listTools();
    if (!listed || 'authRequired' in listed) {
      throw new Error('expected listTools result');
    }
    expect(listed.result.tools.map(t => t.name)).toEqual([WEB_SEARCH_TOOL_NAME, WEB_FETCH_TOOL_NAME]);
    expect(listed.result.tools[0]?.description).toContain('ranked hits');
    expect(listed.result.tools[1]?.description).toContain('markdown/text');
  });
});

describe('builtinsFromSpec artifacts', () => {
  const parseSpec = (enabled: boolean) =>
    AgentSpecSchema.parse({
      model: { name: 'provider/model' },
      config: { sandbox: { enabled: true }, artifacts: { enabled } },
    });
  const spec = parseSpec(true);
  const provider: IArtifactsProvider = {
    tenantId: 't1',
    getArtifactWithAccess: () => Promise.resolve(undefined),
    listArtifacts: () => Promise.resolve({ ok: true, page: { artifacts: [], next_page_token: null } }),
    createVersion: () => Promise.resolve({ version: 1 }),
    updateArtifact: () => Promise.resolve(undefined),
    objectStore: {
      presignPut: () => Promise.resolve({ url: 'https://s3.test/a', headers: {} }),
      presignGet: () => Promise.resolve('https://s3.test/a'),
      listObjects: () => Promise.resolve([]),
      deleteObjects: () => Promise.resolve(),
    },
    limits: { max_files: 1, max_total_bytes: 1 },
  };
  const hasArtifacts = (capabilities: ReturnType<typeof builtinsFromSpec>) =>
    capabilities.some(cap => cap.systemToolSets?.some(ts => ts.name === ARTIFACTS_SERVER_ID));

  it('mounts push_artifact only on a root thread with a sandbox and a provider', () => {
    const sandbox = makeStubPublicSandbox();
    expect(hasArtifacts(runBuiltins({ spec, sandbox, artifactsProvider: provider }))).toBe(true);
    expect(hasArtifacts(runBuiltins({ spec, sandbox, artifactsProvider: provider, isChild: true }))).toBe(false);
    expect(hasArtifacts(runBuiltins({ spec, artifactsProvider: provider }))).toBe(false);
    expect(hasArtifacts(runBuiltins({ spec, sandbox }))).toBe(false);
  });

  it('mounts all artifact tools only when config.artifacts.enabled', async () => {
    const sandbox = makeStubPublicSandbox();
    expect(hasArtifacts(runBuiltins({ spec: parseSpec(false), sandbox, artifactsProvider: provider }))).toBe(false);
    const toolSet = runBuiltins({ spec, sandbox, artifactsProvider: provider })
      .flatMap(cap => [...(cap.systemToolSets ?? [])])
      .find(ts => ts.name === ARTIFACTS_SERVER_ID);
    const listed = await toolSet?.listTools();
    if (!listed || 'authRequired' in listed) {
      throw new Error('expected listTools result');
    }
    expect(listed.result.tools.map(t => t.name)).toEqual([
      PUSH_ARTIFACT_TOOL_NAME,
      PULL_ARTIFACT_TOOL_NAME,
      LIST_ARTIFACTS_TOOL_NAME,
      UPDATE_ARTIFACT_TOOL_NAME,
    ]);
  });
});

describe('builtinsFromSpec ask_user_questions', () => {
  it('omits the tool when the turn cannot ask the user', () => {
    const spec = AgentSpecSchema.parse({ model: { type: 'fixed', name: 'provider/model' } });
    const hasAskUser = (capabilities: ReturnType<typeof builtinsFromSpec>) =>
      capabilities.some(cap => cap.systemToolSets?.some(ts => ts.name === 'ask-user-question'));

    expect(hasAskUser(runBuiltins({ spec }))).toBe(true);
    const userInputPolicy: UserInputPolicy = {
      approval_auto_response: { status: 'deny', reason: 'nobody to ask' },
      mcp_auth_auto_response: { status: 'deny', reason: 'nobody to ask' },
      ask_user_questions: false,
    };
    expect(hasAskUser(runBuiltins({ spec, userInputPolicy }))).toBe(false);
  });
});

describe('builtinsFromSpec channels', () => {
  const spec = AgentSpecSchema.parse({ model: { type: 'fixed', name: 'provider/model' } });
  const channelAdapter: IChannelAdapter = {
    reply: () => Promise.resolve(),
    react: () => Promise.resolve(),
    fetchMessages: () => Promise.resolve({ messages: [] }),
    listDestinations: () => Promise.resolve([]),
    startThread: () => Promise.resolve({ thread_ref: 'slack:C1:1.0' }),
    downloadAttachments: () => {
      throw new Error('not used');
    },
  };
  const hasChannelTools = (capabilities: ReturnType<typeof builtinsFromSpec>) =>
    capabilities.some(cap => cap.systemToolSets?.some(ts => ts.name === CHANNEL_TOOLS_SERVER_ID));

  it('mounts channel tools only on a root thread with a channel client', () => {
    expect(hasChannelTools(runBuiltins({ spec, channelAdapter }))).toBe(true);
    expect(hasChannelTools(runBuiltins({ spec, channelAdapter, isChild: true }))).toBe(false);
    expect(hasChannelTools(runBuiltins({ spec }))).toBe(false);
  });
});
