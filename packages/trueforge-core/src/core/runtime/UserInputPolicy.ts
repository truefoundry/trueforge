import { z } from 'zod';
import { ApprovalDecisionSchema } from '../events/schema';

export const UserInputPolicySchema = z.object({
  /** Answers an approval request without asking anyone. */
  approval_auto_response: ApprovalDecisionSchema.optional(),
  /** Tool result for a call to an MCP server that needs OAuth. */
  mcp_auth_required_message: z.string().optional(),
  /** Whether the agent gets the `ask_user_question` tool, when its spec enables it. */
  ask_user_questions: z.boolean().optional(),
});

/** What a turn does where it would otherwise pause for the user. An absent field pauses. Kept on the turn snapshot. */
export type UserInputPolicy = z.infer<typeof UserInputPolicySchema>;
