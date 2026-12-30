'use client';

import { lazy, Suspense, type ComponentType } from 'react';

export type OpenUiFenceBlockProps = {
  content: string;
  isStreaming?: boolean;
  darkTheme?: boolean;
};

let rendererPromise: Promise<{ default: ComponentType<OpenUiFenceBlockProps> }> | undefined;

function loadOpenUiFenceBlockRenderer(): Promise<{ default: ComponentType<OpenUiFenceBlockProps> }> {
  rendererPromise ??= import('./OpenUiFenceBlockRenderer.js')
    .then(mod => ({ default: mod.OpenUiFenceBlockRenderer }))
    .catch((err: unknown) => {
      // Clear the cached rejection so a subsequent render or retry can fetch the chunk again.
      rendererPromise = undefined;
      throw err;
    });
  return rendererPromise;
}

/** Preloads the lazy OpenUI renderer chunk and its styles before an openui fence renders. */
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
