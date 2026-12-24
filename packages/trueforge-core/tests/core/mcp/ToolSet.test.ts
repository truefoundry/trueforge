import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import type { MCPServerInitInfo, ToolApprovalPolicy } from '../../../src/core/events/schema';
import type { InternalToolCallInfo } from '../../../src/core/llm/LLMTypes';
import {
  isAuthRequired,
  isCallToolResponseResult,
  toolResultResponse,
  type CallToolResponse,
  type ListToolsResolvedResponse,
  type ListToolsResponse,
  type ToolSource,
} from '../../../src/core/mcp/IMCPServer';
import type { ToolSelectorConfig } from '../../../src/core/mcp/ToolSelectorPolicy';
import { ToolSet } from '../../../src/core/mcp/ToolSet';

const SELECTORS: ToolSelectorConfig = {
  enableTools: ['@all'],
  disableTools: [],
  preloadTools: [],
  requireApprovalForTools: [],
};

const INIT_INFO: MCPServerInitInfo = {
  id: 'slow-mcp',
  name: 'slow-mcp',
  session_id: 'sess-1',
  transport_type: 'streamable-http',
};

const SESSION_POLICY: ToolApprovalPolicy = { type: 'allow_session' };

function makeSource(params: {
  listInit?: MCPServerInitInfo | undefined;
  callInit?: MCPServerInitInfo | undefined;
}): ToolSource {
  return {
    name: 'slow-mcp',
    id: 'slow-mcp',
    serverClass: 'remote',
    listTools: (): Promise<ListToolsResolvedResponse> =>
      Promise.resolve({
        result: { tools: [{ name: 'fast_time', inputSchema: { type: 'object' as const }, preload: true }] },
        newConnectionInfo: params.listInit,
      }),
    callTool: (): Promise<CallToolResponse> =>
      Promise.resolve({ ...toolResultResponse({ text: 'ok' }), newConnectionInfo: params.callInit }),
    toolCallInfo: (request: CallToolRequest['params']): Promise<InternalToolCallInfo> =>
      Promise.resolve({
        type: 'mcp',
        mcp_server_id: 'slow-mcp',
        mcp_server_name: 'slow-mcp',
        original_tool_name: request.name,
      }),
  };
}

function makeToolSet(params: {
  source: ToolSource;
  approvalPolicies?: Record<string, ToolApprovalPolicy> | undefined;
}): ToolSet {
  return new ToolSet({
    source: params.source,
    selectors: SELECTORS,
    preload: false,
    approvalPolicies: params.approvalPolicies,
  });
}

function initInfoOf(response: CallToolResponse): MCPServerInitInfo | undefined {
  return isCallToolResponseResult(response) ? response.newConnectionInfo : undefined;
}

function initInfoOfList(response: ListToolsResponse): MCPServerInitInfo | undefined {
  return isAuthRequired(response) ? undefined : response.newConnectionInfo;
}

describe('ToolSet init info approval policies', () => {
  it('attaches the policies to the init info reported by listTools', async () => {
    const toolSet = makeToolSet({
      source: makeSource({ listInit: INIT_INFO }),
      approvalPolicies: { fast_time: SESSION_POLICY },
    });

    const response = await toolSet.listTools();

    expect(initInfoOfList(response)).toEqual({ ...INIT_INFO, approval_policies: { fast_time: SESSION_POLICY } });
  });

  it('attaches the policies when the priming listTools captured the first connect', async () => {
    const toolSet = makeToolSet({
      source: makeSource({ listInit: INIT_INFO }),
      approvalPolicies: { fast_time: SESSION_POLICY },
    });

    const response = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(initInfoOf(response)).toEqual({ ...INIT_INFO, approval_policies: { fast_time: SESSION_POLICY } });
  });

  it('attaches the policies when the source reports the connect on the call itself', async () => {
    const toolSet = makeToolSet({
      source: makeSource({ callInit: INIT_INFO }),
      approvalPolicies: { fast_time: SESSION_POLICY },
    });

    const response = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(initInfoOf(response)).toEqual({ ...INIT_INFO, approval_policies: { fast_time: SESSION_POLICY } });
  });

  it('leaves the init info untouched when no policy is held', async () => {
    const toolSet = makeToolSet({ source: makeSource({ listInit: INIT_INFO }) });

    const listed = await toolSet.listTools();
    const called = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(initInfoOfList(listed)).toEqual(INIT_INFO);
    expect(initInfoOf(called)).toEqual(INIT_INFO);
  });

  it('omits a policy that already expired, so it is not written back', async () => {
    const toolSet = makeToolSet({
      source: makeSource({ listInit: INIT_INFO }),
      approvalPolicies: {
        fast_time: { type: 'allow_session', expire_at: new Date(Date.now() - 60_000).toISOString() },
      },
    });

    const response = await toolSet.listTools();

    expect(initInfoOfList(response)).toEqual(INIT_INFO);
  });

  it.each(['listTools', 'callTool'] as const)(
    'drops policies for tools the server does not have once %s sees the list',
    async method => {
      const toolSet = makeToolSet({
        source: makeSource({ listInit: INIT_INFO }),
        approvalPolicies: { fast_time: SESSION_POLICY, ghost_tool: SESSION_POLICY },
      });
      expect(toolSet.mayHaveTool('ghost_tool')).toBe(true);

      const initInfo =
        method === 'listTools'
          ? initInfoOfList(await toolSet.listTools())
          : initInfoOf(await toolSet.callTool({ name: 'fast_time', arguments: {} }));

      expect(initInfo).toEqual({ ...INIT_INFO, approval_policies: { fast_time: SESSION_POLICY } });
      expect(toolSet.mayHaveTool('ghost_tool')).toBe(false);
      expect(toolSet.mayHaveTool('fast_time')).toBe(true);
    },
  );

  it('reports no init info when the source did not connect', async () => {
    const toolSet = makeToolSet({ source: makeSource({}), approvalPolicies: { fast_time: SESSION_POLICY } });

    const listed = await toolSet.listTools();
    const called = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(initInfoOfList(listed)).toBeUndefined();
    expect(initInfoOf(called)).toBeUndefined();
  });
});
