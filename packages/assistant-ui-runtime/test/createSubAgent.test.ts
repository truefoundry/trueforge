import { describe, expect, it } from 'vitest';
import { isCreateSubAgentToolCall } from '../src/createSubAgent.js';

describe('isCreateSubAgentToolCall', () => {
  it.each(['trueforge-system', 'truefoundry-system'])('recognises %s tool info', type => {
    expect(
      isCreateSubAgentToolCall({
        function: { name: 'call_tool', arguments: '{}' },
        toolInfo: { type, name: 'create_sub_agent' },
      }),
    ).toBe(true);
  });

  it('ignores a non-system tool with the same name', () => {
    expect(
      isCreateSubAgentToolCall({
        function: { name: 'call_tool', arguments: '{}' },
        toolInfo: { type: 'mcp', serverId: 'srv', serverName: 'linear', name: 'create_sub_agent' },
      }),
    ).toBe(false);
  });
});
