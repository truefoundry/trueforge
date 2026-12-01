/**
 * Shared Code Mode request/reply wire shapes (NATS body and UDS JSON).
 */
import { z } from 'zod';

export const CodeModeRequestSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('list_tools'),
    server: z.string().min(1),
  }),
  z.object({
    op: z.literal('call_tool'),
    server: z.string().min(1),
    tool: z.string().min(1),
    arguments: z.record(z.string(), z.unknown()).optional(),
    // Names the sandbox exec whose script made this call. Absent when approvals are off.
    source_tool_call_id: z.string().min(1).optional(),
  }),
  z.object({
    op: z.literal('await_approval'),
    tool_call_id: z.string().min(1),
  }),
]);
export type CodeModeRequest = z.infer<typeof CodeModeRequestSchema>;

/**
 * Reply to `call_tool` / `await_approval` when the call needs a user decision that has not
 * arrived yet. The client re-polls with `await_approval` until it gets a result or an error.
 * `tool_call_id` names the gated call; the host mints it, since no model tool call exists.
 */
export const CodeModeApprovalPendingSchema = z.object({
  approval_pending: z.object({
    tool_call_id: z.string().min(1),
  }),
});
export type CodeModeApprovalPending = z.infer<typeof CodeModeApprovalPendingSchema>;

/**
 * Why a gated call was not run. `user` is a person's answer; the rest are denials the host
 * synthesized, so a script can tell "no" from "nobody answered in time".
 */
export const CodeModeDenialCauseSchema = z.enum(['user', 'expired', 'run_ended', 'turn_ended']);
export type CodeModeDenialCause = z.infer<typeof CodeModeDenialCauseSchema>;

/**
 * Reply once the decision on a gated call was "no". The tool never ran, which is an answer and
 * not a failure, so this is a successful reply the client hands back rather than raising.
 */
export const CodeModeApprovalDeniedSchema = z.object({
  approval_denied: z.object({
    tool_call_id: z.string().min(1),
    cause: CodeModeDenialCauseSchema,
    reason: z.string(),
  }),
});
export type CodeModeApprovalDenied = z.infer<typeof CodeModeApprovalDeniedSchema>;

export const CodeModeErrorSourceSchema = z.enum(['internal', 'caller', 'transport']);
export type CodeModeErrorSource = z.infer<typeof CodeModeErrorSourceSchema>;

export const CodeModeReplySchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    result: z.unknown(),
  }),
  z.object({
    ok: z.literal(false),
    error: z.string(),
    source: CodeModeErrorSourceSchema,
  }),
]);
export type CodeModeReply = z.infer<typeof CodeModeReplySchema>;
