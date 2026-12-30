import {
  TOOL_APPROVAL_POLICY_ACTION_TYPE,
  type RespondToToolApprovalOptions,
} from '@truefoundry/trueforge-assistant-ui-runtime';

export const TOOL_APPROVAL_OPTION_ID = {
  APPROVE_ONCE: 'approve-once',
  APPROVE_SESSION: 'approve-session',
  APPROVE_TEN_MINUTES: 'approve-10-minutes',
  DENY: 'deny',
} as const;

export const TEN_MINUTES_MS = 10 * 60 * 1000;

export interface ToolApprovalChoice {
  id: (typeof TOOL_APPROVAL_OPTION_ID)[keyof typeof TOOL_APPROVAL_OPTION_ID];
  label: string;
  isAllow: boolean;
  requiresReason?: boolean;
  warning?: string;
}

/** Session allow on exec skips later classification for every shell command on that sandbox. */
export const EXEC_SESSION_ALLOW_WARNING = 'Any shell command can run without asking.';

export const TOOL_APPROVAL_CHOICES: readonly ToolApprovalChoice[] = [
  { id: TOOL_APPROVAL_OPTION_ID.APPROVE_ONCE, label: 'Approve once', isAllow: true },
  {
    id: TOOL_APPROVAL_OPTION_ID.APPROVE_TEN_MINUTES,
    label: 'Approve this tool for next 10 minutes',
    isAllow: true,
  },
  {
    id: TOOL_APPROVAL_OPTION_ID.APPROVE_SESSION,
    label: 'Approve this tool in this session',
    isAllow: true,
  },
  { id: TOOL_APPROVAL_OPTION_ID.DENY, label: 'Deny', isAllow: false, requiresReason: true },
];

const EXEC_TOOL_APPROVAL_CHOICES: readonly ToolApprovalChoice[] = [
  { id: TOOL_APPROVAL_OPTION_ID.APPROVE_ONCE, label: 'Approve once', isAllow: true },
  {
    id: TOOL_APPROVAL_OPTION_ID.APPROVE_TEN_MINUTES,
    label: 'Approve any shell command for next 10 minutes',
    isAllow: true,
    warning: EXEC_SESSION_ALLOW_WARNING,
  },
  {
    id: TOOL_APPROVAL_OPTION_ID.APPROVE_SESSION,
    label: 'Approve any shell command in this session',
    isAllow: true,
    warning: EXEC_SESSION_ALLOW_WARNING,
  },
  { id: TOOL_APPROVAL_OPTION_ID.DENY, label: 'Deny', isAllow: false, requiresReason: true },
];

const SESSION_POLICY_OPTION_IDS = new Set<ToolApprovalChoice['id']>([
  TOOL_APPROVAL_OPTION_ID.APPROVE_SESSION,
  TOOL_APPROVAL_OPTION_ID.APPROVE_TEN_MINUTES,
]);

// Session / 10-minute allow is a remembered yes keyed by (server, tool). The
// runtime resolves that target per pending approval; without one, offer only once/deny.
export function approvalChoicesForTool({
  supportsSessionPolicy,
  isExecApproval,
}: {
  supportsSessionPolicy: boolean;
  isExecApproval: boolean;
}): readonly ToolApprovalChoice[] {
  const choices = isExecApproval ? EXEC_TOOL_APPROVAL_CHOICES : TOOL_APPROVAL_CHOICES;
  if (supportsSessionPolicy) {
    return choices;
  }
  return choices.filter(choice => !SESSION_POLICY_OPTION_IDS.has(choice.id));
}

export function approvalResponseForChoice({
  approvalId,
  optionId,
  reason,
  now = new Date(),
}: {
  approvalId: string;
  optionId: ToolApprovalChoice['id'];
  reason?: string;
  now?: Date;
}): RespondToToolApprovalOptions {
  switch (optionId) {
    case TOOL_APPROVAL_OPTION_ID.APPROVE_ONCE:
      return { approvalId, approved: true };
    case TOOL_APPROVAL_OPTION_ID.APPROVE_TEN_MINUTES:
      return {
        approvalId,
        approved: true,
        policy: {
          type: TOOL_APPROVAL_POLICY_ACTION_TYPE.ALLOW_SESSION,
          // The backend accepts an absolute expiry; calculate it when selected.
          expireAt: new Date(now.getTime() + TEN_MINUTES_MS).toISOString(),
        },
      };
    case TOOL_APPROVAL_OPTION_ID.APPROVE_SESSION:
      return {
        approvalId,
        approved: true,
        policy: { type: TOOL_APPROVAL_POLICY_ACTION_TYPE.ALLOW_SESSION },
      };
    case TOOL_APPROVAL_OPTION_ID.DENY:
      return { approvalId, approved: false, ...(reason == null ? {} : { reason }) };
  }
}
