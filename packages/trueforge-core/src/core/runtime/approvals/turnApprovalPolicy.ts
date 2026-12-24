/**
 * What a turn does with a tool call that needs approval when nothing else has resolved it: prompt
 * the client (the behaviour before any turn-level default existed) or deny with a reason the agent
 * can relay. Held by the {@link ApprovalCoordinator} and consulted by both approval paths, so a
 * cross-cutting rule — e.g. "this turn has no interactive approver, deny instead of parking" — is
 * expressed in one place rather than wired into each subsystem.
 *
 * Per-(server, tool) `allow_session` grants are separate (see `ToolApprovalPolicy`); this only picks
 * the fallback when a call needs approval and no explicit decision or grant applies.
 */
export type TurnApprovalDefault = { type: 'prompt' } | { type: 'deny'; reason: string };

/** Park the call and ask the client. The default for an ordinary interactive turn. */
export const PROMPT_FOR_APPROVALS: TurnApprovalDefault = { type: 'prompt' };

/** Deny every call that needs approval with one reason. For turns with no interactive approver. */
export function denyApprovals(reason: string): TurnApprovalDefault {
  return { type: 'deny', reason };
}
