'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { Icon } from '../../icons/Icon.js';
import { cn } from '../lib/cn.js';
import { Button } from './Button.js';
import { IconButton } from './IconButton.js';

export type ZoomPanViewportProps = {
  /** Natural size of `children` in CSS pixels; 100% zoom fits this inside the viewport. */
  contentSize: { width: number; height: number };
  children: ReactNode;
  className?: string;
  minZoom?: number;
  maxZoom?: number;
};

type ViewState = { zoom: number; x: number; y: number };

const INITIAL_VIEW: ViewState = { zoom: 1, x: 0, y: 0 };
const BUTTON_STEP = 1.25;
const WHEEL_SENSITIVITY = 0.002;

const WHEEL_LINE_PIXELS = 16;

// Firefox mouse wheels report lines or pages, which would barely zoom or jump if read as pixels.
function wheelDeltaPixels(event: WheelEvent, pageHeight: number) {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * WHEEL_LINE_PIXELS;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * pageHeight;
  return event.deltaY;
}

function clamp({ value, min, max }: { value: number; min: number; max: number }) {
  return Math.min(max, Math.max(min, value));
}

export function ZoomPanViewport({
  contentSize,
  children,
  className,
  minZoom = 0.25,
  maxZoom = 16,
}: ZoomPanViewportProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; lastX: number; lastY: number } | null>(null);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number } | null>(null);
  const [view, setView] = useState<ViewState>(INITIAL_VIEW);
  const [dragging, setDragging] = useState(false);

  // Measured before paint so a large image never flashes at natural size before it is fitted.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const measure = () => setFrameSize({ width: frame.clientWidth, height: frame.clientHeight });
    measure();
    // Side panes resize while a preview is open, so the fit scale has to follow the frame.
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  // A frame inside a not-yet-opened dialog measures 0x0, so content stays hidden until a real size arrives.
  const measured = frameSize !== null && frameSize.width > 0 && frameSize.height > 0;
  const fitScale = measured
    ? Math.min(1, frameSize.width / contentSize.width, frameSize.height / contentSize.height)
    : 1;

  // Zooming keeps the point under `anchor` (relative to the frame center) fixed on screen.
  const zoomBy = useCallback(
    (factor: number, anchor: { x: number; y: number }) => {
      setView(prev => {
        const zoom = clamp({ value: prev.zoom * factor, min: minZoom, max: maxZoom });
        const ratio = zoom / prev.zoom;
        return { zoom, x: anchor.x - (anchor.x - prev.x) * ratio, y: anchor.y - (anchor.y - prev.y) * ratio };
      });
    },
    [minZoom, maxZoom],
  );

  // React registers wheel listeners as passive, so preventing page scroll needs a native one.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return undefined;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = frame.getBoundingClientRect();
      zoomBy(Math.exp(-wheelDeltaPixels(event, rect.height) * WHEEL_SENSITIVITY), {
        x: event.clientX - rect.left - rect.width / 2,
        y: event.clientY - rect.top - rect.height / 2,
      });
    };
    frame.addEventListener('wheel', handleWheel, { passive: false });
    return () => frame.removeEventListener('wheel', handleWheel);
  }, [zoomBy]);

  const handleReset = useCallback(() => setView(INITIAL_VIEW), []);
  const handleZoomIn = useCallback(() => zoomBy(BUTTON_STEP, { x: 0, y: 0 }), [zoomBy]);
  const handleZoomOut = useCallback(() => zoomBy(1 / BUTTON_STEP, { x: 0, y: 0 }), [zoomBy]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY };
    setDragging(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.lastX;
    const dy = event.clientY - drag.lastY;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    setView(prev => ({ ...prev, x: prev.x + dx, y: prev.y + dy }));
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === '+' || event.key === '=') handleZoomIn();
    else if (event.key === '-') handleZoomOut();
    else if (event.key === '0') handleReset();
  };

  const scale = fitScale * view.zoom;

  return (
    <div
      ref={frameRef}
      role="group"
      aria-label="Zoomable preview"
      tabIndex={0}
      className={cn(
        'relative h-full w-full touch-none select-none overflow-hidden outline-none',
        dragging ? 'cursor-grabbing' : 'cursor-grab',
        className,
      )}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onDoubleClick={handleReset}
      onKeyDown={handleKeyDown}
    >
      <div
        className="absolute left-1/2 top-1/2"
        style={{
          width: contentSize.width,
          height: contentSize.height,
          marginLeft: -contentSize.width / 2,
          marginTop: -contentSize.height / 2,
          visibility: measured ? 'visible' : 'hidden',
          transform: `translate(${view.x}px, ${view.y}px) scale(${scale})`,
        }}
      >
        {children}
      </div>
      <div
        className="absolute bottom-3 right-3 flex items-center gap-1 rounded-lg border border-border bg-primary-bg p-1 shadow-sm"
        onPointerDown={stopPropagation}
        onDoubleClick={stopPropagation}
      >
        <IconButton variant="ghost" type="button" aria-label="Zoom out" onClick={handleZoomOut}>
          <Icon name="zoom-out" />
        </IconButton>
        <Button.Ghost type="button" size="small" aria-label="Reset zoom" onClick={handleReset}>
          {Math.round(view.zoom * 100)}%
        </Button.Ghost>
        <IconButton variant="ghost" type="button" aria-label="Zoom in" onClick={handleZoomIn}>
          <Icon name="zoom-in" />
        </IconButton>
      </div>
    </div>
  );
}

// Toolbar clicks must not start a pan or trigger the double-click reset on the frame.
function stopPropagation(event: { stopPropagation: () => void }) {
  event.stopPropagation();
}
