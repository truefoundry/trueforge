'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';

import { clampPreviewWidth, sessionArtifactsReservedPx } from '../filePreview/previewPaneWidth.js';
import { FILE_PREVIEW_HIGHLIGHT_CHAR_LIMIT, type ReadFilePreviewResult } from '../filePreview/readFilePreview.js';
import { svgIntrinsicSize } from '../filePreview/svgIntrinsicSize.js';
import { Icon } from '../icons/Icon.js';
import { useSlot, useThemeMode } from '../theme/SlotsProvider.js';
import { artifactType } from './artifacts/artifactDisplay.js';
import type { FilePreviewTabsProps } from './FilePreviewTabs.js';
import { auiButtonClass } from './lib/buttonClasses.js';
import { cn } from './lib/cn.js';
import { Button } from './primitives/Button.js';
import { Spinner } from './primitives/Spinner.js';
import { LightTooltip } from './primitives/Tooltip.js';
import { ZoomPanViewport } from './primitives/ZoomPanViewport.js';

export type FilePreviewView =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | Exclude<ReadFilePreviewResult, { status: 'media' }>
  | { status: 'media'; media: 'image' | 'pdf'; objectUrl: string };

export type FilePreviewPanelProps = {
  name: string;
  placement: 'side' | 'overlay' | 'full' | 'fill';
  view: FilePreviewView;
  onClose: () => void;
  /** Omit to hide the download control (e.g. the viewer lacks read access). */
  onDownload?: () => void;
  onEnterFullPage?: () => void;
  onExitFullPage?: () => void;
  onReload?: () => void;
  /** Host-owned share control (e.g. anchored ShareArtifactDialog trigger). */
  shareControl?: ReactNode;
  downloadBusy?: boolean;
  /** Set when several files are open; shown in a row above the header. */
  tabs?: FilePreviewTabsProps;
  /** Folder artifacts show `browser` beside the preview; maximized with a file open, the list is hidden. */
  folder?: { browser: ReactNode; fileOpen: boolean };
  /** Side-pane width in CSS pixels. Overlay, fill, and full-page placement ignore this. */
  widthPx?: number;
  onWidthChange?: (widthPx: number) => void;
  /** When expanded to `full`, portal into this container (e.g. main pane next to the sidebar) instead of staying inside a drawer. */
  fullPagePortalTarget?: HTMLElement | null;
  /** With a portal target, span from its left edge to the viewport's top, right, and bottom, non-modally so the sidebar stays usable. */
  fullPageEdgeToEdge?: boolean;
};

function ZoomableImage({ name, objectUrl }: { name: string; objectUrl: string }) {
  const [probe, setProbe] = useState<
    { status: 'loading' } | { status: 'ready'; width: number; height: number } | { status: 'failed' }
  >({ status: 'loading' });

  // Size comes from an off-screen probe so the visible img mounts once; remounting would restart animated GIFs.
  useEffect(() => {
    setProbe({ status: 'loading' });
    const image = new Image();
    image.onload = () =>
      setProbe(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { status: 'ready', width: image.naturalWidth, height: image.naturalHeight }
          : { status: 'failed' },
      );
    image.onerror = () => setProbe({ status: 'failed' });
    image.src = objectUrl;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [objectUrl]);

  if (probe.status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center text-text-secondary">
        <Spinner size={20} />
      </div>
    );
  }

  // Undecodable images keep the plain element so the browser's broken-image alt text still shows.
  if (probe.status === 'failed') {
    return (
      <div className="flex h-full items-center justify-center p-4">
        <img src={objectUrl} alt={name} className="max-h-full max-w-full object-contain" />
      </div>
    );
  }

  return (
    <ZoomPanViewport contentSize={{ width: probe.width, height: probe.height }}>
      <img src={objectUrl} alt={name} draggable={false} className="block h-full w-full" />
    </ZoomPanViewport>
  );
}

// Injected so the frame's default body margin and inline baseline gap do not clip the SVG.
const SVG_FRAME_RESET = '<style>html,body{margin:0}svg{display:block}</style>';

function ZoomableSvg({ name, text }: { name: string; text: string }) {
  return (
    <ZoomPanViewport contentSize={svgIntrinsicSize(text)}>
      <iframe
        title={name}
        // Scripts and same-origin stay omitted so SVG cannot run with the chat origin.
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={SVG_FRAME_RESET + text}
        // The wrapper owns pan and zoom gestures, so the frame must not swallow pointer events.
        className="pointer-events-none block h-full w-full border-0 bg-white"
      />
    </ZoomPanViewport>
  );
}

function PreviewBody({ name, view }: { name: string; view: FilePreviewView }) {
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');
  const Markdown = useSlot('Markdown');
  const darkTheme = useThemeMode() === 'dark';

  if (view.status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center text-text-secondary">
        <Spinner size={20} />
      </div>
    );
  }

  // Binary, empty, or oversized files: the header already names the file, so only the icon and reason show.
  if (view.status === 'unavailable') {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Icon name="file" size={48} className="text-text-secondary" />
        <span className="text-sm text-text-secondary">{view.message}</span>
      </div>
    );
  }

  if (view.status === 'error') {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-text-secondary">
        {view.message}
      </div>
    );
  }

  if (view.status === 'media') {
    if (view.media === 'image') {
      return <ZoomableImage key={view.objectUrl} name={name} objectUrl={view.objectUrl} />;
    }
    return (
      <iframe
        title={name}
        src={`${view.objectUrl}#toolbar=0&navpanes=0`}
        className="absolute inset-0 h-full w-full border-0"
      />
    );
  }

  if (view.status === 'svg') {
    return <ZoomableSvg key={view.text} name={name} text={view.text} />;
  }

  if (view.status === 'html') {
    return (
      <iframe
        title={name}
        // Scripts and forms run only after the page is opened. Popups stay off, and same-origin is omitted so the page cannot read the chat.
        sandbox="allow-scripts allow-forms"
        referrerPolicy="no-referrer"
        srcDoc={view.text}
        className="absolute inset-0 h-full w-full border-0 bg-white"
      />
    );
  }

  if (view.status === 'markdown') {
    return (
      <div className="px-4 py-3">
        <Markdown content={view.text} />
      </div>
    );
  }

  if (view.language != null && view.text.length <= FILE_PREVIEW_HIGHLIGHT_CHAR_LIMIT) {
    return (
      <SyntaxHighlighter
        code={view.text}
        language={view.language}
        showLineNumbers
        darkTheme={darkTheme}
        // Stretch the highlighted `pre` past the code so its theme background fills the panel.
        className="my-0 flex h-full min-h-full flex-col rounded-none [&>pre]:flex-1"
      />
    );
  }

  return (
    <pre className="m-0 min-h-full whitespace-pre-wrap break-words p-4 font-mono text-sm text-text-primary">
      {view.text}
    </pre>
  );
}

function FullPagePreviewDialog({
  boundsTarget,
  edgeToEdge,
  onExit,
  children,
}: {
  boundsTarget: HTMLElement;
  edgeToEdge: boolean;
  onExit?: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [rect, setRect] = useState(() => boundsTarget.getBoundingClientRect());

  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (el != null && !el.open) {
      if (edgeToEdge) el.show();
      else el.showModal();
    }
    const sync = () => setRect(boundsTarget.getBoundingClientRect());
    sync();
    window.addEventListener('resize', sync);
    // Collapsing or expanding the sidebar resizes the pane without a window resize.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null;
    observer?.observe(boundsTarget);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', sync);
      if (el?.open) el.close();
    };
  }, [boundsTarget, edgeToEdge]);

  const handleCancel = (event: React.SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onExit?.();
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      closedby="closerequest"
      onCancel={handleCancel}
      style={
        edgeToEdge
          ? { left: `${rect.left - 1}px`, top: 0, width: `calc(100vw - ${rect.left - 1}px)`, height: '100dvh' }
          : {
              left: `${rect.left}px`,
              top: `${rect.top}px`,
              width: `${rect.width}px`,
              height: `${rect.height}px`,
            }
      }
      className={cn(
        'fixed m-0 max-h-none max-w-none overflow-hidden border-0 p-0 backdrop:bg-transparent',
        // Starts 1px left to sit exactly on the shell card's border, so the divider runs unbroken up to the top
        // edge where the card's rounded corner would otherwise end it.
        edgeToEdge
          ? 'z-50 border-l border-border bg-primary-bg [&>[data-slot=aui_file-preview]]:rounded-none'
          : 'bg-transparent',
      )}
    >
      {children}
    </dialog>,
    boundsTarget,
  );
}

function resizePreview(aside: HTMLElement, requested: number, onWidthChange: (widthPx: number) => void) {
  const row = aside.parentElement;
  const rowWidth = row?.getBoundingClientRect().width ?? 0;
  onWidthChange(clampPreviewWidth({ requested, rowWidth, reservedPx: sessionArtifactsReservedPx(row) }));
}

export function FilePreviewPanel({
  name,
  placement,
  view,
  onClose,
  onDownload,
  onEnterFullPage,
  onExitFullPage,
  onReload,
  shareControl,
  downloadBusy = false,
  tabs,
  folder,
  widthPx,
  onWidthChange,
  fullPagePortalTarget,
  fullPageEdgeToEdge = false,
}: FilePreviewPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const FilePreviewTabs = useSlot('FilePreviewTabs');
  // A folder has nothing to reload or download until one of its files is open.
  const previewing = folder == null || folder.fileOpen;
  // Maximized, the preview gets the whole width; the list returns when the pane is restored.
  const listHidden = folder?.fileOpen === true && placement === 'full';
  const showResizeHandle = placement === 'side' && onWidthChange != null;
  // Fixed for the element's lifetime so a placement change never restarts the mount animation.
  const [mountPlacement] = useState(placement);
  // Maximize or minimize can remount the <aside> (full page moves into a dialog); once the placement has
  // changed, the enter/grow animation must not replay on that remount.
  const [seenPlacement, setSeenPlacement] = useState(placement);
  const [placementChanged, setPlacementChanged] = useState(false);
  if (placement !== seenPlacement) {
    setSeenPlacement(placement);
    setPlacementChanged(true);
  }
  useEffect(() => {
    // A tab picked inside the panel keeps focus, so the keyboard stays in the tab strip.
    const focused = document.activeElement;
    if (focused?.getAttribute('role') === 'tab' && panelRef.current?.contains(focused)) return;
    panelRef.current?.focus();
  }, [name, placement]);

  const handleCloseTab = (key: string) => {
    tabs?.onClose(key);
    // The closed tab's button unmounts; focus stays in the panel so Escape keeps working.
    panelRef.current?.focus();
  };

  const onResizePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (onWidthChange == null) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const aside = panelRef.current;
    if (aside == null) return;
    if (typeof handle.setPointerCapture === 'function') handle.setPointerCapture(event.pointerId);
    const originX = event.clientX;
    const originWidth = aside.getBoundingClientRect().width;

    const move = (ev: PointerEvent) => {
      resizePreview(aside, originWidth + (originX - ev.clientX), onWidthChange);
    };
    const end = (ev: PointerEvent) => {
      if (typeof handle.hasPointerCapture === 'function' && handle.hasPointerCapture(ev.pointerId)) {
        handle.releasePointerCapture(ev.pointerId);
      }
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    // preventDefault so a parent modal <dialog> does not also cancel (drawer close) on the same Escape.
    event.preventDefault();
    event.stopPropagation();
    if (placement === 'full' && onExitFullPage != null) onExitFullPage();
    else onClose();
  };

  const onResizeHandleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (onWidthChange == null || panelRef.current == null) return;
    const step = event.shiftKey ? 48 : 16;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    const origin = panelRef.current.getBoundingClientRect().width;
    const delta = event.key === 'ArrowLeft' ? step : -step;
    resizePreview(panelRef.current, origin + delta, onWidthChange);
  };

  const panel = (
    <aside
      ref={panelRef}
      tabIndex={-1}
      data-slot="aui_file-preview"
      data-placement={placement}
      data-mount-placement={mountPlacement}
      data-placement-changed={placementChanged ? '' : undefined}
      aria-label={`Preview of ${name}`}
      onKeyDown={onPanelKeyDown}
      style={placement === 'side' && widthPx != null ? { width: `${widthPx}px` } : undefined}
      className={cn(
        'aui-file-preview relative flex min-h-0 min-w-0 flex-col bg-primary-bg outline-none',
        placement === 'overlay' && 'absolute inset-0 z-30',
        // Fills the chat pane only. The app sidebar and top bar stay visible.
        placement === 'full' && 'absolute inset-0 z-30 overflow-hidden rounded-xl',
        placement === 'side' && 'h-full shrink-0 border-l border-border',
        placement === 'side' && widthPx == null && 'w-1/2',
        placement === 'fill' && 'h-full w-full flex-1',
      )}
    >
      {showResizeHandle ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize preview"
          {...(widthPx != null ? { 'aria-valuenow': Math.round(widthPx) } : {})}
          tabIndex={0}
          title="Drag to resize"
          onPointerDown={onResizePointerDown}
          onKeyDown={onResizeHandleKeyDown}
          className="group/resizer absolute inset-y-0 -left-2 z-20 flex w-4 cursor-col-resize touch-none items-center justify-center focus-visible:outline-none"
        >
          <div
            aria-hidden
            className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border group-hover/resizer:bg-primary-button-bg"
          />
          <div
            aria-hidden
            className={cn(
              'relative flex h-10 w-3.5 items-center justify-center rounded-full border border-border shadow-sm',
              'bg-primary-bg text-text-secondary',
              'group-hover/resizer:border-primary-button-bg group-hover/resizer:bg-primary-button-bg group-hover/resizer:text-primary-button-text',
              'group-focus-visible/resizer:border-primary-button-bg group-focus-visible/resizer:bg-primary-button-bg group-focus-visible/resizer:text-primary-button-text',
            )}
          >
            <Icon name="grip-vertical" size={12} />
          </div>
        </div>
      ) : null}
      {tabs == null ? null : (
        <div className="flex h-9 shrink-0 items-center border-b border-border px-2">
          <FilePreviewTabs {...tabs} onClose={handleCloseTab} />
        </div>
      )}
      <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border py-0 pl-3 pr-2.5">
        <Icon
          name={previewing ? artifactType({ name, isDir: false }).icon : 'folder'}
          size={16}
          className="shrink-0 text-text-secondary"
        />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary">{name}</span>
        {onReload != null && previewing ? (
          <LightTooltip title="Reload" side="bottom">
            <Button.Ghost
              type="button"
              size="icon"
              className="h-7 w-7"
              onClick={onReload}
              disabled={view.status === 'loading'}
              aria-label="Reload preview"
            >
              <Icon name="refresh-cw" size={14} className={cn(view.status === 'loading' && 'animate-spin')} />
            </Button.Ghost>
          </LightTooltip>
        ) : null}
        {placement === 'full' && onExitFullPage != null ? (
          <LightTooltip title="Exit full page" side="bottom">
            <button
              type="button"
              onClick={onExitFullPage}
              aria-label="Exit full page"
              className={auiButtonClass({ variant: 'ghost', size: 'icon', className: 'h-7 w-7' })}
            >
              <Icon name="compress" size={14} />
            </button>
          </LightTooltip>
        ) : null}
        {placement !== 'full' && onEnterFullPage != null ? (
          <LightTooltip title="Full page" side="bottom">
            <button
              type="button"
              onClick={onEnterFullPage}
              aria-label="Full page"
              className={auiButtonClass({ variant: 'ghost', size: 'icon', className: 'h-7 w-7' })}
            >
              <Icon name="expand" size={14} />
            </button>
          </LightTooltip>
        ) : null}
        {shareControl}
        {previewing && onDownload != null ? (
          <LightTooltip title="Download" side="bottom">
            <button
              type="button"
              onClick={onDownload}
              disabled={downloadBusy}
              aria-busy={downloadBusy || undefined}
              aria-label={downloadBusy ? `Downloading ${name}` : `Download ${name}`}
              className={auiButtonClass({ variant: 'ghost', size: 'icon', className: 'h-7 w-7' })}
            >
              {downloadBusy ? <Spinner size={14} /> : <Icon name="download" size={14} />}
            </button>
          </LightTooltip>
        ) : null}
        <LightTooltip title="Close" side="bottom">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className={auiButtonClass({ variant: 'ghost', size: 'icon', className: 'h-7 w-7' })}
          >
            <Icon name="xmark" size={14} />
          </button>
        </LightTooltip>
      </header>
      <div className="flex min-h-0 flex-1">
        {/* Stays mounted when hidden so expanded folders survive a maximize/restore. */}
        {folder == null ? null : (
          <div hidden={listHidden} className="h-full w-56 shrink-0 overflow-auto border-r border-border p-2">
            {folder.browser}
          </div>
        )}
        <div
          className={cn(
            'relative h-full min-h-0 min-w-0 flex-1',
            previewing &&
              (view.status === 'html' || view.status === 'svg' || (view.status === 'media' && view.media === 'pdf'))
              ? 'overflow-hidden'
              : 'overflow-auto',
          )}
        >
          {previewing ? (
            <PreviewBody name={name} view={view} />
          ) : (
            <div className="flex h-full items-center justify-center px-6 text-center text-sm text-text-secondary">
              Select a file to preview
            </div>
          )}
        </div>
      </div>
    </aside>
  );

  if (placement === 'full' && fullPagePortalTarget != null) {
    return (
      <FullPagePreviewDialog
        boundsTarget={fullPagePortalTarget}
        edgeToEdge={fullPageEdgeToEdge}
        {...(onExitFullPage != null ? { onExit: onExitFullPage } : {})}
      >
        {panel}
      </FullPagePreviewDialog>
    );
  }

  return panel;
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    FilePreviewPanel: typeof FilePreviewPanel;
  }
}
