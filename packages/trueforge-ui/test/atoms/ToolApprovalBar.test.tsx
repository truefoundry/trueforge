// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ToolApprovalBar, type ApprovalOption } from '@/atoms/ToolApprovalBar.js';

const reasonOption: ApprovalOption = {
  id: 'deny-with-reason',
  label: 'Deny',
  requiresReason: true,
  grants: ['filesystem:read'],
  confirm: {
    title: 'Explain the denial',
    description: 'The agent will receive this reason.',
  },
};

describe('ToolApprovalBar', () => {
  it('submits immediate approve and deny options', () => {
    const onSelect = vi.fn();
    render(
      <ToolApprovalBar
        toolName="shell"
        approveOptions={[{ id: 'allow-once', label: 'Allow once', variant: 'primary' }]}
        denyOptions={[{ id: 'reject', label: 'Reject', variant: 'destructive' }]}
        onSelect={onSelect}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Allow once' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More approval options' }));
    expect(screen.getByRole('menuitem', { name: 'Allow once' })).not.toHaveAttribute('aria-selected');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Allow once' }));
    fireEvent.click(screen.getByRole('button', { name: 'More approval options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reject' }));
    expect(onSelect).toHaveBeenNthCalledWith(1, 'allow-once');
    expect(onSelect).toHaveBeenNthCalledWith(2, 'allow-once');
    expect(onSelect).toHaveBeenNthCalledWith(3, 'reject');
  });

  it('drives the controlled denial-reason workflow', () => {
    const onDenyOptionChange = vi.fn();
    const onDenialReasonChange = vi.fn();
    const onReasonSubmit = vi.fn();
    const { rerender } = render(
      <ToolApprovalBar
        toolName="filesystem"
        denyOptions={[reasonOption]}
        onSelect={() => {}}
        onDenyOptionChange={onDenyOptionChange}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More approval options' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Deny' }));
    expect(onDenyOptionChange).toHaveBeenCalledWith('deny-with-reason');

    rerender(
      <ToolApprovalBar
        toolName="filesystem"
        denyOptions={[reasonOption]}
        selectedDenyOption={reasonOption}
        denialReason="unsafe"
        onSelect={() => {}}
        onDenyOptionChange={onDenyOptionChange}
        onDenialReasonChange={onDenialReasonChange}
        onReasonSubmit={onReasonSubmit}
      />,
    );

    expect(screen.getByText('Explain the denial')).toBeInTheDocument();
    expect(screen.getByText('filesystem:read')).toBeInTheDocument();
    const reasonInput = screen.getByRole('textbox', { name: 'Reason for denial' });
    expect(reasonInput).toHaveFocus();
    expect(reasonInput).toHaveAttribute('placeholder', 'Enter reason for denial (optional)');
    expect(reasonInput).toHaveClass('h-7');
    expect(screen.getByRole('button', { name: 'Submit' })).toHaveClass('h-6');

    fireEvent.change(reasonInput, { target: { value: 'new reason' } });
    expect(onDenialReasonChange).toHaveBeenCalledWith('new reason');
    fireEvent.keyDown(reasonInput, { key: 'Enter', repeat: true });
    expect(onReasonSubmit).not.toHaveBeenCalled();
    fireEvent.keyDown(reasonInput, { key: 'Enter' });
    expect(onReasonSubmit).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(onReasonSubmit).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onDenyOptionChange).toHaveBeenLastCalledWith(null);
  });

  it('locks disabled interactions and hides controls in read-only mode', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<ToolApprovalBar toolName="shell" onSelect={onSelect} disabled />);

    expect(screen.getByRole('button', { name: 'Approve once' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Approve once' }));
    expect(onSelect).not.toHaveBeenCalled();

    rerender(<ToolApprovalBar toolName="shell" onSelect={onSelect} readOnly />);
    expect(screen.queryByRole('button', { name: 'Approve once' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deny' })).not.toBeInTheDocument();
    expect(screen.getByText('Tool Approval Required for')).toBeInTheDocument();
  });

  it('renders approved and denied decisions with an optional reason', () => {
    const { rerender } = render(
      <ToolApprovalBar toolName="shell" onSelect={() => {}} status={{ type: 'approved' }} dataTestPrefix="tool" />,
    );
    expect(screen.getByText('Tool Approved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve once' })).not.toBeInTheDocument();

    rerender(
      <ToolApprovalBar
        toolName="shell"
        onSelect={() => {}}
        status={{ type: 'denied', reason: 'Policy blocked it' }}
        dataTestPrefix="tool"
      />,
    );
    expect(screen.getByText('Tool Approval Denied')).toBeInTheDocument();
    expect(screen.getByText('Reason: Policy blocked it')).toBeInTheDocument();
  });

  it('counts down to the approval deadline and then reads as expired', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    try {
      render(<ToolApprovalBar toolName="shell" onSelect={() => {}} expiresAt="2026-01-01T00:00:44.000Z" readOnly />);

      expect(screen.getByRole('timer')).toHaveAccessibleName('Approval expires in 00:44');
      expect(screen.getByText('00:44')).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(screen.getByText('00:42')).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(42_000);
      });
      expect(screen.getByText('expired')).toBeInTheDocument();
      expect(screen.getByRole('timer')).toHaveAccessibleName('Approval expired');

      // The deadline passed, so nothing is left ticking.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a warning on session allows that cover later commands', () => {
    render(
      <ToolApprovalBar
        toolName="exec"
        approveOptions={[
          { id: 'approve-once', label: 'Approve once', variant: 'primary' },
          {
            id: 'approve-session',
            label: 'Approve any shell command in this session',
            variant: 'secondary',
            warning: 'Any shell command can run without asking.',
          },
        ]}
        onSelect={() => {}}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'More approval options' }));
    expect(screen.getByRole('menuitem', { name: /Approve any shell command in this session/ })).toBeInTheDocument();
    expect(screen.getByText('Any shell command can run without asking.')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Approve any shell command in this session/ })).toHaveClass(
      'text-left',
    );
  });

  it('omits the countdown without a deadline and once the approval is decided', () => {
    const { rerender } = render(<ToolApprovalBar toolName="shell" onSelect={() => {}} />);
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();

    rerender(
      <ToolApprovalBar
        toolName="shell"
        onSelect={() => {}}
        expiresAt="2026-01-01T00:00:44.000Z"
        status={{ type: 'approved' }}
      />,
    );
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
  });
});
