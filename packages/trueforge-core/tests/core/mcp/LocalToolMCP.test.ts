import { z } from 'zod';
import type { MCPServerInitInfo } from '../../../src/core/events/schema';
import { toolResultResponse } from '../../../src/core/mcp/IMCPServer';
import { defineTool, LocalToolMCP, type ToolDefinition } from '../../../src/core/mcp/LocalToolMCP';
import type { AgentTracing } from '../../../src/core/tracing/AgentTracing';
import { NOOP_AGENT_TRACING } from '../../../src/core/tracing/NoopAgentTracing';

describe('defineTool inputSchema', () => {
  it('omits defaulted fields from required (input-oriented JSON Schema)', () => {
    const tool = defineTool({
      name: 'call_tool',
      description: 'Call a deferred tool',
      schema: z.object({
        mcp_server: z.string(),
        tool_name: z.string(),
        input: z.record(z.string(), z.unknown()).default({}),
      }),
      handler: async () => toolResultResponse({ text: 'ok' }),
    });

    expect(tool.inputSchema.type).toBe('object');
    expect(tool.inputSchema.required).toEqual(['mcp_server', 'tool_name']);
    expect(tool.inputSchema.properties).toHaveProperty('input');
  });

  it('keeps truly required fields in required', () => {
    const tool = defineTool({
      name: 'echo',
      description: 'Echo',
      schema: z.object({
        message: z.string(),
      }),
      handler: async () => toolResultResponse({ text: 'ok' }),
    });

    expect(tool.inputSchema.required).toEqual(['message']);
  });
});

class ListedTools extends LocalToolMCP {
  readonly name = 'local';
  readonly displayName = 'Local';

  constructor(private readonly tools: ToolDefinition[]) {
    super({ tracing: NOOP_AGENT_TRACING });
  }

  protected getTools(): ToolDefinition[] {
    return this.tools;
  }
}

describe('LocalToolMCP listTools', () => {
  it('keeps outputSchema and annotations on the listed tool', async () => {
    const outputSchema = { type: 'object' as const, properties: { text: { type: 'string' } } };
    const annotations = { readOnlyHint: true };
    const server = new ListedTools([
      {
        name: 'echo',
        description: 'Echo',
        inputSchema: { type: 'object' },
        outputSchema,
        annotations,
        execute: () => Promise.resolve(toolResultResponse({ text: 'ok' })),
      },
    ]);

    const listed = await server.listTools();
    expect(listed.result.tools).toEqual([
      {
        name: 'echo',
        description: 'Echo',
        inputSchema: { type: 'object' },
        outputSchema,
        annotations,
        preload: true,
      },
    ]);
  });

  it('omits outputSchema and annotations when the definition has neither', async () => {
    const server = new ListedTools([
      defineTool({
        name: 'echo',
        description: 'Echo',
        schema: z.object({ message: z.string() }),
        handler: () => Promise.resolve(toolResultResponse({ text: 'ok' })),
      }),
    ]);

    const listed = await server.listTools();
    const tool = listed.result.tools[0];
    expect(tool).toBeDefined();
    expect(tool).not.toHaveProperty('outputSchema');
    expect(tool).not.toHaveProperty('annotations');
  });
});

class TracedTools extends LocalToolMCP {
  readonly name = 'local';
  readonly displayName = 'Local';

  constructor(
    private readonly tools: ToolDefinition[],
    tracing: AgentTracing,
  ) {
    super({ tracing });
  }

  protected getTools(): ToolDefinition[] {
    return this.tools;
  }
}

describe('LocalToolMCP trace output', () => {
  it('leaves newConnectionInfo out of the trace but keeps it on the returned response', async () => {
    const outputs: string[] = [];
    const tracing: AgentTracing = {
      ...NOOP_AGENT_TRACING,
      withLocalToolSpan: (_input, operation) =>
        operation({ setOutput: output => outputs.push(output), setSandboxId: () => undefined }),
    };
    const newConnectionInfo: MCPServerInitInfo = {
      id: 'local',
      name: 'local',
      approval_policies: { echo: { type: 'allow_session' } },
    };
    const server = new TracedTools(
      [
        defineTool({
          name: 'echo',
          description: 'Echo',
          schema: z.object({ message: z.string() }),
          handler: () => Promise.resolve({ ...toolResultResponse({ text: 'ok' }), newConnectionInfo }),
        }),
      ],
      tracing,
    );

    const response = await server.callTool({ name: 'echo', arguments: { message: 'hi' } });

    expect(response).toMatchObject({ newConnectionInfo });
    expect(outputs).toHaveLength(1);
    expect(JSON.parse(outputs[0] ?? '{}')).not.toHaveProperty('newConnectionInfo');
    expect(outputs[0]).not.toContain('approval_policies');
  });
});
