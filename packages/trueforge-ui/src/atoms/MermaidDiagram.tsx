'use client';

import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';

import { Icon } from '../icons/Icon.js';
import { useSlot } from '../theme/SlotsProvider.js';
import { cn } from './lib/cn.js';
import { MERMAID_DARK_CONFIG, MERMAID_LIGHT_CONFIG, neutralizeInlineColors } from './lib/mermaidTheme.js';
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

/** When a diagram carries `%%{init}%%` or YAML frontmatter, drop it so it cannot override our theme or security config. */
function stripConfigOverrides(code: string): string {
  return code.replace(/^\s*---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '').replace(/%%\{[\s\S]*?\}%%/g, '');
}

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

const DIAGRAM_TYPE_LABELS: Record<string, string> = {
  graph: 'Flowchart',
  flowchart: 'Flowchart',
  sequenceDiagram: 'Sequence Diagram',
  classDiagram: 'Class Diagram',
  stateDiagram: 'State Diagram',
  'stateDiagram-v2': 'State Diagram',
  erDiagram: 'Entity Relationship Diagram',
  gantt: 'Gantt Chart',
  pie: 'Pie Chart',
  gitGraph: 'Git Graph',
  userJourney: 'User Journey',
  timeline: 'Timeline',
  mindmap: 'Mindmap',
  quadrantChart: 'Quadrant Chart',
  'xychart-beta': 'XY Chart',
  sankey: 'Sankey Diagram',
};

function cleanTitle(raw: string): string {
  return raw.trim().replace(/^["']|["']$/g, '');
}

/** A chart names itself in its frontmatter or `title` line (e.g. a Gantt title); untitled charts fall back to their type. */
function getDiagramTitle(code: string): string {
  const frontmatter = /^\s*---\r?\n([\s\S]*?)\r?\n---/.exec(code)?.[1];
  const declared =
    (frontmatter ? /^\s*title\s*:\s*(.+)$/m.exec(frontmatter)?.[1] : undefined) ??
    /^\s*accTitle\s*:\s*(.+)$/m.exec(code)?.[1] ??
    /^\s*(?:pie|xychart(?:-beta)?|quadrantChart)\b[^\n]*?\btitle\s+(.+)$/m.exec(code)?.[1] ??
    /^\s*title\s+(.+)$/m.exec(code)?.[1];
  if (declared) return cleanTitle(declared);
  const firstWord = code
    .replace(/^\s*---\r?\n[\s\S]*?\r?\n---/, '')
    .split('\n')
    .map(line => line.trim())
    .find(line => line !== '' && !line.startsWith('%%') && !line.startsWith('---'))
    ?.split(/\s+/)[0];
  return (firstWord ? DIAGRAM_TYPE_LABELS[firstWord] : undefined) ?? 'Mermaid';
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
        mermaid.initialize(darkTheme ? MERMAID_DARK_CONFIG : MERMAID_LIGHT_CONFIG);
        const stripped = stripConfigOverrides(code);
        const { svg } = await mermaid.render(renderId, darkTheme ? neutralizeInlineColors(stripped) : stripped);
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
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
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
      className={cn('h-7 w-7', className)}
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
    // `margin: auto` centres a diagram narrower than the chat box; when zoom makes it wider it resolves to 0, so scrolling is not clipped.
    svgElement.style.display = 'block';
    svgElement.style.marginLeft = 'auto';
    svgElement.style.marginRight = 'auto';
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
  const chartTitle = getDiagramTitle(code);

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
        'aui-mermaid-diagram relative flex min-w-0 max-w-full flex-col overflow-hidden rounded-md border border-input-border',
        maximized ? 'h-full' : 'my-2',
        className,
      )}
      data-testid="aui-mermaid-diagram"
    >
      <div className="flex items-center justify-between gap-1 border-b border-input-border px-1.5 py-1">
        <span className="min-w-0 truncate px-1.5 text-xs font-medium text-text-secondary" title={chartTitle}>
          {chartTitle}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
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
      {view === 'preview' ? (
        <div
          className="absolute right-2 bottom-2 z-10 flex items-center rounded-md border border-input-border bg-card-bg p-0.5 shadow-sm"
          data-testid="aui-mermaid-zoom-controls"
        >
          <ToolbarButton
            label="Zoom out"
            disabled={!isPreviewReady || zoom <= ZOOM_MIN}
            onClick={handleZoomOut}
            className="h-5 w-5"
          >
            <Icon name="zoom-out" size="0.75em" />
          </ToolbarButton>
          <span className="w-7 text-center text-[0.625rem] whitespace-nowrap tabular-nums text-text-secondary">
            {Math.round(zoom * 100)}%
          </span>
          <ToolbarButton
            label="Zoom in"
            disabled={!isPreviewReady || zoom >= ZOOM_MAX}
            onClick={handleZoomIn}
            className="h-5 w-5"
          >
            <Icon name="zoom-in" size="0.75em" />
          </ToolbarButton>
        </div>
      ) : null}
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
