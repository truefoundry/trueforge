export const legacyModelMessage = {
  type: 'model.message',
  id: 'message-1',
  thread_id: 'main',
  created_at: '2026-12-01T00:00:00.000Z',
  tool_calls: [
    {
      id: 'call-trueforge',
      type: 'function',
      function: { name: 'update_current_session', arguments: '{}' },
      tool_info: { type: 'truefoundry-system', name: 'update_current_session' },
    },
    {
      id: 'call-sub-agent',
      type: 'function',
      function: { name: 'create_sub_agent', arguments: '{}' },
      tool_info: { type: 'truefoundry-system', name: 'create_sub_agent' },
    },
    {
      id: 'call-no-source',
      type: 'function',
      function: { name: 'unknown_builtin', arguments: '{}' },
      tool_info: { type: 'truefoundry-system', name: 'unknown_builtin' },
    },
    {
      id: 'call-mcp',
      type: 'function',
      function: { name: 'create_issue', arguments: '{}' },
      tool_info: { type: 'mcp', server_id: 'github-id', server_name: 'github', name: 'create_issue' },
    },
  ],
};

export const internalToolCallContext = {
  role: 'assistant',
  tool_calls: [
    {
      id: 'call-trueforge',
      type: 'function',
      function: { name: 'update_current_session', arguments: '{}' },
      tool_info: {
        type: 'truefoundry-system',
        mcp_server_id: 'trueforge:mcp',
        mcp_server_name: 'trueforge:mcp',
        original_tool_name: 'update_current_session',
      },
    },
    {
      id: 'call-sub-agent',
      type: 'function',
      function: { name: 'create_sub_agent', arguments: '{}' },
      tool_info: {
        type: 'truefoundry-system',
        mcp_server_id: 'sub_agents',
        mcp_server_name: 'sub_agents',
        original_tool_name: 'create_sub_agent',
      },
    },
  ],
};
