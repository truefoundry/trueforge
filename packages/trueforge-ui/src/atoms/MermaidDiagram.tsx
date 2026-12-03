'use client';

import type { MermaidConfig } from 'mermaid';
import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';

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

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 6;
const ZOOM_FACTOR = 1.25;

// Strict mode makes Mermaid sanitize labels and disable click handlers, so model output cannot inject markup.
const SHARED_CONFIG: MermaidConfig = { startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true };

const LIGHT_CONFIG: MermaidConfig = { ...SHARED_CONFIG, theme: 'default' };

const DARK_CONFIG: MermaidConfig = {
  ...SHARED_CONFIG,
  theme: 'dark',
  themeVariables: {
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
    edgeLabelBackground: '#27272a',
    lineColor: '#52525b',
    arrowheadColor: '#52525b',
    defaultLinkColor: '#52525b',
  },
};

/** When a diagram carries `%%{init}%%` or YAML frontmatter, drop it so it cannot override our theme or security config. */
function stripConfigOverrides(code: string): string {
  return code.replace(/^\s*---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '').replace(/%%\{[\s\S]*?\}%%/g, '');
}

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

type RenderState = { status: 'loading' } | { status: 'ready'; svg: string } | { status: 'error' };

function useMermaidSvg({ code, darkTheme }: { code: string; darkTheme: boolean }): RenderState {
  // Mermaid uses the id in CSS selectors, so keep only characters that are valid there.
  const renderId = `aui-mermaid-${useId().replace(/[^a-zA-Z0-9-]/g, '')}`;
  const [state, setState] = useState<RenderState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    // Loaded on demand so chats without diagrams never download Mermaid.
    import('mermaid')
      .then(async ({ default: mermaid }) => {
        mermaid.initialize(darkTheme ? DARK_CONFIG : LIGHT_CONFIG);
        const { svg } = await mermaid.render(renderId, stripConfigOverrides(code));
        if (!cancelled) setState({ status: 'ready', svg });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [code, darkTheme, renderId]);

  return state;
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

function MermaidPreview({ svg, zoom, lockHeight }: { svg: string; zoom: number; lockHeight: boolean }) {
  const viewportRef = useRef<HTMLDivElement>(null);

  // Zoom scales the SVG from its fit-to-width size; the viewport keeps its first height so zooming
  // scrolls inside the box instead of resizing the chat message.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const svgElement = viewport?.querySelector('svg');
    if (viewport == null || svgElement == null) return;
    const naturalWidth = Number(svgElement.getAttribute('viewBox')?.split(/[\s,]+/)[2]);
    svgElement.style.width = `${zoom * 100}%`;
    svgElement.style.maxWidth = naturalWidth > 0 ? `${naturalWidth * zoom}px` : 'none';
    svgElement.style.height = 'auto';
    if (lockHeight && viewport.style.height === '') {
      viewport.style.height = `${viewport.offsetHeight}px`;
    }
  }, [svg, zoom, lockHeight]);

  return (
    <div
      ref={viewportRef}
      className={cn('min-h-0 min-w-0 overflow-auto p-2', lockHeight ? 'max-h-[28rem]' : 'flex-1')}
      data-testid="aui-mermaid-preview"
      // Mermaid output is sanitized by securityLevel 'strict'.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

function MermaidDiagramImpl({ code, darkTheme = false, className }: MermaidDiagramProps) {
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');
  const render = useMermaidSvg({ code, darkTheme });
  const [view, setView] = useState<'preview' | 'source'>('preview');
  const [zoom, setZoom] = useState(1);
  const [copied, setCopied] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const isPreviewReady = view === 'preview' && render.status === 'ready';

  const handleToggleView = () => setView(current => (current === 'preview' ? 'source' : 'preview'));
  const handleZoomIn = () => setZoom(current => clampZoom(current * ZOOM_FACTOR));
  const handleZoomOut = () => setZoom(current => clampZoom(current / ZOOM_FACTOR));
  const handleToggleMaximized = () => setMaximized(current => !current);

  const handleCopy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleDownload = () => {
    if (render.status !== 'ready') return;
    const url = URL.createObjectURL(new Blob([render.svg], { type: 'image/svg+xml;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'diagram.svg';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  let body: ReactNode;
  if (view === 'source') {
    body = <SyntaxHighlighter code={code} language="mermaid" darkTheme={darkTheme} className="my-0 rounded-none" />;
  } else if (render.status === 'ready') {
    body = <MermaidPreview svg={render.svg} zoom={zoom} lockHeight={!maximized} />;
  } else {
    body = (
      <p className="px-3 py-2 text-sm text-text-secondary">
        {render.status === 'error' ? "Couldn't render this diagram." : 'Rendering diagram…'}
      </p>
    );
  }

  const panel = (
    <div
      className={cn(
        'aui-mermaid-diagram flex min-w-0 max-w-full flex-col overflow-hidden rounded-md border border-input-border',
        maximized ? 'h-full' : 'my-2',
        className,
      )}
      data-testid="aui-mermaid-diagram"
    >
      <div className="flex items-center justify-between gap-1 border-b border-input-border px-1.5 py-1">
        <span className="px-1.5 text-xs font-medium text-text-secondary">Mermaid</span>
        <div className="flex items-center gap-0.5">
          <ToolbarButton label="Zoom out" disabled={!isPreviewReady || zoom <= ZOOM_MIN} onClick={handleZoomOut}>
            <Icon name="zoom-out" size="0.875em" />
          </ToolbarButton>
          <span className="w-10 text-center text-xs tabular-nums text-text-secondary">{Math.round(zoom * 100)}%</span>
          <ToolbarButton label="Zoom in" disabled={!isPreviewReady || zoom >= ZOOM_MAX} onClick={handleZoomIn}>
            <Icon name="zoom-in" size="0.875em" />
          </ToolbarButton>
          <ToolbarButton label={view === 'preview' ? 'Show source' : 'Show preview'} onClick={handleToggleView}>
            <Icon name={view === 'preview' ? 'code' : 'chart'} size="0.875em" />
          </ToolbarButton>
          <ToolbarButton label={copied ? 'Copied!' : 'Copy source'} onClick={handleCopy}>
            <Icon name={copied ? 'check' : 'copy'} size="0.875em" />
          </ToolbarButton>
          <ToolbarButton label="Download SVG" disabled={render.status !== 'ready'} onClick={handleDownload}>
            <Icon name="download" size="0.875em" />
          </ToolbarButton>
          <ToolbarButton label={maximized ? 'Minimize' : 'Maximize'} onClick={handleToggleMaximized}>
            <Icon name={maximized ? 'compress' : 'expand'} size="0.875em" />
          </ToolbarButton>
        </div>
      </div>
      {body}
    </div>
  );

  if (!maximized) return panel;

  // The panel moves into the dialog rather than being duplicated, so the SVG's ids stay unique on the page.
  return (
    <Dialog open onOpenChange={setMaximized} aria-label="Mermaid diagram" className="max-w-5xl">
      <DialogContent className="h-[85dvh] p-0">{panel}</DialogContent>
    </Dialog>
  );
}

/** Memoized so finished diagrams are not re-rendered while later markdown streams in. */
export const MermaidDiagram: ComponentType<MermaidDiagramProps> = memo(MermaidDiagramImpl);

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    MermaidDiagram: typeof MermaidDiagram;
  }
}
