import type { ReactNode } from 'react';

import type { MonacoEditorCoreProps } from '@/atoms/MonacoEditorCore.js';
import { SlotsProvider } from '@/theme/SlotsProvider.js';

/** Stands in for Monaco, which cannot load in jsdom. Exposes the props the preview sets as data attributes. */
export function FakeMonaco({ value, language, options, height }: MonacoEditorCoreProps) {
  return (
    <div
      data-testid="monaco"
      data-language={language}
      data-height={height}
      data-read-only={String(options?.readOnly)}
      data-folding={String(options?.folding)}
      data-line-numbers={String(options?.lineNumbers)}
    >
      {value}
    </div>
  );
}

/** Render wrapper: `render(ui, { wrapper: WithFakeMonaco })`. */
export function WithFakeMonaco({ children }: { children: ReactNode }) {
  return <SlotsProvider overrides={{ MonacoEditorCore: FakeMonaco }}>{children}</SlotsProvider>;
}
