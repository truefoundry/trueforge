import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import type { MCPServerInitInfo } from '../../../src/core/events/schema';
import type { MappedMCPTool } from '../../../src/core/mcp/convertMCPServers';
import { executeToolCalls } from '../../../src/core/mcp/executeToolCalls';
import type { ToolSource } from '../../../src/core/mcp/IMCPServer';
import { toolResultResponse } from '../../../src/core/mcp/IMCPServer';
import { ToolSet } from '../../../src/core/mcp/ToolSet';
import { CALL_TOOL_NAME, DeferredTool } from '../../../src/core/runtime/DeferredTool';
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

  it('keeps embedded resources and marks images when a result also has text', async () => {
    const toolSet = makeMockIMCPServer({ name: 'srv', preload: true });
    toolSet.callTool = jest.fn(() =>
      Promise.resolve({
        ...toolResultResponse({ text: 'downloaded file' }),
        result: {
          content: [
            { type: 'text' as const, text: 'downloaded file' },
            { type: 'resource' as const, resource: { uri: 'repo://README.md', text: 'FILE BODY' } },
            { type: 'image' as const, data: 'aGVsbG8=', mimeType: 'image/png' },
            {
              type: 'resource_link' as const,
              uri: 'repo://report.pdf',
              name: 'report.pdf',
              description: 'Quarterly report',
              mimeType: 'application/pdf',
              size: 2048,
            },
          ],
        },
      }),
    );
    const toolMapping = new Map<string, MappedMCPTool>([['fetch', { toolSet, originalToolName: 'fetch' }]]);

    const { toolCallResults } = await executeToolCalls({
      assistantMessage: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'fetch', arguments: '{}' },
            tool_info: { type: 'mcp', mcp_server_id: 'srv', mcp_server_name: 'srv', original_tool_name: 'fetch' },
          },
        ],
      },
      toolMapping,
      threadId: 'thread-1',
      approvalDecisions: new Map(),
    });

    const content = toolCallResults[0]?.message.content;
    expect(content).toContain('downloaded file');
    expect(content).toContain('FILE BODY');
    expect(content).toContain('[image/png image omitted]');
    expect(content).not.toContain('aGVsbG8=');
    // A link is all the model gets (there is no resource-read path), so its metadata must reach it.
    for (const field of ['repo://report.pdf', 'report.pdf', 'Quarterly report', 'application/pdf', '2048']) {
      expect(content).toContain(field);
    }
  });

  // A deferred server is reached through deferred-tools' call_tool, so the init info and the tool
  // set in the mapping belong to different servers. The record must still carry the real server's
  // policies, since the durable write replaces the whole mcp_servers entry.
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
              mcp_server_id: 'deferred-tools',
              mcp_server_name: 'deferred-tools',
              original_tool_name: CALL_TOOL_NAME,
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
});
