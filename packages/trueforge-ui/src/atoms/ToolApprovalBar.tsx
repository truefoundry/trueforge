'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { Icon } from '../icons/Icon.js';
import { StepIconBox } from './agent-chat/StepIconBox.js';
import { cn } from './lib/cn.js';
import { Button } from './primitives/Button.js';
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator } from './primitives/DropdownMenu.js';

export type ApprovalOption = {
  id: string;
  label: string;
  variant?: 'primary' | 'secondary' | 'destructive';
  requiresReason?: boolean;
  grants?: readonly string[];
  warning?: string;
  confirm?: {
    title?: string;
    description?: string;
  };
};

export type ToolApprovalBarProps = {
  toolName: string;
  /** Deadline the answer stops being accepted; shows a countdown. Absent when the wait is unbounded. */
  expiresAt?: string;
  approveOptions?: ApprovalOption[];
  denyOptions?: ApprovalOption[];
  onSelect: (optionId: string, reason?: string) => void;
  status?: {
    type: 'approved' | 'denied';
    label?: string;
    reason?: string;
  };
  selectedDenyOption?: ApprovalOption;
  denialReason?: string;
  onDenyOptionChange?: (optionId: string | null) => void;
  onDenialReasonChange?: (reason: string) => void;
  onReasonSubmit?: () => void;
  disabled?: boolean;
  readOnly?: boolean;
  showLineBelow?: boolean;
  dataTestPrefix?: string;
  className?: string;
};

const DEFAULT_APPROVE_OPTIONS: ApprovalOption[] = [{ id: 'approve', label: 'Approve once', variant: 'primary' }];

const DEFAULT_DENY_OPTIONS: ApprovalOption[] = [
  { id: 'deny', label: 'Deny', variant: 'secondary', requiresReason: true },
];

function optionVariant(option: ApprovalOption): 'primary' | 'secondary' | 'destructive' {
  if (option.variant === 'destructive') return 'destructive';
  if (option.variant === 'secondary') return 'secondary';
  return 'primary';
}

function formatRemaining(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Ticks each second until the deadline passes, then stops so no timer outlives the countdown. */
function useRemainingMs(expiresAt: string): number | null {
  const deadlineMs = useMemo(() => Date.parse(expiresAt), [expiresAt]);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (Number.isNaN(deadlineMs)) return undefined;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (now >= deadlineMs) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [deadlineMs]);

  return Number.isNaN(deadlineMs) ? null : deadlineMs - nowMs;
}

function ApprovalExpiry({ expiresAt }: { expiresAt: string }) {
  const remainingMs = useRemainingMs(expiresAt);
  if (remainingMs == null) return null;

  return (
    <span
      role="timer"
      aria-label={remainingMs <= 0 ? 'Approval expired' : `Approval expires in ${formatRemaining(remainingMs)}`}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border border-failure-bg/40',
        'px-2 py-0.5 font-sans text-xs leading-4',
      )}
    >
      <Icon name="wrench" size="0.75rem" className="shrink-0 text-failure-bg" />
      {remainingMs <= 0 ? (
        <span className="font-medium text-failure-bg">expired</span>
      ) : (
        <>
          <span className="text-text-primary">expires in</span>
          <span className="font-semibold tabular-nums text-failure-bg">{formatRemaining(remainingMs)}</span>
        </>
      )}
    </span>
  );
}

export function ToolApprovalBar({
  toolName,
  expiresAt,
  approveOptions = DEFAULT_APPROVE_OPTIONS,
  denyOptions = DEFAULT_DENY_OPTIONS,
  onSelect,
  status,
  selectedDenyOption,
  denialReason = '',
  onDenyOptionChange,
  onDenialReasonChange,
  onReasonSubmit,
  disabled = false,
  readOnly = false,
  showLineBelow = false,
  dataTestPrefix,
  className,
}: ToolApprovalBarProps) {
  const isDecided = !!status;
  const isApproved = status?.type === 'approved';
  const isDenied = status?.type === 'denied';
  const interactionsLocked = disabled && !isDecided;
  const defaultApproval = approveOptions[0];
  const reasonInputRef = useRef<HTMLInputElement>(null);
  const selectedDenyOptionId = selectedDenyOption?.id;

  useEffect(() => {
    if (selectedDenyOptionId != null) reasonInputRef.current?.focus();
  }, [selectedDenyOptionId]);

  const headingText = isApproved ? 'Tool Approved' : isDenied ? 'Tool Approval Denied' : 'Tool Approval Required for';

  return (
    <div
      className={cn('aui-tool-approval-bar', className)}
      data-testid={dataTestPrefix ? `${dataTestPrefix}-approval` : undefined}
    >
      <div className="flex gap-2">
        <div className={cn('flex shrink-0 flex-col items-center', !showLineBelow && 'pb-1')}>
          <div className="min-h-[0.75rem] w-px flex-1 bg-border" />
          <StepIconBox icon="wrench" variant="muted" iconSize="0.875em" className="my-1" />
          {showLineBelow && <div className="min-h-[0.75rem] w-px flex-1 bg-border" />}
        </div>

        <div className="mt-2 flex flex-1 items-center justify-between gap-2">
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex flex-wrap items-center gap-1 font-sans text-xs font-medium leading-4 text-text-primary">
                {headingText}
                <span className="rounded bg-secondary-bg px-1.5 py-0.5 text-xs text-text-secondary">{toolName}</span>
              </span>
              {isDecided && (
                <Icon
                  name={isDenied ? 'circle-xmark' : 'circle-check'}
                  size="0.875em"
                  className={cn('shrink-0', isDenied ? 'text-failure-bg' : 'text-success-bg')}
                />
              )}
            </div>
            {!isDecided && !readOnly && selectedDenyOption && (
              <Button.Secondary size="small" disabled={interactionsLocked} onClick={() => onDenyOptionChange?.(null)}>
                Back
              </Button.Secondary>
            )}
          </div>
          {!isDecided && expiresAt != null && <ApprovalExpiry expiresAt={expiresAt} />}
          {!isDecided && !readOnly && !selectedDenyOption && (
            <div className="inline-flex items-stretch">
              <Button
                size="small"
                variant={defaultApproval == null ? 'secondary' : optionVariant(defaultApproval)}
                disabled={interactionsLocked || defaultApproval == null}
                className="rounded-r-none"
                onClick={() => {
                  if (defaultApproval != null) onSelect(defaultApproval.id);
                }}
              >
                <Icon name="check" size="0.75rem" />
                {defaultApproval?.label ?? 'Approve'}
              </Button>
              <DropdownMenu
                align="end"
                trigger={
                  <Button
                    size="small"
                    variant={defaultApproval == null ? 'secondary' : optionVariant(defaultApproval)}
                    disabled={interactionsLocked || defaultApproval == null}
                    aria-label="More approval options"
                    className="rounded-l-none border-l border-l-current/30 px-1.5"
                  >
                    <Icon name="chevron-down" className="size-3" />
                  </Button>
                }
                className="w-max min-w-[16.25rem]"
              >
                {approveOptions.map((option, index) => (
                  <DropdownMenuItem
                    key={option.id}
                    disabled={interactionsLocked}
                    onClick={() => onSelect(option.id)}
                    className={option.warning == null ? 'whitespace-nowrap' : 'items-start text-left whitespace-normal'}
                  >
                    <span className="mt-0.5 w-3 shrink-0">
                      {index === 0 ? <Icon name="check" size="0.75rem" /> : null}
                    </span>
                    <span className="flex min-w-0 flex-col gap-0.5 text-left">
                      <span>{option.label}</span>
                      {option.warning == null ? null : (
                        <span className="inline-flex items-start gap-1 text-left text-xs font-normal text-warning-bg">
                          <Icon name="triangle-exclamation" size="0.75rem" className="mt-0.5 shrink-0" aria-hidden />
                          <span>{option.warning}</span>
                        </span>
                      )}
                    </span>
                  </DropdownMenuItem>
                ))}
                {approveOptions.length > 0 && denyOptions.length > 0 ? <DropdownMenuSeparator /> : null}
                {denyOptions.map(option => (
                  <DropdownMenuItem
                    key={option.id}
                    disabled={interactionsLocked}
                    onClick={() => {
                      if (option.requiresReason) {
                        onDenyOptionChange?.(option.id);
                      } else {
                        onSelect(option.id);
                      }
                    }}
                    className="whitespace-nowrap"
                  >
                    <span className="w-3 shrink-0" />
                    {option.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenu>
            </div>
          )}
        </div>
      </div>

      {!isDecided && !readOnly && selectedDenyOption && (
        <div className="flex flex-col gap-1 pl-8 pt-3">
          {(selectedDenyOption.confirm?.title || selectedDenyOption.confirm?.description) && (
            <div className="flex flex-col gap-0.5">
              {selectedDenyOption.confirm.title && (
                <span className="text-xs font-medium text-text-primary">{selectedDenyOption.confirm.title}</span>
              )}
              {selectedDenyOption.confirm.description && (
                <span className="text-xs text-text-secondary">{selectedDenyOption.confirm.description}</span>
              )}
            </div>
          )}
          {selectedDenyOption.grants && selectedDenyOption.grants.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-xs text-text-secondary">Grants:</span>
              {selectedDenyOption.grants.map(grant => (
                <span key={grant} className="rounded bg-secondary-bg px-1.5 py-0.5 text-xs text-text-secondary">
                  {grant}
                </span>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <input
              ref={reasonInputRef}
              placeholder="Enter reason for denial (optional)"
              aria-label="Reason for denial"
              value={denialReason}
              disabled={interactionsLocked}
              onChange={e => onDenialReasonChange?.(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  onReasonSubmit?.();
                }
              }}
              className={cn(
                'h-7 flex-1 rounded-md border border-input-border bg-primary-bg px-2 text-xs text-text-primary',
                'focus:outline-none focus:ring-1 focus:ring-focus-ring',
              )}
            />
            <Button.Primary size="small" disabled={interactionsLocked} onClick={onReasonSubmit}>
              Submit
            </Button.Primary>
          </div>
        </div>
      )}

      {isDecided && status?.reason && (
        <div className="pl-8 pt-2">
          <span className="text-xs text-text-secondary">Reason: {status.reason}</span>
        </div>
      )}
    </div>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    ToolApprovalBar: typeof ToolApprovalBar;
  }
}
