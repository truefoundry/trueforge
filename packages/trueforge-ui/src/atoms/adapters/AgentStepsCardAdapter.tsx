import type { ReactNode } from 'react';

import { Icon } from '../../icons/Icon.js';
import { cn } from '../lib/cn.js';
import { Accordion, AccordionDetails, AccordionSummary } from '../primitives/Accordion.js';
import { Spinner } from '../primitives/Spinner.js';

export type AgentStepsCardProps = {
  toolCount: number;
  thinkingCount: number;
  durationText?: string;
  expanded: boolean;
  active?: boolean;
  onToggle: () => void;
  children: ReactNode;
  borderColor?: string;
  background?: string;
  dataTestPrefix?: string;
  className?: string;
  /** Render only the top header cap so virtualized step rows can mount below it as separate list items. */
  detachedBody?: boolean;
};

export function AgentStepsCard({
  toolCount,
  thinkingCount,
  durationText,
  expanded,
  active = false,
  onToggle,
  children,
  borderColor,
  background,
  dataTestPrefix,
  className,
  detachedBody = false,
}: AgentStepsCardProps) {
  const toolLabel = `${toolCount} tool ${toolCount === 1 ? 'call' : 'calls'}`;
  const thinkingLabel = thinkingCount > 0 ? ` · ${thinkingCount} thought${thinkingCount === 1 ? '' : 's'}` : '';
  const renderDetachedHeader = detachedBody && expanded;

  return (
    <Accordion
      expanded={expanded}
      onChange={() => onToggle()}
      className={cn(
        'aui-agent-steps-card border border-border bg-card-bg text-text-primary',
        renderDetachedHeader ? 'mb-0 rounded-t-lg rounded-b-none border-b-0' : 'mb-3 rounded-lg',
        className,
      )}
      style={{
        ...(background !== undefined ? { background } : {}),
        ...(borderColor !== undefined ? { borderColor } : {}),
      }}
      data-testid={dataTestPrefix ? `${dataTestPrefix}-agent-steps-card` : undefined}
    >
      <AccordionSummary className="p-0">
        <div className="flex w-full items-center gap-2 px-2 py-2 text-left text-xs">
          <Icon
            name={expanded ? 'chevron-down' : 'chevron-right'}
            size="0.75em"
            className="shrink-0 text-text-secondary"
          />
          <span className="font-semibold text-text-primary">Agent steps</span>
          <span className="text-text-secondary">
            · {toolLabel}
            {thinkingLabel}
          </span>
          {durationText != null && durationText.length > 0 ? (
            <span
              className="ml-auto shrink-0 text-text-secondary"
              data-testid={dataTestPrefix ? `${dataTestPrefix}-duration` : 'agent-steps-duration'}
            >
              {durationText}
            </span>
          ) : null}
          {active && (
            <div className={durationText != null && durationText.length > 0 ? undefined : 'ml-auto'}>
              <Spinner size={12} className="text-primary-button-bg" />
            </div>
          )}
        </div>
      </AccordionSummary>
      {!renderDetachedHeader && (
        <AccordionDetails>
          <div
            className="space-y-3 border-t border-border p-3"
            data-testid={dataTestPrefix ? `${dataTestPrefix}-content` : undefined}
          >
            {children}
          </div>
        </AccordionDetails>
      )}
    </Accordion>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    AgentStepsCard: typeof AgentStepsCard;
  }
}
