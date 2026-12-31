import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import type { MCPServerInitInfo } from '../../../src/core/events/schema';
import type { MappedMCPTool } from '../../../src/core/mcp/convertMCPServers';
import { executeToolCalls } from '../../../src/core/mcp/executeToolCalls';
import type { ToolSource } from '../../../src/core/mcp/IMCPServer';
import { toolResultResponse } from '../../../src/core/mcp/IMCPServer';
import { ToolSet } from '../../../src/core/mcp/ToolSet';
import { CALL_TOOL_NAME, DeferredTool, LIST_TOOLS_NAME } from '../../../src/core/runtime/DeferredTool';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';
import { makeMockIMCPServer, makeSilentLogger } from '../harnessMocks';

describe('executeToolCalls', () => {
  it('reports invalid tool-arg JSON as a parse failure without calling the tool', async () => {
    const toolSet = makeMockIMCPServer({ name: 'srv', preload: true });
    const toolMapping = new Map<string, MappedMCPTool>([['search', { toolSet, originalToolName: 'search' }]]);

    const { toolCallResults } = await executeToolCalls({
      assistantMessage: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'search', arguments: '{"q":' },
            tool_info: {
              type: 'mcp',
              mcp_server_id: 'srv',
              mcp_server_name: 'srv',
              original_tool_name: 'search',
            },
          },
        ],
      },
      toolMapping,
      threadId: 'thread-1',
      approvalDecisions: new Map(),
    });

    expect(toolSet.callTool).not.toHaveBeenCalled();
    expect(toolCallResults).toHaveLength(1);
    expect(toolCallResults[0]?.failure).toBe(true);
    expect(toolCallResults[0]?.message.content).toContain('Failed to parse tool call arguments as JSON');
  });

  it('keeps failure false when the tool result is an error', async () => {
    const toolSet = makeMockIMCPServer({ name: 'srv', preload: true });
    toolSet.toolCallInfo = jest.fn(() =>
      Promise.resolve({
        type: 'mcp',
        mcp_server_id: 'srv',
        mcp_server_name: 'srv',
        original_tool_name: 'search',
      }),
    );
    toolSet.callTool = jest.fn(() => Promise.resolve(toolResultResponse({ text: 'bad', isError: true })));
    const toolMapping = new Map<string, MappedMCPTool>([['search', { toolSet, originalToolName: 'search' }]]);

    const { toolCallResults } = await executeToolCalls({
      assistantMessage: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'search', arguments: '{}' },
            tool_info: {
              type: 'mcp',
              mcp_server_id: 'srv',
              mcp_server_name: 'srv',
              original_tool_name: 'search',
            },
          },
        ],
      },
      toolMapping,
      threadId: 'thread-1',
      approvalDecisions: new Map(),
    });

    expect(toolCallResults[0]?.failure).toBe(false);
  });

  it('refuses a call whose recorded destination no longer matches the tool', async () => {
    const toolSet = makeMockIMCPServer({ name: 'srv', preload: true });
    toolSet.toolCallInfo = jest.fn(() =>
      Promise.resolve({
        type: 'mcp',
        mcp_server_id: 'other',
        mcp_server_name: 'other',
        original_tool_name: 'search',
      }),
    );
    const toolMapping = new Map<string, MappedMCPTool>([['search', { toolSet, originalToolName: 'search' }]]);

    const { toolCallResults } = await executeToolCalls({
      assistantMessage: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'search', arguments: '{}' },
            tool_info: {
              type: 'mcp',
              mcp_server_id: 'srv',
              mcp_server_name: 'srv',
              original_tool_name: 'search',
            },
          },
        ],
      },
      toolMapping,
      threadId: 'thread-1',
      approvalDecisions: new Map(),
    });

    expect(toolSet.callTool).not.toHaveBeenCalled();
    expect(toolCallResults[0]?.failure).toBe(true);
    expect(toolCallResults[0]?.message.content).toContain('destination changed');
  });

  // A deferred server is reached through deferred-tools' call_tool. The persisted call records the
  // resolved destination (the real server), while the mapping entry stays deferred-tools. The init
  // record must still carry that server's policies, since the durable write replaces the whole
  // mcp_servers entry.
  it('keeps the approval policies of a server called through deferred-tools', async () => {
    const initInfo: MCPServerInitInfo = {
      id: 'slow-mcp',
      name: 'slow-mcp',
      session_id: 'sess-1',
      transport_type: 'streamable-http',
    };
    const source: ToolSource = {
      name: 'slow-mcp',
      id: 'slow-mcp',
      serverClass: 'remote',
      listTools: () =>
        Promise.resolve({
          result: { tools: [{ name: 'fast_time', inputSchema: { type: 'object' as const }, preload: false }] },
          newConnectionInfo: initInfo,
        }),
      callTool: () => Promise.resolve({ ...toolResultResponse({ text: 'ok' }), newConnectionInfo: undefined }),
      toolCallInfo: (request: CallToolRequest['params']) =>
        Promise.resolve({
          type: 'mcp' as const,
          mcp_server_id: 'slow-mcp',
          mcp_server_name: 'slow-mcp',
          original_tool_name: request.name,
        }),
    };
    const slowMcp = new ToolSet({
      source,
      selectors: { enableTools: ['@all'], disableTools: [], preloadTools: [], requireApprovalForTools: ['@all'] },
      preload: false,
      approvalPolicies: { fast_time: { type: 'allow_session' } },
      approvalAutoResponse: undefined,
      mcpAuthAutoResponse: undefined,
    });
    const deferredTools = new DeferredTool([slowMcp], { tracing: NOOP_AGENT_TRACING, logger: makeSilentLogger() });
    const toolMapping = new Map<string, MappedMCPTool>([
      [CALL_TOOL_NAME, { toolSet: deferredTools, originalToolName: CALL_TOOL_NAME }],
    ]);

    const { initializationInfo } = await executeToolCalls({
      assistantMessage: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: {
              name: CALL_TOOL_NAME,
              arguments: JSON.stringify({ mcp_server: 'slow-mcp', tool_name: 'fast_time', input: {} }),
            },
            tool_info: {
              type: 'mcp',
              mcp_server_id: 'slow-mcp',
              mcp_server_name: 'slow-mcp',
              original_tool_name: 'fast_time',
              is_deferred: true,
            },
          },
        ],
      },
      toolMapping,
      threadId: 'thread-1',
      approvalDecisions: new Map(),
    });

    expect(initializationInfo).toEqual([{ ...initInfo, approval_policies: { fast_time: { type: 'allow_session' } } }]);
  });

  it('throws from listTools, but answers callTool, when the server cannot ask for sign-in', async () => {
    const authRequired = { servers: [{ id: 'github', name: 'github', auth_url: 'https://example.com/oauth' }] };
    const source: ToolSource = {
      name: 'github',
      id: 'github',
      serverClass: 'remote',
      listTools: () => Promise.resolve({ authRequired }),
      callTool: () => Promise.resolve({ authRequired }),
      toolCallInfo: () => Promise.reject(new Error('not used')),
    };
    const github = new ToolSet({
      source,
      selectors: { enableTools: ['@all'], disableTools: [], preloadTools: [], requireApprovalForTools: [] },
      preload: true,
      approvalPolicies: undefined,
      mcpAuthAutoResponse: { status: 'deny', reason: 'nobody to ask' },
      approvalAutoResponse: undefined,
    });

    await expect(github.listTools()).rejects.toThrow('nobody to ask');
    await expect(github.callTool({ name: 'any', arguments: {} })).resolves.toEqual({
      message: expect.stringContaining('nobody to ask'),
    });
  });

  it.each([
    { mcpAuthAutoResponse: undefined, asksUser: true, content: 'Waiting for user to authenticate' },
    {
      mcpAuthAutoResponse: { status: 'deny' as const, reason: 'not authenticated' },
      asksUser: false,
      content: 'not authenticated',
    },
  ])(
    'asks the user to authenticate a deferred server only without an auto response (asks: $asksUser)',
    async ({ mcpAuthAutoResponse, asksUser, content }) => {
      const authRequired = { servers: [{ id: 'github', name: 'github', auth_url: 'https://example.com/oauth' }] };
      const source: ToolSource = {
        name: 'github',
        id: 'github',
        serverClass: 'remote',
        listTools: () => Promise.resolve({ authRequired }),
        callTool: () => Promise.resolve({ authRequired }),
        toolCallInfo: () => Promise.reject(new Error('not used')),
      };
      const github = new ToolSet({
        source,
        selectors: { enableTools: ['@all'], disableTools: [], preloadTools: [], requireApprovalForTools: [] },
        preload: false,
        approvalPolicies: undefined,
        mcpAuthAutoResponse,
        approvalAutoResponse: undefined,
      });
      const deferredTools = new DeferredTool([github], { tracing: NOOP_AGENT_TRACING, logger: makeSilentLogger() });
      const tool_info = await deferredTools.toolCallInfo({ name: LIST_TOOLS_NAME, arguments: {} });

      const { toolCallResults, authRequirementInfo } = await executeToolCalls({
        assistantMessage: {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: LIST_TOOLS_NAME, arguments: JSON.stringify({ mcp_server: 'github' }) },
              tool_info,
            },
          ],
        },
        toolMapping: new Map([[LIST_TOOLS_NAME, { toolSet: deferredTools, originalToolName: LIST_TOOLS_NAME }]]),
        threadId: 'thread-1',
        approvalDecisions: new Map(),
      });

      expect(authRequirementInfo).toEqual(asksUser ? [authRequired] : []);
      expect(toolCallResults[0]?.message.content).toContain(content);
      expect(toolCallResults[0]?.message.content).not.toContain('https://example.com/oauth');
    },
  );
});
