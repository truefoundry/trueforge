import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import type { ApprovalDecision, MCPServerInitInfo, ToolApprovalPolicy } from '../../../src/core/events/schema';
import type { InternalToolCallInfo } from '../../../src/core/llm/LLMTypes';
import {
  isAuthRequired,
  isCallToolResponseResult,
  toolResultResponse,
  type CallToolResponse,
  type ListToolsResolvedResponse,
  type ListToolsResponse,
  type ToolSource,
} from '../../../src/core/mcp/IMCPServer';
import type { ToolSelectorConfig } from '../../../src/core/mcp/ToolSelectorPolicy';
import { ToolSet } from '../../../src/core/mcp/ToolSet';

const SELECTORS: ToolSelectorConfig = {
  enableTools: ['@all'],
  disableTools: [],
  preloadTools: [],
  requireApprovalForTools: [],
};

const INIT_INFO: MCPServerInitInfo = {
  id: 'slow-mcp',
  name: 'slow-mcp',
  session_id: 'sess-1',
  transport_type: 'streamable-http',
};

const SESSION_POLICY: ToolApprovalPolicy = { type: 'allow_session' };
const AUTO_DENY: ApprovalDecision = { status: 'deny', reason: 'nobody to ask' };

function makeSource(params: {
  listInit?: MCPServerInitInfo | undefined;
  callInit?: MCPServerInitInfo | undefined;
}): ToolSource {
  return {
    name: 'slow-mcp',
    id: 'slow-mcp',
    serverClass: 'remote',
    listTools: (): Promise<ListToolsResolvedResponse> =>
      Promise.resolve({
        result: { tools: [{ name: 'fast_time', inputSchema: { type: 'object' as const }, preload: true }] },
        newConnectionInfo: params.listInit,
      }),
    callTool: (): Promise<CallToolResponse> =>
      Promise.resolve({ ...toolResultResponse({ text: 'ok' }), newConnectionInfo: params.callInit }),
    toolCallInfo: (request: CallToolRequest['params']): Promise<InternalToolCallInfo> =>
      Promise.resolve({
        type: 'mcp',
        mcp_server_id: 'slow-mcp',
        mcp_server_name: 'slow-mcp',
        original_tool_name: request.name,
      }),
  };
}

function makeToolSet(params: {
  source: ToolSource;
  requireApprovalForTools?: string[] | undefined;
  approvalPolicies?: Record<string, ToolApprovalPolicy> | undefined;
  approvalAutoResponse?: ApprovalDecision | undefined;
}): ToolSet {
  return new ToolSet({
    source: params.source,
    selectors: { ...SELECTORS, requireApprovalForTools: params.requireApprovalForTools ?? [] },
    preload: false,
    approvalPolicies: params.approvalPolicies,
    approvalAutoResponse: params.approvalAutoResponse,
  });
}

function initInfoOf(response: CallToolResponse): MCPServerInitInfo | undefined {
  return isCallToolResponseResult(response) ? response.newConnectionInfo : undefined;
}

function initInfoOfList(response: ListToolsResponse): MCPServerInitInfo | undefined {
  return isAuthRequired(response) ? undefined : response.newConnectionInfo;
}

describe('ToolSet', () => {
  it('attaches the policies to the init info reported by listTools', async () => {
    const toolSet = makeToolSet({
      source: makeSource({ listInit: INIT_INFO }),
      approvalPolicies: { fast_time: SESSION_POLICY },
    });

    const response = await toolSet.listTools();

    expect(initInfoOfList(response)).toEqual({ ...INIT_INFO, approval_policies: { fast_time: SESSION_POLICY } });
  });

  it('attaches the policies when the priming listTools captured the first connect', async () => {
    const toolSet = makeToolSet({
      source: makeSource({ listInit: INIT_INFO }),
      approvalPolicies: { fast_time: SESSION_POLICY },
    });

    const response = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(initInfoOf(response)).toEqual({ ...INIT_INFO, approval_policies: { fast_time: SESSION_POLICY } });
  });

  it('attaches the policies when the source reports the connect on the call itself', async () => {
    const toolSet = makeToolSet({
      source: makeSource({ callInit: INIT_INFO }),
      approvalPolicies: { fast_time: SESSION_POLICY },
    });

    const response = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(initInfoOf(response)).toEqual({ ...INIT_INFO, approval_policies: { fast_time: SESSION_POLICY } });
  });

  it('leaves the init info untouched when no policy is held', async () => {
    const toolSet = makeToolSet({ source: makeSource({ listInit: INIT_INFO }) });

    const listed = await toolSet.listTools();
    const called = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(initInfoOfList(listed)).toEqual(INIT_INFO);
    expect(initInfoOf(called)).toEqual(INIT_INFO);
  });

  it('omits a policy that already expired, so it is not written back', async () => {
    const toolSet = makeToolSet({
      source: makeSource({ listInit: INIT_INFO }),
      approvalPolicies: {
        fast_time: { type: 'allow_session', expire_at: new Date(Date.now() - 60_000).toISOString() },
      },
    });

    const response = await toolSet.listTools();

    expect(initInfoOfList(response)).toEqual(INIT_INFO);
  });

  it('reports no init info when the source did not connect', async () => {
    const toolSet = makeToolSet({ source: makeSource({}), approvalPolicies: { fast_time: SESSION_POLICY } });

    const listed = await toolSet.listTools();
    const called = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(initInfoOfList(listed)).toBeUndefined();
    expect(initInfoOf(called)).toBeUndefined();
  });

  it('auto-denies a gated call without asking or running it', async () => {
    const source = makeSource({});
    const callTool = jest.spyOn(source, 'callTool');
    const toolSet = makeToolSet({ source, requireApprovalForTools: ['fast_time'], approvalAutoResponse: AUTO_DENY });

    const info = await toolSet.toolCallInfo({ name: 'fast_time', arguments: {} });
    const response = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(info.is_approval_required).toBe(false);
    expect(response).toMatchObject({
      result: { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'nobody to ask' }) }] },
    });
    expect(callTool).not.toHaveBeenCalled();
  });

  it('auto-allows a gated call without asking', async () => {
    const source = makeSource({});
    const callTool = jest.spyOn(source, 'callTool');
    const toolSet = makeToolSet({
      source,
      requireApprovalForTools: ['fast_time'],
      approvalAutoResponse: { status: 'allow' },
    });

    await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it('runs a tool that needs no approval when an auto response is set', async () => {
    const source = makeSource({});
    const callTool = jest.spyOn(source, 'callTool');
    const toolSet = makeToolSet({ source, approvalAutoResponse: AUTO_DENY });

    await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it('runs a gated tool the user already allowed for the session, despite an auto response', async () => {
    const source = makeSource({});
    const callTool = jest.spyOn(source, 'callTool');
    const toolSet = makeToolSet({
      source,
      requireApprovalForTools: ['fast_time'],
      approvalPolicies: { fast_time: SESSION_POLICY },
      approvalAutoResponse: AUTO_DENY,
    });

    await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it('asks for approval when no auto response is set', async () => {
    const source = makeSource({});
    const callTool = jest.spyOn(source, 'callTool');
    const toolSet = makeToolSet({ source, requireApprovalForTools: ['fast_time'] });

    const response = await toolSet.callTool({ name: 'fast_time', arguments: {} });

    expect(response).toMatchObject({ approvalRequired: { tool_info: { is_approval_required: true } } });
    expect(callTool).not.toHaveBeenCalled();
  });
});
