'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Slot in the preview panel header where a renderer puts its view switches (Table/Raw, sheets).
 * `undefined` means there is no panel; `null` means the panel exists and its header is not attached yet.
 */
export const PreviewHeaderControlsTarget = createContext<HTMLElement | null | undefined>(undefined);

/**
 * Renders `children` in the preview panel header. Outside a panel there is no header,
 * so the controls sit in a bar above the content instead.
 */
export function PreviewHeaderControls({ children }: { children: ReactNode }) {
  const target = useContext(PreviewHeaderControlsTarget);
  if (target === undefined) {
    return <div className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-1.5">{children}</div>;
  }
  // The header node is stored right after the first commit; render nothing until then so no bar flashes in the content.
  if (target === null) return null;
  return createPortal(children, target);
}
