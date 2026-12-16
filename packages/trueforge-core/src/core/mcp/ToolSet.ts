import type { CallToolRequest, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { McpConnectionError } from '../errors';
import type { MCPServerInitInfo, ToolApprovalPolicy } from '../events/schema';
import type { InternalToolCallInfo } from '../llm/LLMTypes';
import {
  isAuthRequired,
  isCallToolResponseResult,
  toolResultResponse,
  type AgentToolSchema,
  type CallToolResponse,
  type IToolSet,
  type ListToolsResponse,
  type ToolCallContext,
  type ToolSource,
} from './IMCPServer';
import { ToolSelectorPolicy, type ToolSelectorConfig } from './ToolSelectorPolicy';

/**
 * Per-agent {@link IToolSet} view over a shared, policy-free {@link ToolSource}, applying the
 * enable/disable/preload/approval selectors. Many can wrap one source without policy bleed.
 */
export class ToolSet implements IToolSet {
  readonly name: string;
  readonly id: string;
  readonly description?: string | undefined;

  get serverClass() {
    return this.source.serverClass;
  }
  readonly preload: boolean;
  readonly hasPreloadedTools: boolean;
  private readonly source: ToolSource;
  private readonly toolSelectorPolicy: ToolSelectorPolicy;
  readonly supportsApprovals = true;
  private readonly approvalPolicies = new Map<string, ToolApprovalPolicy>();

  static isPolicyApplicable(policy: ToolApprovalPolicy, asOf: Date): boolean {
    return policy.expire_at === undefined || new Date(policy.expire_at).getTime() > asOf.getTime();
  }

  constructor(params: {
    source: ToolSource;
    selectors: ToolSelectorConfig;
    preload: boolean;
    approvalPolicies: Record<string, ToolApprovalPolicy> | undefined;
  }) {
    this.source = params.source;
    this.name = params.source.name;
    this.id = params.source.id;
    this.description = params.source.description;
    this.toolSelectorPolicy = new ToolSelectorPolicy({
      selectors: params.selectors,
      preload: params.preload,
    });
    this.preload = this.toolSelectorPolicy.preload;
    this.hasPreloadedTools = this.toolSelectorPolicy.hasPreloadedTools;
    // Drop already-expired policies carried forward from the previous snapshot so
    // dead policies don't accumulate and get re-persisted turn after turn.
    const asOf = new Date();
    for (const [toolName, policy] of Object.entries(params.approvalPolicies ?? {})) {
      if (ToolSet.isPolicyApplicable(policy, asOf)) {
        this.approvalPolicies.set(toolName, policy);
      }
    }
  }

  getAllowedToolNamesForSandbox(): string[] | undefined {
    return this.toolSelectorPolicy.allowedNamesForSandbox();
  }

  // Last write wins for a given tool.
  setApprovalPolicy(toolName: string, policy: ToolApprovalPolicy): void {
    this.approvalPolicies.set(toolName, policy);
  }

  getApprovalPolicies(): Record<string, ToolApprovalPolicy> {
    return Object.fromEntries(this.approvalPolicies);
  }

  hasApplicableApprovalPolicy(toolName: string): boolean {
    const policy = this.approvalPolicies.get(toolName);
    return policy !== undefined && ToolSet.isPolicyApplicable(policy, new Date());
  }

  async listTools(): Promise<ListToolsResponse> {
    const response = await this.source.listTools();
    if (isAuthRequired(response)) {
      return response;
    }

    const tools = response.result.tools;
    const missingTools = this.toolSelectorPolicy.missingEnableLiterals(tools);
    if (missingTools.length > 0) {
      throw new McpConnectionError(
        `Requested tools not found in MCP server ${this.name}: ${missingTools.join(', ')}`,
        422,
      );
    }

    this.assertApprovalNamesKnown(tools);

    return {
      result: { tools: this.toolSelectorPolicy.filterAndAnnotate(tools) },
      newConnectionInfo: this.withApprovalPolicies(response.newConnectionInfo),
    };
  }

  async callTool(params: CallToolRequest['params'], context?: ToolCallContext): Promise<CallToolResponse> {
    const decision = context?.approvalDecision;
    // Prime the source and surface auth-required before the annotation-based allow/approval checks
    // (which would otherwise see missing annotations and wrongly 403).
    const listResponse = await this.source.listTools();
    if (isAuthRequired(listResponse)) {
      return listResponse;
    }
    // Deferred servers (preload: false) and Code Mode reach a tool without the listTools() above,
    // so the approval names are checked here too: a misspelt name must fail closed, not run unapproved.
    this.assertApprovalNamesKnown(listResponse.result.tools);
    const annotations = findAnnotations(listResponse.result.tools, params.name);

    await this.assertToolAllowed(params.name, annotations);

    const tool_info = await this.buildToolCallInfo(params, annotations);
    if (!decision && tool_info.is_approval_required) {
      return { approvalRequired: { tool_info } };
    }

    if (decision?.status === 'deny') {
      const reason = decision.reason ?? 'no reason provided';
      return toolResultResponse({
        text: JSON.stringify({ error: `User denied tool call: ${reason}` }),
        isError: true,
      });
    }

    const response = await this.source.callTool(params, context);
    // Auth, approval, client-side and sub-agent responses carry no connection record to relay.
    if (!isCallToolResponseResult(response)) {
      return response;
    }
    // The priming listTools() above usually opened the connection, so the first-connect record
    // sits on `listResponse`; the call itself sees an open connection and reports none.
    const newConnectionInfo = this.withApprovalPolicies(response.newConnectionInfo ?? listResponse.newConnectionInfo);
    return { ...response, newConnectionInfo };
  }

  async toolCallInfo(
    params: CallToolRequest['params'],
    resolveUnderlyingTool?: boolean,
  ): Promise<InternalToolCallInfo> {
    const annotations = await this.resolveAnnotations(params.name);
    return this.buildToolCallInfo(params, annotations, resolveUnderlyingTool);
  }

  identifyToolCall(params: CallToolRequest['params']): Promise<InternalToolCallInfo> {
    return this.source.toolCallInfo(params);
  }

  /** Throws if require_approval_for_tools names a tool the server does not have (tags such as @write are fine). */
  private assertApprovalNamesKnown(tools: AgentToolSchema[]): void {
    const unknownApprovalTools = this.toolSelectorPolicy.missingApprovalLiterals(tools);
    if (unknownApprovalTools.length > 0) {
      throw new McpConnectionError(
        `Unknown tool(s) in require_approval_for_tools for MCP server ${this.name}: ${unknownApprovalTools.join(', ')}. ` +
          // Only tools this agent may use are named: hidden ones (enable_tools/disable_tools) stay hidden.
          `Available tools: ${this.toolSelectorPolicy.allowedToolNames(tools).join(', ')}`,
        422,
      );
    }
  }

  private async assertToolAllowed(toolName: string, annotations: ToolAnnotations | undefined): Promise<void> {
    const allowed = await this.toolSelectorPolicy.isAllowed(toolName, () => Promise.resolve(annotations));
    if (!allowed) {
      throw new McpConnectionError(`Tool '${toolName}' is not allowed on MCP server ${this.name}`, 403);
    }
  }

  private async buildToolCallInfo(
    params: CallToolRequest['params'],
    annotations: ToolAnnotations | undefined,
    resolveUnderlyingTool?: boolean,
  ): Promise<InternalToolCallInfo> {
    return {
      ...(await this.source.toolCallInfo(params, resolveUnderlyingTool)),
      is_approval_required:
        this.toolSelectorPolicy.requiresApproval(params.name, annotations) &&
        !this.hasApplicableApprovalPolicy(params.name),
    };
  }

  // Durable writes replace an mcp_servers entry wholesale, so an init record that omits the
  // policies erases them. Attach them here, at the only place that owns both, so the record stays
  // correct however many tool sets relay it.
  private withApprovalPolicies(init: MCPServerInitInfo | undefined): MCPServerInitInfo | undefined {
    if (!init) {
      return undefined;
    }
    const approvalPolicies = this.getApprovalPolicies();
    return Object.keys(approvalPolicies).length > 0 ? { ...init, approval_policies: approvalPolicies } : init;
  }

  private async resolveAnnotations(toolName: string): Promise<ToolAnnotations | undefined> {
    const listResponse = await this.source.listTools();
    if (isAuthRequired(listResponse)) {
      return undefined;
    }
    this.assertApprovalNamesKnown(listResponse.result.tools);
    return findAnnotations(listResponse.result.tools, toolName);
  }
}

function findAnnotations(tools: AgentToolSchema[], toolName: string): ToolAnnotations | undefined {
  return tools.find(t => t.name === toolName)?.annotations;
}
