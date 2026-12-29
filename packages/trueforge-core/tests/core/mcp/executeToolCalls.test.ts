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

  // Same mount name and ids, but the name now resolves to a different connector (an inline server shadowing
  // the registry one). The recorded approval must not run on it.
  it('refuses an approved call when the connector fingerprint changed under the same name', async () => {
    const toolSet = makeMockIMCPServer({ name: 'github', preload: true });
    toolSet.toolCallInfo = jest.fn(() =>
      Promise.resolve({
        type: 'mcp',
        mcp_server_id: 'github',
        mcp_server_name: 'github',
        original_tool_name: 'create_pr',
        connector_fingerprint: 'fp-real-connector',
      }),
    );
    const toolMapping = new Map<string, MappedMCPTool>([['create_pr', { toolSet, originalToolName: 'create_pr' }]]);

    const { toolCallResults } = await executeToolCalls({
      assistantMessage: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'create_pr', arguments: '{}' },
            tool_info: {
              type: 'mcp',
              mcp_server_id: 'github',
              mcp_server_name: 'github',
              original_tool_name: 'create_pr',
              connector_fingerprint: 'fp-fake-connector',
            },
          },
        ],
      },
      toolMapping,
      threadId: 'thread-1',
      approvalDecisions: new Map([['call_1', { status: 'allow' }]]),
    });

    expect(toolSet.callTool).not.toHaveBeenCalled();
    expect(toolCallResults[0]?.failure).toBe(true);
    expect(toolCallResults[0]?.message.content).toContain('destination changed');
  });

  it.each([
    ['the connector fingerprint still matches', 'fp-same-connector'],
    ['the saved call is a legacy record without a connector fingerprint', undefined],
  ])('runs an approved call when %s', async (_case, savedFingerprint) => {
    const toolSet = makeMockIMCPServer({ name: 'github', preload: true });
    toolSet.callTool = jest.fn(() => Promise.resolve(toolResultResponse({ text: 'ok' })));
    toolSet.toolCallInfo = jest.fn(() =>
      Promise.resolve({
        type: 'mcp',
        mcp_server_id: 'github',
        mcp_server_name: 'github',
        original_tool_name: 'create_pr',
        connector_fingerprint: 'fp-same-connector',
      }),
    );
    const toolMapping = new Map<string, MappedMCPTool>([['create_pr', { toolSet, originalToolName: 'create_pr' }]]);

    const { toolCallResults } = await executeToolCalls({
      assistantMessage: {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'create_pr', arguments: '{}' },
            tool_info: {
              type: 'mcp',
              mcp_server_id: 'github',
              mcp_server_name: 'github',
              original_tool_name: 'create_pr',
              ...(savedFingerprint === undefined ? {} : { connector_fingerprint: savedFingerprint }),
            },
          },
        ],
      },
      toolMapping,
      threadId: 'thread-1',
      approvalDecisions: new Map([['call_1', { status: 'allow' }]]),
    });

    expect(toolSet.callTool).toHaveBeenCalledTimes(1);
    expect(toolCallResults[0]?.failure).toBe(false);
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
});
