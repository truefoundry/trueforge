import type { MCPServerInitInfo } from '../../../src/core/events/schema';
import type { MappedMCPTool } from '../../../src/core/mcp/convertMCPServers';
import { executeToolCalls } from '../../../src/core/mcp/executeToolCalls';
import type { IToolSet } from '../../../src/core/mcp/IMCPServer';
import { toolResultResponse } from '../../../src/core/mcp/IMCPServer';
import { makeMockIMCPServer } from '../harnessMocks';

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

  it('carries the tool set approval policies onto init info from the call path', async () => {
    const initInfo: MCPServerInitInfo = { id: 'srv', name: 'srv', session_id: 'sess-1' };
    const toolSet: IToolSet = { ...makeMockIMCPServer({ name: 'srv', preload: false }), supportsApprovals: true };
    toolSet.getApprovalPolicies = jest.fn(() => ({ search: { type: 'allow_session' as const } }));
    // A non-preloaded server first connects here, not in the preload listTools().
    toolSet.callTool = jest.fn(() =>
      Promise.resolve({ ...toolResultResponse({ text: 'ok' }), wasInitialized: initInfo }),
    );
    const toolMapping = new Map<string, MappedMCPTool>([['search', { toolSet, originalToolName: 'search' }]]);

    const { initializationInfo } = await executeToolCalls({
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

    expect(initializationInfo).toEqual([{ ...initInfo, approval_policies: { search: { type: 'allow_session' } } }]);
  });
});
