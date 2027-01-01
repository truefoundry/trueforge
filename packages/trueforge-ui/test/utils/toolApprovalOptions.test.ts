import { describe, expect, it } from 'vitest';

import {
  approvalChoicesForTool,
  EXEC_SESSION_ALLOW_WARNING,
  TOOL_APPROVAL_OPTION_ID,
} from '@/utils/toolApprovalOptions.js';

describe('approvalChoicesForTool', () => {
  it('keeps tool-scoped session labels for ordinary approvals', () => {
    const choices = approvalChoicesForTool({ supportsSessionPolicy: true, isExecApproval: false });
    expect(choices.map(choice => choice.label)).toEqual([
      'Approve once',
      'Approve this tool for next 10 minutes',
      'Approve this tool in this session',
      'Deny',
    ]);
    expect(choices.every(choice => choice.warning === undefined)).toBe(true);
  });

  it('warns that exec session allows cover every later shell command', () => {
    const choices = approvalChoicesForTool({ supportsSessionPolicy: true, isExecApproval: true });
    expect(choices.find(choice => choice.id === TOOL_APPROVAL_OPTION_ID.APPROVE_TEN_MINUTES)).toEqual({
      id: TOOL_APPROVAL_OPTION_ID.APPROVE_TEN_MINUTES,
      label: 'Approve any shell command for next 10 minutes',
      isAllow: true,
      warning: EXEC_SESSION_ALLOW_WARNING,
    });
    expect(choices.find(choice => choice.id === TOOL_APPROVAL_OPTION_ID.APPROVE_SESSION)?.warning).toBe(
      EXEC_SESSION_ALLOW_WARNING,
    );
  });
});
