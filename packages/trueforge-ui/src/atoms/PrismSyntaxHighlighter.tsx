'use client';

import { Children, cloneElement, isValidElement, type ReactNode } from 'react';
import { Prism as PrismHighlighter } from 'react-syntax-highlighter';
import { oneDark, oneLight } from 'react-syntax-highlighter/dist/esm/styles/prism';

import type { ContentClassNames } from '../theme/types.js';
import { cn } from './lib/cn.js';

export type PrismSyntaxHighlighterProps = {
  displayCode: string;
  language?: string;
  darkTheme?: boolean;
  showLineNumbers?: boolean;
  classNames: ContentClassNames;
};

function applyLineNumberClassName(children: ReactNode, className: string | undefined): ReactNode {
  if (!className) return children;

  return Children.map(children, child => {
    if (
      !isValidElement<{ className?: string }>(child) ||
      !child.props.className?.includes('react-syntax-highlighter-line-number')
    ) {
      return child;
    }

    return cloneElement(child, { className: cn(child.props.className, className) });
  });
}

export function PrismSyntaxHighlighter({
  displayCode,
  language,
  darkTheme,
  showLineNumbers,
  classNames,
}: PrismSyntaxHighlighterProps) {
  const style = darkTheme ? oneDark : oneLight;

  return (
    <PrismHighlighter
      language={language}
      style={style}
      customStyle={{ margin: 0, maxWidth: '100%', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
      wrapLongLines
      showLineNumbers={showLineNumbers}
      PreTag={({ children, className: preClass, ...rest }) => (
        <pre
          {...rest}
          className={cn(
            'max-w-full overflow-x-auto whitespace-pre-wrap break-words',
            classNames.syntaxHighlighter?.pre,
            preClass,
          )}
        >
          {children}
        </pre>
      )}
      CodeTag={({ children, className: codeClass, ...rest }) => (
        <code
          {...rest}
          className={cn('whitespace-pre-wrap break-words', classNames.syntaxHighlighter?.code, codeClass)}
        >
          {applyLineNumberClassName(children, classNames.syntaxHighlighter?.lineNumber)}
        </code>
      )}
    >
      {displayCode}
    </PrismHighlighter>
  );
}
