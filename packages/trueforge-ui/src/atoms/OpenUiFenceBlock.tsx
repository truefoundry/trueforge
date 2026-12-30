'use client';

import { lazy, Suspense } from 'react';

export type OpenUiFenceBlockProps = {
  content: string;
  isStreaming?: boolean;
  darkTheme?: boolean;
};

const loadOpenUiFenceBlockRenderer = () => import('./OpenUiFenceBlockRenderer.js');

/** Preloads the lazy OpenUI renderer chunk before an openui fence renders. */
export function preloadOpenUiFenceBlock(): Promise<unknown> {
  return loadOpenUiFenceBlockRenderer();
}

const LazyOpenUiFenceBlockRenderer = lazy(loadOpenUiFenceBlockRenderer);

export function OpenUiFenceBlock(props: OpenUiFenceBlockProps) {
  return (
    <Suspense fallback={null}>
      <LazyOpenUiFenceBlockRenderer {...props} />
    </Suspense>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    OpenUiFenceBlock: typeof OpenUiFenceBlock;
  }
}
