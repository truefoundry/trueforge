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

const LARGE_CONTENT = 'x'.repeat(50_000);

function makeToolResult(toolSet: IToolSet, name: string): ToolCallResult {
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
    startedAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
    execDurationMs: null,
  };
}

describe('LargeToolResponse sandbox object identity (ISSUE-035)', () => {
  it('classifies only the exact Sandbox instance as sandbox category', async () => {
    const sandbox = makeStubPublicSandbox();
    const sandboxNamedMcp = makeMockIMCPServer({ name: 'sandbox', preload: true });

    const processor = largeToolResponse({
      dynamicSubAgentsPresent: false,
      settings: { individualTokenThreshold: 100, totalTokenThreshold: 200 },
      logger: silentLogger,
    }).toolResponseProcessors?.[0];
    expect(processor).toBeDefined();
    if (!processor) throw new Error('expected largeToolResponse processor');

    const sandboxResult = makeToolResult(sandbox, 'exec');
    const mcpResult = makeToolResult(sandboxNamedMcp, 'search');

    await processor.process([sandboxResult, mcpResult], {
      threadId: 'main',
      sandbox,
      currentContextUsage: getEmptyCurrentContextUsage(),
      context: [],
      model: { client: makeMockILLM(), name: TEST_MODEL_NAME },
      autoRouted: false,
      decision: null,
    });

    expect(sandboxResult.message.content).toContain('It MUST write the full output to a file');
    expect(sandboxResult.message.content).toContain('character tool call response limit');
    expect(sandboxResult.message.content).toMatch(/Content too big \([^;]+;/);
    expect(mcpResult.message.content).not.toContain('It MUST write the full output to a file');
    expect(mcpResult.message.content).toMatch(/Content too big \([^;]+;/);
  });
});
