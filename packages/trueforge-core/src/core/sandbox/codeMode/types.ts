/**
 * Shared Code Mode request/reply wire shapes (NATS body and UDS JSON) and the exec-scoped
 * approval callback contract between the sandbox dispatcher and the turn orchestrator.
 */
import { z } from 'zod';
import type { ApprovalDecision } from '../../events/schema';
import type { EnrichedToolCall } from '../../llm/LLMTypes';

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
    // Names the sandbox exec whose script made this call; a gated call needs it to find the
    // thread that asks the user.
    sandbox_tool_call_id: z.string().min(1).optional(),
  }),
]);
export type CodeModeRequest = z.infer<typeof CodeModeRequestSchema>;

/** Why a gated call was not run: person (`user`) or host (`expired` / `run_ended` / `turn_ended`). */
export const CodeModeDenialCauseSchema = z.enum(['user', 'expired', 'run_ended', 'turn_ended']);
export type CodeModeDenialCause = z.infer<typeof CodeModeDenialCauseSchema>;

/** Fallback when a denial carries no reason. */
export const NO_DENIAL_REASON = 'no reason provided';

/** A gated Code Mode call registered by the dispatcher for human approval. */
export interface CodeModeApprovalRequest {
  readonly threadId: string;
  /** Minted by the dispatcher as `call_cm_<uuid>`; the id the decision comes back against. */
  readonly toolCallId: string;
  /** The sandbox exec whose script made the call. Groups the batch, and closing it closes this. */
  readonly sandboxSourceToolCallId: string;
  /** Full tool call for the approval card; no host-side lookup needed. */
  readonly toolCall: EnrichedToolCall;
}

/**
 * How a gated call was settled. `cause` distinguishes a person's deny from a host-synthesized
 * one; scripts may ignore it and only check for `ToolCallDenied`.
 */
export interface CodeModeApprovalOutcome {
  readonly decision: ApprovalDecision;
  /** Meaningful only for a denial; an allow is always a person's. */
  readonly cause: CodeModeDenialCause;
}

/**
 * Narrow callback interface an exec route uses to park a gated call, report its card outcome,
 * and abandon anything still waiting when the exec returns.
 */
export interface CodeModeApprovalHandle {
  open(request: CodeModeApprovalRequest): Promise<CodeModeApprovalOutcome>;
  reportOutcome(input: { toolCallId: string; threadId: string; content: string }): void;
  closeExec(sandboxSourceToolCallId: string): void;
}

/**
 * The sandbox seam the approval owner wires itself into. It reads the exec approval deadline and,
 * when Code Mode is actually mounted, registers the owner as the {@link CodeModeApprovalHandle} that
 * exec routes park gated calls on — so no caller has to flip a flag or inject the handle by hand.
 */
export interface CodeModeApprovalHost {
  readonly isCodeModeConfigured: boolean;
  readonly codeModeApprovalTimeoutMs: number;
  setCodeModeApprovals(approvals: CodeModeApprovalHandle): void;
}

/**
 * Reply once the decision on a gated call was "no". The tool never ran, which is an answer and
 * not a failure, so this is a successful reply the client hands back rather than raising.
 */
export const CodeModeApprovalDeniedSchema = z.object({
  approval_denied: z.object({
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
