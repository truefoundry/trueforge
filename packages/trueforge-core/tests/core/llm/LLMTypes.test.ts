import { InternalToolCallInfoSchema, ToolInfoSchema } from '../../../src/core/llm/LLMTypes';
import { toToolCallInfo } from '../../../src/core/runtime/contextUtils';

describe('system tool info type', () => {
  it.each(['truefoundry-system', 'trueforge-system'] as const)('accepts %s on the wire tool info', type => {
    expect(ToolInfoSchema.parse({ type, name: 'ask_user_question' })).toEqual({ type, name: 'ask_user_question' });
  });

  it.each(['truefoundry-system', 'trueforge-system'] as const)(
    'maps internal %s tool info to a system tool without server fields',
    type => {
      const internal = InternalToolCallInfoSchema.parse({
        type,
        mcp_server_id: '',
        mcp_server_name: '',
        original_tool_name: 'ask_user_question',
      });
      expect(toToolCallInfo(internal)).toEqual({ type, name: 'ask_user_question' });
    },
  );

  it('rejects an unknown system tool type', () => {
    expect(ToolInfoSchema.safeParse({ type: 'other-system', name: 'ask_user_question' }).success).toBe(false);
  });
});
