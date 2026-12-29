import { z } from 'zod';
import { ApprovalDecisionSchema } from '../events/schema';

export const UserInputPolicySchema = z.object({
  /** Answers an approval request without asking anyone. */
  approval_auto_response: ApprovalDecisionSchema,
  /** Tool result for a call to an MCP server that needs OAuth. */
  mcp_auth_required_message: z.string(),
  /** Whether the agent gets the `ask_user_question` tool, when its spec enables it. */
  ask_user_questions: z.boolean(),
});

/** What a turn does where it would otherwise pause for the user. Stored on the turn row. */
export type UserInputPolicy = z.infer<typeof UserInputPolicySchema>;
