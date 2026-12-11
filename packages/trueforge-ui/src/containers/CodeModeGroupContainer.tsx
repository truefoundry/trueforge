'use client';

import type { PropsWithChildren } from 'react';

import { flattenFragments } from '../atoms/agent-chat/StepTree.js';
import { useSlot } from '../theme/SlotsProvider.js';

// The group holds the sandbox exec first and then the calls its script made, in that order, so the first child
// is the exec and the rest nest below it.
export function CodeModeGroupContainer({ children }: PropsWithChildren) {
  const CodeModeCallsCard = useSlot('CodeModeCallsCard');
  const [exec, ...calls] = flattenFragments(children);

  return <CodeModeCallsCard exec={exec}>{calls}</CodeModeCallsCard>;
}
