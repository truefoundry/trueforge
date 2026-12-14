import type { AgentSpec } from '@truefoundry/trueforge-core/agent-session';

/**
 * Reasons an agent cannot run from a channel, where nobody is in the TrueForge UI to
 * answer generative UI, questions or approvals. Empty means the agent may be connected.
 */
function channelAgentViolations(spec: AgentSpec): string[] {
  const violations: string[] = [];
  if (spec.config.generative_ui.enabled) {
    violations.push('Generative UI must be disabled (config.generative_ui.enabled).');
  }
  if (spec.config.ask_user_questions.enabled) {
    violations.push('Ask-user questions must be disabled (config.ask_user_questions.enabled).');
  }
  for (const server of spec.mcp_servers ?? []) {
    if (server.require_approval_for_tools.length > 0) {
      violations.push(`MCP server "${server.name}" must not require tool approval (require_approval_for_tools).`);
    }
  }
  // TODO: reject MCP servers that need per-user auth (OAuth authorization_code, per-user headers).
  return violations;
}

/** Why an agent with this spec cannot back an active channel, as a 422 message; undefined when it can. */
export function channelAgentRejection({ agentName, spec }: { agentName: string; spec: AgentSpec }): string | undefined {
  const violations = channelAgentViolations(spec);
  return violations.length === 0
    ? undefined
    : `Agent "${agentName}" cannot run from a channel: ${violations.join(' ')}`;
}
