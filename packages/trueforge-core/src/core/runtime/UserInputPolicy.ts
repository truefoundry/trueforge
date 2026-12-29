import type { ApprovalAutoResponse } from '../mcp/ToolSet';

/** What a turn does where it would otherwise pause for the user. */
export interface UserInputPolicy {
  approvalAutoResponse: ApprovalAutoResponse;
  /** Tool result for a call to an MCP server that needs OAuth. */
  mcpAuthRequiredMessage: string;
  /** Whether the agent gets the `ask_user_question` tool, when its spec enables it. */
  askUserQuestions: boolean;
}
