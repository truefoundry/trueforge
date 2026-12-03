'use client';

import { memo, useMemo, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react';
import { MarkdownHooks } from 'react-markdown';
import rehypeMermaid, { type RehypeMermaidOptions } from 'rehype-mermaid';

import { Icon } from '../icons/Icon.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { cn } from './lib/cn.js';
import { Dialog, DialogContent } from './primitives/Dialog.js';
import { IconButton } from './primitives/IconButton.js';

export type MermaidDiagramProps = {
  code: string;
  darkTheme?: boolean;
  className?: string;
};

/**
 * Stable plugin list: MarkdownHooks re-runs its pipeline when this identity or
 * the fence text changes, so streaming re-renders must not recreate it.
 * Invalid diagrams fall back to their source instead of failing the render.
 * Dark mode is handled by styles.css token overrides, not mermaid theming.
 */
const MERMAID_REHYPE_PLUGINS: Array<[typeof rehypeMermaid, RehypeMermaidOptions]> = [
  [
    rehypeMermaid,
    {
      strategy: 'inline-svg',
      errorFallback: (_element, diagram) => ({
        type: 'element',
        tagName: 'pre',
        properties: { className: ['aui-mermaid-error'] },
        children: [{ type: 'text', value: diagram }],
      }),
    },
  ],
];

/**
 * Strip directives and markup that can open network/DOM sinks outside Markdown's
 * external URL confirm gates (click links, HTML labels, YAML/init frontmatter).
 */
export function sanitizeMermaidSource(code: string): string {
  return (
    code
      // When a diagram opens with YAML frontmatter, Mermaid applies its `config:`
      // as per-diagram settings (themeCSS, htmlLabels), so we drop the whole block.
      .replace(/^([^\S\n\r]*)-{3}\s*[\n\r](.*?)[\n\r]\1-{3}\s*[\n\r]+/s, '')
      // %%{init: ...}%% (and similar) can flip securityLevel / htmlLabels back on.
      .replace(/%%\{[\s\S]*?\}%%/g, '')
      // click Node href "https://..." / click Node "https://..."
      .replace(/^\s*click\s+.+$/gim, '')
      // HTML tags commonly used for exfil or navigation inside labels.
      .replace(/<\/?(?:img|image|script|iframe|object|embed|a|link|meta|base)\b[^>]*>/gi, '')
      .replace(/\bon\w+\s*=\s*(["'])[\s\S]*?\1/gi, '')
      .replace(/\b(?:src|href)\s*=\s*(["'])\s*https?:\/\/[^"']*\1/gi, '')
  );
}

function downloadSvgFromRoot({ root, filename }: { root: HTMLElement; filename: string }): boolean {
  const svg = root.querySelector('svg');
  if (svg == null) return false;

  const clone = svg.cloneNode(true);
  if (!(clone instanceof SVGElement)) return false;
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  // Defense in depth: drop any external anchors/images that survived render.
  for (const el of clone.querySelectorAll('a[href], image[href], img[src]')) {
    const href = el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? el.getAttribute('src') ?? '';
    if (/^https?:\/\//i.test(href) || href.startsWith('//')) {
      el.remove();
    }
  }

  const payload = new XMLSerializer().serializeToString(clone);
  const blob = new Blob([payload], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
  return true;
}

function ToolbarButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <IconButton
      type="button"
      variant="ghost"
      tooltip={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="h-7 w-7"
    >
      {children}
    </IconButton>
  );
}

function MermaidBody({
  code,
  darkTheme,
  view,
  previewRef,
  className,
}: {
  code: string;
  darkTheme: boolean;
  view: 'preview' | 'source';
  previewRef?: RefObject<HTMLDivElement | null>;
  className?: string;
}) {
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');
  const safeCode = useMemo(() => sanitizeMermaidSource(code), [code]);
  // rehype-mermaid finds diagrams as markdown fences, so wrap the sanitized source back into one.
  const fence = useMemo(() => `\`\`\`mermaid\n${safeCode}\n\`\`\``, [safeCode]);

  if (view === 'preview') {
    return (
      <div
        className={cn('aui-mermaid-preview-shell relative flex min-h-0 flex-col', className)}
        data-testid="aui-mermaid-preview-shell"
      >
        <div
          ref={previewRef}
          className="aui-mermaid-preview min-h-0 flex-1 overflow-auto p-2"
          data-testid="aui-mermaid-preview"
        >
          <div className="aui-mermaid">
            <MarkdownHooks
              rehypePlugins={MERMAID_REHYPE_PLUGINS}
              fallback={
                <div className="aui-mermaid-loading" data-testid="aui-mermaid-loading">
                  Rendering diagram…
                </div>
              }
            >
              {fence}
            </MarkdownHooks>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={cn('aui-mermaid-source', className)} data-testid="aui-mermaid-source">
      <SyntaxHighlighter code={code} language="mermaid" darkTheme={darkTheme} className="my-0 rounded-none" />
    </div>
  );
}

function MermaidToolbarActions({
  view,
  copied,
  onToggleView,
  onCopy,
  onDownload,
  onMaximize,
  onMinimize,
}: {
  view: 'preview' | 'source';
  copied: boolean;
  onToggleView: () => void;
  onCopy: () => void;
  onDownload: () => void;
  onMaximize?: () => void;
  onMinimize?: () => void;
}) {
  const isPreview = view === 'preview';

  return (
    <div className="flex items-center gap-0.5">
      <ToolbarButton label={isPreview ? 'Show source' : 'Show preview'} onClick={onToggleView}>
        <Icon name={isPreview ? 'code' : 'chart'} size="0.875em" />
      </ToolbarButton>
      <ToolbarButton label={copied ? 'Copied!' : 'Copy source'} onClick={onCopy}>
        <Icon name={copied ? 'check' : 'copy'} size="0.875em" />
      </ToolbarButton>
      <ToolbarButton label="Download SVG" disabled={!isPreview} onClick={onDownload}>
        <Icon name="download" size="0.875em" />
      </ToolbarButton>
      {onMaximize != null ? (
        <ToolbarButton label="Maximize" onClick={onMaximize}>
          <Icon name="expand" size="0.875em" />
        </ToolbarButton>
      ) : null}
      {onMinimize != null ? (
        <ToolbarButton label="Minimize" onClick={onMinimize}>
          <Icon name="compress" size="0.875em" />
        </ToolbarButton>
      ) : null}
    </div>
  );
}

function MermaidDiagramImpl({ code, darkTheme = false, className }: MermaidDiagramProps) {
  const [view, setView] = useState<'preview' | 'source'>('preview');
  const [copied, setCopied] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const previewRootRef = useRef<HTMLDivElement>(null);

  const handleCopy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    });
  };

  const handleDownload = () => {
    const root = previewRootRef.current;
    if (root == null) return;
    downloadSvgFromRoot({ root, filename: 'mermaid-diagram.svg' });
  };

  const toggleView = () => {
    setView(current => (current === 'preview' ? 'source' : 'preview'));
  };

  const body = (
    <MermaidBody
      code={code}
      darkTheme={darkTheme}
      view={view}
      previewRef={previewRootRef}
      className={maximized ? 'min-h-0 flex-1' : 'max-h-[28rem]'}
    />
  );

  return (
    <div
      className={cn(
        'aui-mermaid-diagram my-2 max-w-full min-w-0 overflow-hidden rounded-md border border-input-border bg-secondary-bg/40',
        className,
      )}
      data-testid="aui-mermaid-diagram"
      data-view={view}
      data-maximized={maximized ? 'true' : 'false'}
    >
      <div
        className="aui-mermaid-toolbar flex flex-wrap items-center justify-between gap-1 border-b border-input-border px-1.5 py-1"
        data-testid="aui-mermaid-toolbar"
      >
        <span className="px-1.5 text-xs font-medium text-text-secondary">Mermaid</span>
        <MermaidToolbarActions
          view={view}
          copied={copied}
          onToggleView={toggleView}
          onCopy={handleCopy}
          onDownload={handleDownload}
          onMaximize={() => {
            setMaximized(true);
          }}
        />
      </div>

      {/* One rendered diagram only — move into the dialog when maximized to avoid dual SVG ids. */}
      {maximized ? null : body}

      {maximized ? (
        <Dialog
          open
          onOpenChange={open => {
            setMaximized(open);
          }}
          aria-label="Mermaid diagram"
          className="max-w-5xl border border-input-border"
        >
          <DialogContent className="flex h-[85dvh] max-w-none flex-col gap-0 p-0">
            <div
              className="aui-mermaid-toolbar flex flex-wrap items-center justify-between gap-1 border-b border-input-border px-1.5 py-1"
              data-testid="aui-mermaid-toolbar-maximized"
            >
              <span className="px-1.5 text-xs font-medium text-text-secondary">Mermaid</span>
              <MermaidToolbarActions
                view={view}
                copied={copied}
                onToggleView={toggleView}
                onCopy={handleCopy}
                onDownload={handleDownload}
                onMinimize={() => {
                  setMaximized(false);
                }}
              />
            </div>
            {body}
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

/** Memoized so closed fences do not reparse while later markdown streams in. */
export const MermaidDiagram: ComponentType<MermaidDiagramProps> = memo(MermaidDiagramImpl);

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    MermaidDiagram: typeof MermaidDiagram;
  }
}
