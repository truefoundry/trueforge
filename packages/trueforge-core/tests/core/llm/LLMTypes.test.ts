import { InternalToolCallInfoSchema, ToolInfoSchema } from '../../../src/core/llm/LLMTypes';
import { toToolCallInfo } from '../../../src/core/runtime/contextUtils';

describe('system tool info type', () => {
  it.each(['truefoundry-system', 'trueforge-system'] as const)('accepts %s on the wire', type => {
    expect(
      ToolInfoSchema.parse({
        type,
        name: 'ask_user_question',
        server_name: 'sub_agents',
      }),
    ).toEqual({
      type,
      name: 'ask_user_question',
      server_name: 'sub_agents',
    });
  });

  it.each(['truefoundry-system', 'trueforge-system'] as const)(
    'accepts %s tool info saved before server names existed',
    type => {
      expect(ToolInfoSchema.parse({ type, name: 'ask_user_question' })).toEqual({ type, name: 'ask_user_question' });
    },
  );

  it('still requires a server name on MCP tool info', () => {
    expect(ToolInfoSchema.safeParse({ type: 'mcp', server_id: 'srv_1', name: 'create_issue' }).success).toBe(false);
  });

  it.each(['truefoundry-system', 'trueforge-system'] as const)(
    'maps internal %s tool info to the canonical system tool type',
    type => {
      const internal = InternalToolCallInfoSchema.parse({
        type,
        mcp_server_id: '',
        mcp_server_name: 'sub_agents',
        original_tool_name: 'ask_user_question',
      });
      expect(toToolCallInfo(internal)).toEqual({
        type: 'truefoundry-system',
        name: 'ask_user_question',
        server_name: 'sub_agents',
      });
    },
  );

  it('rejects an unknown system tool type', () => {
    expect(ToolInfoSchema.safeParse({ type: 'other-system', name: 'ask_user_question' }).success).toBe(false);
  });
});
