import type { ReactNode } from 'react';

import { useSlot } from '../theme/SlotsProvider.js';
import { cn } from './lib/cn.js';

export type CodeModeCallsCardProps = {
  /** The sandbox exec card whose script made the calls. */
  exec: ReactNode;
  /** The calls the script made; each one renders as a branch below the exec. */
  children: ReactNode;
  className?: string;
  dataTestPrefix?: string;
};

export function CodeModeCallsCard({ exec, children, className, dataTestPrefix }: CodeModeCallsCardProps) {
  const StepTree = useSlot('StepTree');

  return (
    <div
      data-slot="code-mode-calls-card"
      className={cn('aui-code-mode-calls-card min-w-0', className)}
      data-testid={dataTestPrefix ? `${dataTestPrefix}-code-mode-calls-card` : undefined}
    >
      {exec}
      {/* Offset and no top margin so each call's connector continues the line that drops from the sandbox card. */}
      <StepTree className="ml-7" branchesReachParentIcon>
        {children}
      </StepTree>
    </div>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    CodeModeCallsCard: typeof CodeModeCallsCard;
  }
}
