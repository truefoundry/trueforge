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
import { Icon } from '../icons/Icon.js';
import { useSlot, useThemeMode } from '../theme/SlotsProvider.js';
import { artifactType } from './artifacts/artifactDisplay.js';
import { auiButtonClass } from './lib/buttonClasses.js';
import { cn } from './lib/cn.js';
import { Button } from './primitives/Button.js';
import { Spinner } from './primitives/Spinner.js';
import { LightTooltip } from './primitives/Tooltip.js';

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
  /** Folder artifacts show `browser` beside the preview; maximized with a file open, the list is hidden. */
  folder?: { browser: ReactNode; fileOpen: boolean };
  /** Side-pane width in CSS pixels. Overlay, fill, and full-page placement ignore this. */
  widthPx?: number;
  onWidthChange?: (widthPx: number) => void;
  /** When expanded to `full`, portal into this container (e.g. main pane next to the sidebar) instead of staying inside a drawer. */
  fullPagePortalTarget?: HTMLElement | null;
};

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

  if (view.status === 'error' || view.status === 'unavailable') {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-sm text-text-secondary">
        {view.message}
      </div>
    );
  }

  if (view.status === 'media') {
    if (view.media === 'image') {
      return (
        <div className="flex h-full items-center justify-center p-4">
          <img src={view.objectUrl} alt={name} className="max-h-full max-w-full object-contain" />
        </div>
      );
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
    return (
      <iframe
        title={name}
        // Scripts and same-origin stay omitted so SVG cannot run with the chat origin.
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={view.text}
        className="absolute inset-0 h-full w-full border-0 bg-white"
      />
    );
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
  onExit,
  children,
}: {
  boundsTarget: HTMLElement;
  onExit?: () => void;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [rect, setRect] = useState(() => boundsTarget.getBoundingClientRect());

  useLayoutEffect(() => {
    const el = dialogRef.current;
    if (el != null && !el.open) el.showModal();
    const sync = () => setRect(boundsTarget.getBoundingClientRect());
    sync();
    window.addEventListener('resize', sync);
    return () => {
      window.removeEventListener('resize', sync);
      if (el?.open) el.close();
    };
  }, [boundsTarget]);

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
      style={{
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      }}
      className="fixed m-0 max-h-none max-w-none overflow-hidden border-0 bg-transparent p-0 backdrop:bg-transparent"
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
  folder,
  widthPx,
  onWidthChange,
  fullPagePortalTarget,
}: FilePreviewPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  // A folder has nothing to reload or download until one of its files is open.
  const previewing = folder == null || folder.fileOpen;
  // Maximized, the preview gets the whole width; the list returns when the pane is restored.
  const listHidden = folder?.fileOpen === true && placement === 'full';
  const showResizeHandle = placement === 'side' && onWidthChange != null;
  // Fixed for the element's lifetime so a placement change never restarts the mount animation.
  const [mountPlacement] = useState(placement);
  // Side-pane rectangle captured just before expanding, so the reveal starts from it and minimize returns to it.
  const expandFromRef = useRef<DOMRect | null>(null);
  const restoreToRef = useRef<DOMRect | null>(null);
  const exitingRef = useRef(false);
  const lastPlacementRef = useRef<typeof placement | null>(null);

  useEffect(() => {
    panelRef.current?.focus();
  }, [name, placement]);

  useLayoutEffect(() => {
    exitingRef.current = false;
    const el = panelRef.current;
    const placementChanged = lastPlacementRef.current !== placement;
    const isMount = lastPlacementRef.current == null;
    lastPlacementRef.current = placement;
    if (placementChanged && !isMount && el != null && typeof el.getAnimations === 'function') {
      for (const anim of el.getAnimations()) anim.cancel();
    }
    const from = expandFromRef.current;
    expandFromRef.current = null;
    if (from != null) restoreToRef.current = from;
    if (from == null || el == null || placement !== 'full' || typeof el.animate !== 'function') return;
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const to = el.getBoundingClientRect();
    // Content is already laid out at full size; clip-path reveals it from the old rectangle outward.
    const start = `inset(${from.top - to.top}px ${to.right - from.right}px ${to.bottom - from.bottom}px ${from.left - to.left}px)`;
    el.animate({ clipPath: [start, 'inset(0px)'] }, { duration: 280, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
  }, [placement]);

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

  const handleExitFullPage = () => {
    if (onExitFullPage == null || exitingRef.current) return;
    const el = panelRef.current;
    const targetRect = restoreToRef.current;
    restoreToRef.current = null;
    const reducedMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (el == null || targetRect == null || typeof el.animate !== 'function' || reducedMotion) {
      onExitFullPage();
      return;
    }
    exitingRef.current = true;
    const from = el.getBoundingClientRect();
    const end = `inset(${targetRect.top - from.top}px ${from.right - targetRect.right}px ${from.bottom - targetRect.bottom}px ${targetRect.left - from.left}px)`;
    const anim = el.animate(
      { clipPath: ['inset(0px)', end] },
      { duration: 220, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
    );
    void anim.finished
      .catch(() => undefined)
      .finally(() => {
        exitingRef.current = false;
        onExitFullPage();
      });
  };

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return;
    // preventDefault so a parent modal <dialog> does not also cancel (drawer close) on the same Escape.
    event.preventDefault();
    event.stopPropagation();
    if (placement === 'full' && onExitFullPage != null) handleExitFullPage();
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

  const handleEnterFullPage = () => {
    if (onEnterFullPage == null) return;
    expandFromRef.current = panelRef.current?.getBoundingClientRect() ?? null;
    onEnterFullPage();
  };

  const panel = (
    <aside
      ref={panelRef}
      tabIndex={-1}
      data-slot="aui_file-preview"
      data-placement={placement}
      data-mount-placement={mountPlacement}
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
              onClick={handleExitFullPage}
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
              onClick={handleEnterFullPage}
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
        {...(onExitFullPage != null ? { onExit: handleExitFullPage } : {})}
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
