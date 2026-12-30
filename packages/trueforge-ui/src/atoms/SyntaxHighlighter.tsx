'use client';

import { memo, useCallback, useEffect, useMemo, useState, type ComponentType } from 'react';

import { Icon } from '../icons/Icon.js';
import { useOptionalContentClassNames } from '../theme/ThemeProvider.js';
import { auiButtonClass } from './lib/buttonClasses.js';
import { cn } from './lib/cn.js';
import type { PrismSyntaxHighlighterProps } from './PrismSyntaxHighlighter.js';

export type SyntaxHighlighterProps = {
  code: string;
  language?: string;
  darkTheme?: boolean;
  className?: string;
  showLineNumbers?: boolean;
};

/** Drop a single trailing newline so line numbers do not paint an empty last row. */
export function stripTrailingNewline(code: string): string {
  return code.endsWith('\n') ? code.slice(0, -1) : code;
}

function PlainCodeBlock({ displayCode, language, classNames }: PrismSyntaxHighlighterProps) {
  return (
    <pre
      data-testid="aui-syntax-highlighter"
      className={cn(
        'max-w-full overflow-x-auto whitespace-pre-wrap break-words',
        language ? `language-${language}` : undefined,
        classNames.syntaxHighlighter?.pre,
      )}
      style={{ margin: 0, maxWidth: '100%', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
    >
      <code className={cn('whitespace-pre-wrap break-words', classNames.syntaxHighlighter?.code)}>{displayCode}</code>
    </pre>
  );
}

type PrismRendererComponent = ComponentType<PrismSyntaxHighlighterProps>;

let cachedPrismRenderer: PrismRendererComponent | undefined;
let prismPromise: Promise<PrismRendererComponent> | undefined;

function loadPrismSyntaxHighlighter(): Promise<PrismRendererComponent> {
  if (cachedPrismRenderer) return Promise.resolve(cachedPrismRenderer);
  prismPromise ??= import('./PrismSyntaxHighlighter.js')
    .then(mod => {
      cachedPrismRenderer = mod.PrismSyntaxHighlighter;
      return mod.PrismSyntaxHighlighter;
    })
    .catch((err: unknown) => {
      // Clear the failed promise so a later mount can retry while plain code stays visible now.
      prismPromise = undefined;
      throw err;
    });
  return prismPromise;
}

function SyntaxHighlighterImpl({ code, language, darkTheme, className, showLineNumbers }: SyntaxHighlighterProps) {
  const classNames = useOptionalContentClassNames();
  const [copied, setCopied] = useState(false);
  const [PrismRenderer, setPrismRenderer] = useState<PrismRendererComponent | undefined>(() => cachedPrismRenderer);
  const displayCode = useMemo(() => stripTrailingNewline(code), [code]);

  useEffect(() => {
    if (PrismRenderer) return;
    let cancelled = false;
    void loadPrismSyntaxHighlighter()
      .then(renderer => {
        if (!cancelled) setPrismRenderer(() => renderer);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [PrismRenderer]);

  const handleCopy = useCallback(() => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [code]);

  const rendererProps: PrismSyntaxHighlighterProps = {
    displayCode,
    language,
    darkTheme,
    showLineNumbers,
    classNames,
  };

  return (
    <div
      className={cn(
        'aui-syntax-highlighter relative my-2 max-w-full min-w-0 overflow-x-auto rounded-md',
        classNames.syntaxHighlighter?.root,
        className,
      )}
    >
      <button
        type="button"
        onClick={handleCopy}
        title={copied ? 'Copied!' : 'Copy'}
        aria-label={copied ? 'Copied!' : 'Copy'}
        className={auiButtonClass({
          variant: 'secondary',
          size: 'icon',
          className: 'absolute top-2 right-2 z-10 h-7 w-7',
        })}
      >
        <Icon name={copied ? 'check' : 'copy'} size="0.875em" />
      </button>
      {PrismRenderer ? <PrismRenderer {...rendererProps} /> : <PlainCodeBlock {...rendererProps} />}
    </div>
  );
}

export const SyntaxHighlighter: ComponentType<SyntaxHighlighterProps> = memo(SyntaxHighlighterImpl);

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    SyntaxHighlighter: typeof SyntaxHighlighter;
  }
}
