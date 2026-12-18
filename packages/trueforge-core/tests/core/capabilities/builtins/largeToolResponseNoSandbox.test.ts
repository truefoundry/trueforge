import { largeToolResponse } from '../../../../src/core/capabilities/builtins/LargeToolResponse';
import type { IToolSet } from '../../../../src/core/mcp/IMCPServer';
import type { ToolCallResult } from '../../../../src/core/mcp/executeToolCalls';
import { getEmptyCurrentContextUsage } from '../../../../src/core/runtime/contextUsage';
import {
  makeMockILLM,
  makeMockIMCPServer,
  makeSilentLogger,
  makeStubPublicSandbox,
  TEST_MODEL_NAME,
} from '../../harnessMocks';

const silentLogger = makeSilentLogger();
const LARGE_CONTENT = 'a'.repeat(50_000);

function makeMcpToolResult(toolSet: IToolSet, name: string): ToolCallResult {
  return {
    message: {
      role: 'tool',
      tool_call_id: 'call-1',
      content: LARGE_CONTENT,
    },
    info: {
      toolSet,
      originalToolName: name,
    },
    failure: false,
    isStructuredContent: false,
    completedAt: new Date().toISOString(),
  };
}

describe('LargeToolResponse without a sandbox', () => {
  it('omits sub-agent delegation guidance and warns against repeating the same call', async () => {
    const mcpServer = makeMockIMCPServer({ name: 'payment-tools', preload: true });
    const processor = largeToolResponse({
      dynamicSubAgentsPresent: true,
      settings: { individualTokenThreshold: 100, totalTokenThreshold: 200 },
      logger: silentLogger,
    }).toolResponseProcessors?.[0];
    expect(processor).toBeDefined();
    if (!processor) throw new Error('expected largeToolResponse processor');

    const result = makeMcpToolResult(mcpServer, 'check_payment_pack');

    await processor.process([result], {
      threadId: 'main',
      sandbox: undefined,
      currentContextUsage: getEmptyCurrentContextUsage(),
      context: [],
      model: { client: makeMockILLM(), name: TEST_MODEL_NAME },
      autoRouted: false,
      decision: null,
    });

    expect(result.message.content).toContain('It MUST NOT repeat the exact same tool call with the same arguments');
    expect(result.message.content).not.toContain('delegating to a sub-agent');
    expect(result.message.content).toContain('Preview (first and last');
  });

  it('keeps sub-agent guidance when a sandbox is available', async () => {
    const sandbox = makeStubPublicSandbox();
    const mcpServer = makeMockIMCPServer({ name: 'payment-tools', preload: true });
    const processor = largeToolResponse({
      dynamicSubAgentsPresent: true,
      settings: { individualTokenThreshold: 100, totalTokenThreshold: 200 },
      logger: silentLogger,
    }).toolResponseProcessors?.[0];
    expect(processor).toBeDefined();
    if (!processor) throw new Error('expected largeToolResponse processor');

    const result = makeMcpToolResult(mcpServer, 'check_payment_pack');

    await processor.process([result], {
      threadId: 'main',
      sandbox,
      currentContextUsage: getEmptyCurrentContextUsage(),
      context: [],
      model: { client: makeMockILLM(), name: TEST_MODEL_NAME },
      autoRouted: false,
      decision: null,
    });

    expect(result.message.content).toContain('delegating to a sub-agent');
    expect(result.message.content).not.toContain('It MUST NOT repeat the exact same tool call with the same arguments');
  });

  it('allows retrying on its own when blocked only by the combined parallel limit', async () => {
    const mcpServer = makeMockIMCPServer({ name: 'payment-tools', preload: true });
    const processor = largeToolResponse({
      dynamicSubAgentsPresent: true,
      settings: { individualTokenThreshold: 100, totalTokenThreshold: 150 },
      logger: silentLogger,
    }).toolResponseProcessors?.[0];
    expect(processor).toBeDefined();
    if (!processor) throw new Error('expected largeToolResponse processor');

    const resultA = makeMcpToolResult(mcpServer, 'tool_a');
    const resultB = makeMcpToolResult(mcpServer, 'tool_b');
    resultA.message.content = 'a'.repeat(320); // ~80 tokens (under 100, together > 150)
    resultB.message.content = 'b'.repeat(320);

    await processor.process([resultA, resultB], {
      threadId: 'main',
      sandbox: undefined,
      currentContextUsage: getEmptyCurrentContextUsage(),
      context: [],
      model: { client: makeMockILLM(), name: TEST_MODEL_NAME },
      autoRouted: false,
      decision: null,
    });

    expect(resultB.message.content).toContain('MAY retry this call on its own');
    expect(resultB.message.content).not.toContain(
      'It MUST NOT repeat the exact same tool call with the same arguments',
    );
  });
});
