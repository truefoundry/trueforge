'use client';

import { memo, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode, type RefObject } from 'react';
import { MermaidBlock, MermaidService } from 'react-markdown-mermaid';

import { Icon } from '../icons/Icon.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { cn } from './lib/cn.js';
import { Dialog, DialogContent } from './primitives/Dialog.js';
import { IconButton } from './primitives/IconButton.js';

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2.5;
const ZOOM_STEP = 0.25;

export type MermaidDiagramProps = {
  code: string;
  darkTheme?: boolean;
  className?: string;
};

/** Dark-only mermaid palette. Light keeps Mermaid's stock `default` theme. */
const DARK_MERMAID_THEME_VARIABLES = {
  darkMode: true,
  background: 'transparent',
  primaryColor: '#343439',
  primaryTextColor: '#fdfdfd',
  primaryBorderColor: '#3f3f46',
  secondaryColor: '#27272a',
  tertiaryColor: '#1f1f22',
  mainBkg: '#343439',
  nodeBorder: '#3f3f46',
  clusterBkg: '#27272a',
  clusterBorder: '#343439',
  titleColor: '#fdfdfd',
  textColor: '#fdfdfd',
  nodeTextColor: '#fdfdfd',
  // Edge Yes/No chips — dark fill so light label text stays readable.
  edgeLabelBackground: '#27272a',
  lineColor: '#52525b',
  arrowheadColor: '#52525b',
  defaultLinkColor: '#52525b',
};

/**
 * Stable config objects so Markdown re-renders during streaming do not recreate
 * mermaidConfig identity and retrigger MermaidBlock initialize/render.
 * securityLevel + htmlLabels pin safety independently of library defaults.
 */
const LIGHT_MERMAID_CONFIG = {
  startOnLoad: false,
  securityLevel: 'strict',
  theme: 'default',
  flowchart: { useMaxWidth: true, htmlLabels: false },
};

const DARK_MERMAID_CONFIG = {
  startOnLoad: false,
  securityLevel: 'strict',
  theme: 'dark',
  themeVariables: DARK_MERMAID_THEME_VARIABLES,
  flowchart: { useMaxWidth: true, htmlLabels: false },
};

/** Last theme applied to the singleton MermaidService — avoid reset on remount. */
let lastMermaidDarkTheme: boolean | undefined;

/**
 * Strip directives and markup that can open network/DOM sinks outside Markdown's
 * external URL confirm gates (click links, HTML labels, init frontmatter).
 */
export function sanitizeMermaidSource(code: string): string {
  return (
    code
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

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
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

function MermaidZoomFrame({ zoom, children }: { zoom: number; children: ReactNode }) {
  const innerRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = innerRef.current;
    if (el == null) return;

    const update = () => {
      setNatural({ width: el.offsetWidth, height: el.offsetHeight });
    };
    update();

    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div
      className="aui-mermaid-zoom-frame"
      style={{
        width: natural.width > 0 ? natural.width * zoom : undefined,
        height: natural.height > 0 ? natural.height * zoom : undefined,
        overflow: 'hidden',
      }}
    >
      <div
        ref={innerRef}
        className="aui-mermaid-zoom-inner w-fit"
        style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
      >
        {children}
      </div>
    </div>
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
  const [zoom, setZoom] = useState(1);
  const safeCode = useMemo(() => sanitizeMermaidSource(code), [code]);
  const mermaidConfig = darkTheme ? DARK_MERMAID_CONFIG : LIGHT_MERMAID_CONFIG;

  // Only reset the singleton when the theme actually flips — not on maximize remount.
  useEffect(() => {
    if (lastMermaidDarkTheme === darkTheme) return;
    lastMermaidDarkTheme = darkTheme;
    MermaidService.getInstance().reset();
  }, [darkTheme]);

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
          <MermaidZoomFrame zoom={zoom}>
            <MermaidBlock
              key={darkTheme ? 'mermaid-dark' : 'mermaid-light'}
              code={safeCode}
              className="aui-mermaid"
              mermaidConfig={mermaidConfig}
            />
          </MermaidZoomFrame>
        </div>

        <div
          className="aui-mermaid-zoom-controls absolute right-2 bottom-2 z-10 flex items-center gap-0.5 rounded-md border border-input-border bg-card-bg/95 p-0.5 shadow-sm"
          data-testid="aui-mermaid-zoom-controls"
        >
          <ToolbarButton
            label="Zoom out"
            disabled={zoom <= ZOOM_MIN}
            onClick={() => {
              setZoom(current => clampZoom(current - ZOOM_STEP));
            }}
          >
            <Icon name="zoom-out" size="0.875em" />
          </ToolbarButton>
          <ToolbarButton
            label="Zoom in"
            disabled={zoom >= ZOOM_MAX}
            onClick={() => {
              setZoom(current => clampZoom(current + ZOOM_STEP));
            }}
          >
            <Icon name="zoom-in" size="0.875em" />
          </ToolbarButton>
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

      {/* One MermaidBlock only — move into the dialog when maximized to avoid dual SVG ids. */}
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
