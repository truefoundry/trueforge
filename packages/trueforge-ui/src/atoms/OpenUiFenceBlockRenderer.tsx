'use client';

import { Renderer } from '@openuidev/react-lang';
import { ThemeProvider, openuiLibrary } from '@openuidev/react-ui';

import { useOptionalContentClassNames } from '../theme/ThemeProvider.js';
import { cn } from './lib/cn.js';
import type { OpenUiFenceBlockProps } from './OpenUiFenceBlock.js';

export default function OpenUiFenceBlockRenderer({ content, isStreaming, darkTheme }: OpenUiFenceBlockProps) {
  const classNames = useOptionalContentClassNames();

  return (
    <div className={cn('aui-openui mb-2 w-full min-w-0 max-w-full', classNames.openui?.root)}>
      <ThemeProvider mode={darkTheme ? 'dark' : 'light'} cssSelector=".markdown-openui-scope">
        <div
          className={cn('markdown-openui-scope min-w-0 w-full max-w-full overflow-x-auto', classNames.openui?.scope)}
        >
          <Renderer response={content} library={openuiLibrary} isStreaming={isStreaming} />
        </div>
      </ThemeProvider>
    </div>
  );
}
