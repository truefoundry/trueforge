import { TrueFoundrySystemToolInfoSchema } from '../../../src/core/llm/LLMTypes';
import { toToolCallInfo } from '../../../src/core/runtime/contextUtils';

describe('toToolCallInfo', () => {
  it('copies the server name onto a system tool label', () => {
    expect(
      toToolCallInfo({
        type: 'truefoundry-system',
        mcp_server_id: 'trueforge:mcp',
        mcp_server_name: 'trueforge:mcp',
        original_tool_name: 'update_current_session',
      }),
    ).toEqual({
      type: 'truefoundry-system',
      name: 'update_current_session',
      server_name: 'trueforge:mcp',
    });
  });

  it('keeps the MCP server id and name on an MCP tool label', () => {
    expect(
      toToolCallInfo({
        type: 'mcp',
        mcp_server_id: 'srv-1',
        mcp_server_name: 'github',
        original_tool_name: 'create_issue',
      }),
    ).toEqual({
      type: 'mcp',
      name: 'create_issue',
      server_id: 'srv-1',
      server_name: 'github',
    });
  });
});

describe('TrueFoundrySystemToolInfoSchema', () => {
  it('rejects a system tool label that has no server name', () => {
    expect(
      TrueFoundrySystemToolInfoSchema.safeParse({
        type: 'truefoundry-system',
        name: 'ask_user_question',
      }).success,
    ).toBe(false);
  });

  it('accepts a system tool label that names its server', () => {
    expect(
      TrueFoundrySystemToolInfoSchema.parse({
        type: 'truefoundry-system',
        name: 'update_current_session',
        server_name: 'trueforge:mcp',
      }),
    ).toEqual({
      type: 'truefoundry-system',
      name: 'update_current_session',
      server_name: 'trueforge:mcp',
    });
  });
});
