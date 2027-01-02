import type { CallToolRequest, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { McpConnectionError } from '../errors';
import type { ApprovalDecision, ApprovalDecisionDeny, MCPServerInitInfo, ToolApprovalPolicy } from '../events/schema';
import type { InternalToolCallInfo } from '../llm/LLMTypes';
import {
  isAuthRequired,
  isCallToolResponseResult,
  type AgentToolSchema,
  type AuthDisabledResponse,
  type AuthRequiredResponse,
  type CallToolResponse,
  type IToolSet,
  type ListToolsResponse,
  type ToolCallContext,
  type ToolSource,
} from './IMCPServer';
import { ToolSelectorPolicy, type ToolSelectorConfig } from './ToolSelectorPolicy';

type ApprovalOutcome = { status: 'allow' } | { status: 'ask' } | ApprovalDecisionDeny;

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
  private readonly approvalAutoResponse: ApprovalDecisionDeny | undefined;
  private readonly mcpAuthAutoResponse: ApprovalDecisionDeny | undefined;

  static isPolicyApplicable(policy: ToolApprovalPolicy, asOf: Date): boolean {
    return policy.expire_at === undefined || new Date(policy.expire_at).getTime() > asOf.getTime();
  }

  constructor(params: {
    source: ToolSource;
    selectors: ToolSelectorConfig;
    preload: boolean;
    approvalPolicies: Record<string, ToolApprovalPolicy> | undefined;
    approvalAutoResponse: ApprovalDecisionDeny | undefined;
    mcpAuthAutoResponse: ApprovalDecisionDeny | undefined;
  }) {
    this.source = params.source;
    this.approvalAutoResponse = params.approvalAutoResponse;
    this.mcpAuthAutoResponse = params.mcpAuthAutoResponse;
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
      if (this.mcpAuthAutoResponse === undefined) {
        return response;
      }
      throw new McpConnectionError(this.authDisabledMessage(this.mcpAuthAutoResponse), 401);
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
    // Prime the source and surface auth-required before the annotation-based allow/approval checks
    // (which would otherwise see missing annotations and wrongly 403).
    const listResponse = await this.source.listTools();
    if (isAuthRequired(listResponse)) {
      return this.onCallAuthRequired(listResponse);
    }
    // Deferred servers (preload: false) and Code Mode reach a tool without the listTools() above,
    // so the approval names are checked here too: a misspelt name must fail closed, not run unapproved.
    this.assertApprovalNamesKnown(listResponse.result.tools);
    const annotations = findAnnotations(listResponse.result.tools, params.name);

    await this.assertToolAllowed(params.name, annotations);

    const approval = this.resolveApproval({
      toolName: params.name,
      annotations,
      userDecision: context?.approvalDecision,
    });
    if (approval.status === 'ask') {
      const toolInfo = await this.source.toolCallInfo(params);
      return { approvalRequired: { tool_info: { ...toolInfo, is_approval_required: true } } };
    }
    if (approval.status === 'deny') {
      return { approvalDenied: approval };
    }

    const response = await this.source.callTool(params, context);
    if (isAuthRequired(response)) {
      return this.onCallAuthRequired(response);
    }
    // Approval, client-side and sub-agent responses carry no connection record to relay.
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
    const approval = this.resolveApproval({ toolName: params.name, annotations, userDecision: undefined });
    return {
      ...(await this.source.toolCallInfo(params, resolveUnderlyingTool)),
      is_approval_required: approval.status === 'ask',
    };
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

  /** First source with an answer wins; each words its own denial. */
  private resolveApproval(params: {
    toolName: string;
    annotations: ToolAnnotations | undefined;
    userDecision: ApprovalDecision | undefined;
  }): ApprovalOutcome {
    const { toolName, annotations, userDecision } = params;
    if (userDecision?.status === 'deny') {
      return { status: 'deny', reason: `User denied tool call: ${userDecision.reason ?? 'no reason provided'}` };
    }
    if (
      userDecision?.status === 'allow' ||
      !this.toolSelectorPolicy.requiresApproval(toolName, annotations) ||
      this.hasApplicableApprovalPolicy(toolName)
    ) {
      return { status: 'allow' };
    }
    switch (this.approvalAutoResponse?.status) {
      case undefined:
        return { status: 'ask' };
      case 'deny':
        return { status: 'deny', reason: this.approvalAutoResponse.reason ?? 'Tool call denied: it needs approval' };
    }
  }

  private onCallAuthRequired(response: AuthRequiredResponse): AuthRequiredResponse | AuthDisabledResponse {
    return this.mcpAuthAutoResponse === undefined
      ? response
      : { message: this.authDisabledMessage(this.mcpAuthAutoResponse) };
  }

  private authDisabledMessage(autoResponse: ApprovalDecisionDeny): string {
    return `MCP server ${this.name} requires authentication: ${autoResponse.reason ?? 'sign-in is not available in this turn'}`;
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
