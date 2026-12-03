'use client';

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

import type { MermaidConfig } from 'mermaid';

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

export const MERMAID_ZOOM_MIN = 0.25;
export const MERMAID_ZOOM_MAX = 4;
export const MERMAID_ZOOM_STEP = 1.25;

const MAX_INLINE_HEIGHT_PX = 28 * 16;
const PX_PER_REM = 16;

/**
 * Safety is pinned here and in sanitizeMermaidSource, independently of library
 * defaults. Dark colours are CSS-only (styles.css) so this config stays the
 * stock light theme in both modes and no JS palette duplicates the CSS vars.
 */
const MERMAID_CONFIG: MermaidConfig = {
  startOnLoad: false,
  securityLevel: 'strict',
  theme: 'default',
  flowchart: { useMaxWidth: false, htmlLabels: false },
};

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

export function clampMermaidScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  return Math.min(MERMAID_ZOOM_MAX, Math.max(MERMAID_ZOOM_MIN, scale));
}

/**
 * Clamp for a manual zoom gesture starting from the current scale. The floor
 * is the lower of the current scale and 25%: a diagram fitted below 25% must
 * never snap up to the floor (which would clip it), and zooming in from a
 * fitted scale climbs gradually instead of jumping to 25%.
 */
export function clampMermaidManualScale({
  nextScale,
  currentScale,
}: {
  nextScale: number;
  currentScale: number;
}): number {
  if (!Number.isFinite(nextScale)) return currentScale;
  const floor = Math.min(currentScale, MERMAID_ZOOM_MIN);
  return Math.min(MERMAID_ZOOM_MAX, Math.max(floor, nextScale));
}

/**
 * Scale that fits the whole diagram inside the viewport; uniform only, never
 * distorted. Fit is exempt from the manual-zoom floor: a very large diagram
 * must shrink below 25% to stay fully in view, while button/wheel/pinch
 * zoom keeps the 25%..400% range.
 */
export function getMermaidFitScale({
  viewportWidth,
  viewportHeight,
  naturalWidth,
  naturalHeight,
}: {
  viewportWidth: number;
  viewportHeight: number;
  naturalWidth: number;
  naturalHeight: number;
}): number {
  if (viewportWidth <= 0 || viewportHeight <= 0 || naturalWidth <= 0 || naturalHeight <= 0) return 1;
  return Math.min(MERMAID_ZOOM_MAX, Math.min(viewportWidth / naturalWidth, viewportHeight / naturalHeight));
}

/**
 * Inline box height measured once: the height the diagram would take rendered
 * at container width, capped at 28rem (28 * 16px). Frozen afterwards so that
 * zooming and panning never resize the chat message.
 */
export function getMermaidInlineHeightPx({
  naturalWidth,
  naturalHeight,
  containerWidth,
}: {
  naturalWidth: number;
  naturalHeight: number;
  containerWidth: number;
}): number {
  if (naturalWidth <= 0 || naturalHeight <= 0) return MAX_INLINE_HEIGHT_PX;
  const widthScale = containerWidth > 0 && naturalWidth > containerWidth ? containerWidth / naturalWidth : 1;
  return Math.min(MAX_INLINE_HEIGHT_PX, naturalHeight * widthScale);
}

type Translate = { x: number; y: number };

function clampTranslate({
  x,
  y,
  scale,
  naturalWidth,
  naturalHeight,
  viewportWidth,
  viewportHeight,
}: Translate & {
  scale: number;
  naturalWidth: number;
  naturalHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}): Translate {
  // Content smaller than the viewport on an axis stays centred; larger content
  // may slide only until its far edge meets the viewport edge.
  const clampAxis = ({ scaled, viewport, value }: { scaled: number; viewport: number; value: number }): number => {
    if (scaled <= viewport) return (viewport - scaled) / 2;
    return Math.min(0, Math.max(viewport - scaled, value));
  };
  return {
    x: clampAxis({ scaled: naturalWidth * scale, viewport: viewportWidth, value: x }),
    y: clampAxis({ scaled: naturalHeight * scale, viewport: viewportHeight, value: y }),
  };
}

function centeredTranslate({
  scale,
  naturalWidth,
  naturalHeight,
  viewportWidth,
  viewportHeight,
}: {
  scale: number;
  naturalWidth: number;
  naturalHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}): Translate {
  return clampTranslate({
    x: (viewportWidth - naturalWidth * scale) / 2,
    y: (viewportHeight - naturalHeight * scale) / 2,
    scale,
    naturalWidth,
    naturalHeight,
    viewportWidth,
    viewportHeight,
  });
}

function parseNaturalSize(svg: string): { naturalWidth: number; naturalHeight: number } {
  const viewBox = /viewBox\s*=\s*"([^"]+)"/.exec(svg)?.[1];
  const parts =
    viewBox
      ?.trim()
      .split(/[\s,]+/)
      .map(Number) ?? [];
  const width = parts[2];
  const height = parts[3];
  if (width != null && height != null && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    return { naturalWidth: width, naturalHeight: height };
  }
  const widthAttr = Number(/width\s*=\s*"([\d.]+)"/.exec(svg)?.[1]);
  const heightAttr = Number(/height\s*=\s*"([\d.]+)"/.exec(svg)?.[1]);
  return {
    naturalWidth: Number.isFinite(widthAttr) && widthAttr > 0 ? widthAttr : 0,
    naturalHeight: Number.isFinite(heightAttr) && heightAttr > 0 ? heightAttr : 0,
  };
}

/**
 * Dark mode renders without in-diagram colour directives: mermaid turns
 * style/classDef/linkStyle colours into inline !important styles and
 * ID-scoped !important rules that no external stylesheet can beat, so the
 * fixed dark palette can only win if those directives never reach the
 * renderer. Light mode renders the source untouched. Copy and source view
 * always keep the original code.
 */
export function stripMermaidDiagramColors(code: string): string {
  return code
    .replace(/^\s*classDef\s+.+$/gim, '')
    .replace(/^\s*style\s+.+$/gim, '')
    .replace(/^\s*linkStyle\s+.+$/gim, '');
}

type MermaidRenderState = {
  status: 'loading' | 'ready' | 'error';
  svg: string | null;
  naturalWidth: number;
  naturalHeight: number;
  errorMessage: string | null;
};

const LOADING_STATE: MermaidRenderState = {
  status: 'loading',
  svg: null,
  naturalWidth: 0,
  naturalHeight: 0,
  errorMessage: null,
};

let mermaidRenderSeq = 0;

type MermaidModule = typeof import('mermaid');

let mermaidModulePromise: Promise<MermaidModule> | null = null;

/** One lazy load shared by every diagram, so concurrent fences await the same module. */
function loadMermaid(): Promise<MermaidModule> {
  mermaidModulePromise ??= import('mermaid');
  return mermaidModulePromise;
}

function useMermaidSvg({ code, darkTheme }: { code: string; darkTheme: boolean }): MermaidRenderState {
  const safeCode = useMemo(() => {
    const sanitized = sanitizeMermaidSource(code);
    return darkTheme ? stripMermaidDiagramColors(sanitized) : sanitized;
  }, [code, darkTheme]);
  const [state, setState] = useState<MermaidRenderState>(LOADING_STATE);

  useEffect(() => {
    let cancelled = false;
    setState(LOADING_STATE);
    // Fresh id for every render: mermaid keys internal state by this id and
    // removes any existing node with it, so reusing an id across theme or
    // source changes can yank the live diagram or return a stub.
    mermaidRenderSeq += 1;
    const renderId = `aui-mermaid-${mermaidRenderSeq}`;

    void (async () => {
      try {
        const { default: mermaid } = await loadMermaid();
        if (cancelled) return;
        mermaid.initialize(MERMAID_CONFIG);
        const result = await mermaid.render(renderId, safeCode);
        if (cancelled) return;
        const { naturalWidth, naturalHeight } = parseNaturalSize(result.svg);
        setState({ status: 'ready', svg: result.svg, naturalWidth, naturalHeight, errorMessage: null });
      } catch (error) {
        // A failed render can leave an orphan error graphic in the document.
        document.getElementById(renderId)?.remove();
        document.getElementById(`d${renderId}`)?.remove();
        if (cancelled) return;
        setState({
          status: 'error',
          svg: null,
          naturalWidth: 0,
          naturalHeight: 0,
          errorMessage: error instanceof Error ? error.message : 'Diagram could not be rendered.',
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [safeCode]);

  return state;
}

/**
 * The standalone download has no host stylesheet, so dark downloads embed the
 * palette as an SVG <style> built from the live theme tokens (single source:
 * the --color-* values on the theme root, never hex copies here).
 */
function buildDarkDownloadStyle({ root }: { root: HTMLElement }): string | null {
  const themeRoot = root.closest('.aui-theme-root');
  if (themeRoot == null) return null;
  const styles = getComputedStyle(themeRoot);
  const token = ({ name }: { name: string }): string => styles.getPropertyValue(name).trim();
  const fill = token({ name: '--color-gray-275' });
  const border = token({ name: '--color-gray-300' });
  const connector = token({ name: '--color-gray-400' });
  const text = token({ name: '--color-gray-1000' });
  if (fill === '' || border === '' || connector === '' || text === '') return null;
  return [
    `:is(.node, .basic, .note, .labelBox, .statediagram-state, .stateGroup, .classGroup) :is(rect, polygon, circle, ellipse, path), :is(rect.actor, rect.entityBox, .actor-man line, .actor-man circle), :is(.cluster rect, .cluster-rect, rect.cluster, .label-container rect), .edgeLabel rect { fill: ${fill} !important; stroke: ${border} !important; }`,
    `:is(.edgePath .path, .flowchart-link, .messageLine0, .messageLine1, .actor-line, .loopLine, .relation) { stroke: ${connector} !important; }`,
    `:is(.marker, .arrowheadPath, marker path) { fill: ${connector} !important; stroke: ${connector} !important; }`,
    `:is(text, tspan) { fill: ${text} !important; }`,
    `foreignObject :is(div, span, p) { color: ${text} !important; }`,
    `.edgeLabel foreignObject > div { background-color: ${fill} !important; }`,
  ].join('\n');
}

function downloadSvgFromRoot({
  root,
  filename,
  darkTheme,
}: {
  root: HTMLElement;
  filename: string;
  darkTheme?: boolean;
}): boolean {
  const svg = root.querySelector('svg');
  if (svg == null) return false;

  const clone = svg.cloneNode(true);
  if (!(clone instanceof SVGElement)) return false;
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  if (darkTheme === true) {
    const darkStyle = buildDarkDownloadStyle({ root });
    if (darkStyle != null) {
      const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
      styleEl.textContent = darkStyle;
      clone.insertBefore(styleEl, clone.firstChild);
    }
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

function MermaidZoomControls({
  scale,
  onZoomIn,
  onZoomOut,
  onFit,
  onReset,
}: {
  scale: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onReset: () => void;
}) {
  const percent = Math.round(scale * 100);
  return (
    <div
      className="aui-mermaid-zoom-controls absolute right-2 bottom-2 z-10 flex items-center gap-0.5 rounded-md border border-input-border bg-card-bg/95 p-0.5 shadow-sm"
      data-testid="aui-mermaid-zoom-controls"
    >
      <ToolbarButton label="Zoom out" disabled={scale <= MERMAID_ZOOM_MIN} onClick={onZoomOut}>
        <Icon name="zoom-out" size="0.875em" />
      </ToolbarButton>
      <button
        type="button"
        aria-label="Reset zoom to 100%"
        title="Reset zoom to 100%"
        onClick={onReset}
        className="h-7 min-w-12 rounded px-1 text-xs font-medium text-text-secondary tabular-nums hover:bg-secondary-bg"
        data-testid="aui-mermaid-zoom-percent"
      >
        {percent}%
      </button>
      <ToolbarButton label="Zoom in" disabled={scale >= MERMAID_ZOOM_MAX} onClick={onZoomIn}>
        <Icon name="zoom-in" size="0.875em" />
      </ToolbarButton>
      <ToolbarButton label="Fit to screen" onClick={onFit}>
        <Icon name="scan" size="0.875em" />
      </ToolbarButton>
      <ToolbarButton label="Reset zoom" onClick={onReset}>
        <Icon name="rotate-ccw" size="0.875em" />
      </ToolbarButton>
    </div>
  );
}

type DragState =
  | {
      mode: 'pan';
      pointerId: number;
      startX: number;
      startY: number;
      startTranslate: Translate;
    }
  | {
      mode: 'pinch';
      startDistance: number;
      startScale: number;
      startTranslate: Translate;
      center: { x: number; y: number };
      startCenter: { x: number; y: number };
    };

function MermaidViewport({
  svg,
  naturalWidth,
  naturalHeight,
  maximized,
  previewRef,
}: {
  svg: string;
  naturalWidth: number;
  naturalHeight: number;
  maximized: boolean;
  previewRef?: RefObject<HTMLDivElement | null>;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState<Translate>({ x: 0, y: 0 });
  const [manual, setManual] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [inlineHeightPx, setInlineHeightPx] = useState<number | null>(null);

  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const translateRef = useRef(translate);
  translateRef.current = translate;
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const dragRef = useRef<DragState | null>(null);

  const effectiveHeight = maximized ? viewportSize.height : (inlineHeightPx ?? 0);

  const applyView = useCallback(
    ({ nextScale, anchor }: { nextScale: number; anchor?: { x: number; y: number } }) => {
      const currentScale = scaleRef.current;
      const currentTranslate = translateRef.current;
      const clamped = clampMermaidManualScale({ nextScale, currentScale });
      const viewportWidth = viewportSize.width;
      const viewportHeight = effectiveHeight;
      let nextTranslate: Translate;
      if (anchor != null && currentScale > 0) {
        // Keep the diagram point under the cursor/pinch centre stationary.
        const contentX = (anchor.x - currentTranslate.x) / currentScale;
        const contentY = (anchor.y - currentTranslate.y) / currentScale;
        nextTranslate = { x: anchor.x - contentX * clamped, y: anchor.y - contentY * clamped };
      } else {
        nextTranslate = centeredTranslate({
          scale: clamped,
          naturalWidth,
          naturalHeight,
          viewportWidth,
          viewportHeight,
        });
      }
      nextTranslate = clampTranslate({
        ...nextTranslate,
        scale: clamped,
        naturalWidth,
        naturalHeight,
        viewportWidth,
        viewportHeight,
      });
      setScale(clamped);
      setTranslate(nextTranslate);
    },
    [effectiveHeight, naturalHeight, naturalWidth, viewportSize.width],
  );

  const fit = useCallback(() => {
    const fitScale = getMermaidFitScale({
      viewportWidth: viewportSize.width,
      viewportHeight: effectiveHeight,
      naturalWidth,
      naturalHeight,
    });
    setScale(fitScale);
    setTranslate(
      centeredTranslate({
        scale: fitScale,
        naturalWidth,
        naturalHeight,
        viewportWidth: viewportSize.width,
        viewportHeight: effectiveHeight,
      }),
    );
    // Fit is the automatic layout, so a later container resize may refit.
    setManual(false);
  }, [effectiveHeight, naturalHeight, naturalWidth, viewportSize.width]);

  const reset = useCallback(() => {
    setManual(true);
    setScale(1);
    setTranslate(
      centeredTranslate({
        scale: 1,
        naturalWidth,
        naturalHeight,
        viewportWidth: viewportSize.width,
        viewportHeight: effectiveHeight,
      }),
    );
  }, [effectiveHeight, naturalHeight, naturalWidth, viewportSize.width]);

  const zoomBy = useCallback(
    ({ factor }: { factor: number }) => {
      setManual(true);
      applyView({ nextScale: scaleRef.current * factor });
    },
    [applyView],
  );

  // Fresh diagram (or inline <-> maximized move, which remounts): start fitted.
  useEffect(() => {
    setManual(false);
    setInlineHeightPx(null);
    pointersRef.current.clear();
    dragRef.current = null;
  }, [svg, maximized]);

  // Measure the viewport; the inline height locks once, from the first width.
  useEffect(() => {
    const el = containerRef.current;
    if (el == null) return;
    const update = ({ width, height }: { width: number; height: number }) => {
      setViewportSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    update({ width: el.clientWidth, height: el.clientHeight });
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      const entry = entries[0];
      if (entry == null) return;
      update({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [maximized]);

  useEffect(() => {
    if (maximized || inlineHeightPx != null || viewportSize.width <= 0) return;
    setInlineHeightPx(getMermaidInlineHeightPx({ naturalWidth, naturalHeight, containerWidth: viewportSize.width }));
  }, [inlineHeightPx, maximized, naturalHeight, naturalWidth, viewportSize.width]);

  // Refit on resize only until the user takes over zoom/pan manually.
  useEffect(() => {
    if (manual || viewportSize.width <= 0 || effectiveHeight <= 0) return;
    const fitScale = getMermaidFitScale({
      viewportWidth: viewportSize.width,
      viewportHeight: effectiveHeight,
      naturalWidth,
      naturalHeight,
    });
    const centered = centeredTranslate({
      scale: fitScale,
      naturalWidth,
      naturalHeight,
      viewportWidth: viewportSize.width,
      viewportHeight: effectiveHeight,
    });
    if (Math.abs(scaleRef.current - fitScale) > 0.001) setScale(fitScale);
    if (Math.abs(translateRef.current.x - centered.x) > 0.5 || Math.abs(translateRef.current.y - centered.y) > 0.5) {
      setTranslate(centered);
    }
  }, [effectiveHeight, manual, naturalHeight, naturalWidth, viewportSize]);

  // Insert the rendered SVG once; zoom only transforms its wrapper, so the
  // SVG node (and its viewBox / aspect ratio) is never rewritten.
  useEffect(() => {
    const host = svgHostRef.current;
    if (host == null) return;
    host.innerHTML = svg;
    const svgEl = host.querySelector('svg');
    if (svgEl != null && naturalWidth > 0 && naturalHeight > 0) {
      svgEl.setAttribute('width', String(naturalWidth));
      svgEl.setAttribute('height', String(naturalHeight));
      svgEl.style.maxWidth = 'none';
      svgEl.style.display = 'block';
    }
  }, [svg, naturalWidth, naturalHeight]);

  // Plain wheel must keep scrolling the chat, so this native non-passive
  // listener only claims Ctrl/Cmd + wheel (which is also how trackpad pinch
  // is reported) and lets every other wheel event pass through untouched.
  useEffect(() => {
    const el = containerRef.current;
    if (el == null) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const anchor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      setManual(true);
      const factor = Math.exp(-event.deltaY * 0.002);
      // Reuse the anchor math with live refs, independent of render timing.
      const currentScale = scaleRef.current;
      const currentTranslate = translateRef.current;
      const clamped = clampMermaidManualScale({ nextScale: currentScale * factor, currentScale });
      const contentX = (anchor.x - currentTranslate.x) / currentScale;
      const contentY = (anchor.y - currentTranslate.y) / currentScale;
      setScale(clamped);
      setTranslate(
        clampTranslate({
          x: anchor.x - contentX * clamped,
          y: anchor.y - contentY * clamped,
          scale: clamped,
          naturalWidth,
          naturalHeight,
          viewportWidth: rect.width,
          viewportHeight: rect.height,
        }),
      );
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
    };
  }, [naturalHeight, naturalWidth]);

  const pointInViewport = ({ clientX, clientY }: { clientX: number; clientY: number }): { x: number; y: number } => {
    const rect = containerRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };

  const isPannable = scale * naturalWidth > viewportSize.width + 1 || scale * naturalHeight > effectiveHeight + 1;

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (naturalWidth <= 0) return;
    // Presses that start on the zoom controls or other controls are clicks,
    // not pan gestures — capturing their pointer would swallow the click.
    if (event.target instanceof Element && event.target.closest('button, a, input, select, textarea') != null) {
      return;
    }
    const point = pointInViewport({ clientX: event.clientX, clientY: event.clientY });
    pointersRef.current.set(event.pointerId, point);
    const isSecondPointer = pointersRef.current.size === 2;

    // Capture only when the gesture is ours (panning an oversized diagram or
    // pinching). A single finger on a diagram that fits must stay free to
    // scroll the thread, so it is tracked for a possible second finger but
    // never captured.
    const el = containerRef.current;
    if ((isPannable || isSecondPointer) && el != null && typeof el.setPointerCapture === 'function') {
      try {
        el.setPointerCapture(event.pointerId);
      } catch {
        // jsdom and some embeds lack capture; pointer tracking still works.
      }
    }

    if (isSecondPointer) {
      const points = [...pointersRef.current.values()];
      const first = points[0];
      const second = points[1];
      if (first == null || second == null) return;
      dragRef.current = {
        mode: 'pinch',
        startDistance: Math.hypot(second.x - first.x, second.y - first.y),
        startScale: scaleRef.current,
        startTranslate: translateRef.current,
        center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
        startCenter: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
      };
      setDragging(true);
      return;
    }

    if (!isPannable) return;
    dragRef.current = {
      mode: 'pan',
      pointerId: event.pointerId,
      startX: point.x,
      startY: point.y,
      startTranslate: translateRef.current,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    const point = pointInViewport({ clientX: event.clientX, clientY: event.clientY });
    pointersRef.current.set(event.pointerId, point);
    const drag = dragRef.current;
    if (drag == null) return;

    if (drag.mode === 'pinch' && pointersRef.current.size === 2) {
      const points = [...pointersRef.current.values()];
      const first = points[0];
      const second = points[1];
      if (first == null || second == null || drag.startDistance <= 0) return;
      const distance = Math.hypot(second.x - first.x, second.y - first.y);
      const center = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
      const nextScale = clampMermaidManualScale({
        nextScale: drag.startScale * (distance / drag.startDistance),
        currentScale: drag.startScale,
      });
      const contentX = (drag.startCenter.x - drag.startTranslate.x) / drag.startScale;
      const contentY = (drag.startCenter.y - drag.startTranslate.y) / drag.startScale;
      setManual(true);
      setScale(nextScale);
      setTranslate(
        clampTranslate({
          x: center.x - contentX * nextScale,
          y: center.y - contentY * nextScale,
          scale: nextScale,
          naturalWidth,
          naturalHeight,
          viewportWidth: viewportSize.width,
          viewportHeight: effectiveHeight,
        }),
      );
      return;
    }

    if (drag.mode === 'pan' && drag.pointerId === event.pointerId) {
      setManual(true);
      setTranslate(
        clampTranslate({
          x: drag.startTranslate.x + (point.x - drag.startX),
          y: drag.startTranslate.y + (point.y - drag.startY),
          scale: scaleRef.current,
          naturalWidth,
          naturalHeight,
          viewportWidth: viewportSize.width,
          viewportHeight: effectiveHeight,
        }),
      );
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size < 2 && dragRef.current?.mode === 'pinch') {
      dragRef.current = null;
    }
    if (dragRef.current?.mode === 'pan' && dragRef.current.pointerId === event.pointerId) {
      dragRef.current = null;
    }
    if (pointersRef.current.size === 0) setDragging(false);
  };

  return (
    <div
      ref={node => {
        containerRef.current = node;
        if (previewRef != null) previewRef.current = node;
      }}
      className={cn(
        'aui-mermaid-preview relative overflow-hidden',
        // touch-none only while panning is possible; otherwise a swipe that
        // starts on the diagram must scroll the thread (touch-pan-y), though
        // a two-finger pinch is still delivered to the pointer handlers.
        isPannable ? 'touch-none' : 'touch-pan-y',
        maximized ? 'min-h-0 flex-1' : 'w-full shrink-0',
        isPannable ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : undefined,
      )}
      style={maximized || inlineHeightPx == null ? undefined : { height: `${inlineHeightPx / PX_PER_REM}rem` }}
      data-testid="aui-mermaid-preview"
      data-scale={String(scale)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
    >
      <div
        className="aui-mermaid-transform absolute top-0 left-0"
        data-testid="aui-mermaid-transform"
        style={{
          // Translate is a measured pixel offset (like canvas coordinates);
          // the scale is uniform so the diagram is never stretched.
          width: naturalWidth > 0 ? `${naturalWidth / PX_PER_REM}rem` : undefined,
          height: naturalHeight > 0 ? `${naturalHeight / PX_PER_REM}rem` : undefined,
          transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`,
          transformOrigin: '0 0',
        }}
      >
        <div ref={svgHostRef} className="aui-mermaid-svg" data-testid="aui-mermaid-svg" />
      </div>
      <MermaidZoomControls
        scale={scale}
        onZoomIn={() => {
          zoomBy({ factor: MERMAID_ZOOM_STEP });
        }}
        onZoomOut={() => {
          zoomBy({ factor: 1 / MERMAID_ZOOM_STEP });
        }}
        onFit={fit}
        onReset={reset}
      />
    </div>
  );
}

function MermaidBody({
  code,
  darkTheme,
  view,
  maximized,
  previewRef,
}: {
  code: string;
  darkTheme: boolean;
  view: 'preview' | 'source';
  maximized: boolean;
  previewRef?: RefObject<HTMLDivElement | null>;
}) {
  const SyntaxHighlighter = useSlot('SyntaxHighlighter');
  const renderState = useMermaidSvg({ code, darkTheme });

  if (view === 'source') {
    return (
      <div className="aui-mermaid-source" data-testid="aui-mermaid-source">
        <SyntaxHighlighter code={code} language="mermaid" darkTheme={darkTheme} className="my-0 rounded-none" />
      </div>
    );
  }

  if (renderState.status === 'loading') {
    return (
      <div
        className="aui-mermaid-preview flex items-center justify-center p-4 text-sm text-text-secondary"
        data-testid="aui-mermaid-preview"
      >
        <span data-testid="aui-mermaid-loading">Rendering diagram…</span>
      </div>
    );
  }

  if (renderState.status === 'error' || renderState.svg == null) {
    return (
      <div className="aui-mermaid-preview p-4" data-testid="aui-mermaid-preview">
        <div data-testid="aui-mermaid-error" role="alert" className="text-sm text-text-secondary">
          <p className="font-medium text-text-primary">Diagram could not be rendered</p>
          {renderState.errorMessage != null ? (
            <p className="mt-1 font-mono text-xs break-words">{renderState.errorMessage}</p>
          ) : null}
          <p className="mt-1">Switch to source view to inspect the diagram code.</p>
        </div>
      </div>
    );
  }

  return (
    <MermaidViewport
      svg={renderState.svg}
      naturalWidth={renderState.naturalWidth}
      naturalHeight={renderState.naturalHeight}
      maximized={maximized}
      previewRef={previewRef}
    />
  );
}

function MermaidToolbar({
  view,
  copied,
  maximized,
  onToggleView,
  onCopy,
  onDownload,
  onToggleMaximized,
}: {
  view: 'preview' | 'source';
  copied: boolean;
  maximized: boolean;
  onToggleView: () => void;
  onCopy: () => void;
  onDownload: () => void;
  onToggleMaximized: () => void;
}) {
  const isPreview = view === 'preview';
  return (
    <div
      className="aui-mermaid-toolbar flex flex-wrap items-center justify-between gap-1 border-b border-input-border px-1.5 py-1"
      data-testid={maximized ? 'aui-mermaid-toolbar-maximized' : 'aui-mermaid-toolbar'}
    >
      <span className="px-1.5 text-xs font-medium text-text-secondary">Mermaid</span>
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
        <ToolbarButton label={maximized ? 'Minimize' : 'Maximize'} onClick={onToggleMaximized}>
          <Icon name={maximized ? 'compress' : 'expand'} size="0.875em" />
        </ToolbarButton>
      </div>
    </div>
  );
}

function MermaidDiagramImpl({ code, darkTheme = false, className }: MermaidDiagramProps) {
  const [view, setView] = useState<'preview' | 'source'>('preview');
  const [copied, setCopied] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const previewRootRef = useRef<HTMLDivElement>(null);

  // Same clipboard pattern as SyntaxHighlighter's copy control.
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
    downloadSvgFromRoot({ root, filename: 'mermaid-diagram.svg', darkTheme });
  };

  const toggleView = () => {
    setView(current => (current === 'preview' ? 'source' : 'preview'));
  };

  const body = (
    <MermaidBody code={code} darkTheme={darkTheme} view={view} maximized={maximized} previewRef={previewRootRef} />
  );

  return (
    <div
      className={cn(
        'aui-mermaid-diagram my-2 flex max-w-full min-w-0 flex-col overflow-hidden rounded-md border border-input-border bg-secondary-bg/40',
        className,
      )}
      data-testid="aui-mermaid-diagram"
      data-view={view}
      data-maximized={maximized ? 'true' : 'false'}
    >
      <MermaidToolbar
        view={view}
        copied={copied}
        maximized={false}
        onToggleView={toggleView}
        onCopy={handleCopy}
        onDownload={handleDownload}
        onToggleMaximized={() => {
          setMaximized(true);
        }}
      />

      {/* One rendered SVG only — it moves into the dialog when maximized, and
          the viewport remounts there, so zoom/pan resets to fit on toggle. */}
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
            <MermaidToolbar
              view={view}
              copied={copied}
              maximized
              onToggleView={toggleView}
              onCopy={handleCopy}
              onDownload={handleDownload}
              onToggleMaximized={() => {
                setMaximized(false);
              }}
            />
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
