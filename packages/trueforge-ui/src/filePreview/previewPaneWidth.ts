/** CSS pixels. Drag math uses the row's measured width. */
const MIN_PREVIEW_PX = 18 * 16;
const MAX_PREVIEW_RATIO = 0.75;
const DEFAULT_PREVIEW_RATIO = 0.5;
const MIN_CHAT_PX = 28 * 16;
const MIN_CHAT_WITH_LIST_PX = 24 * 16;

/** Width of the session-artifacts sibling in the preview row (0 when absent, closed, or below `lg`). */
export function sessionArtifactsReservedPx(row: Element | null | undefined): number {
  const col = row?.querySelector('[data-slot="aui_session-artifacts"]');
  return col?.getBoundingClientRect().width ?? 0;
}

export function clampPreviewWidth({
  requested,
  rowWidth,
  reservedPx = 0,
}: {
  requested: number;
  rowWidth: number;
  reservedPx?: number;
}): number {
  if (rowWidth <= 0) return requested;
  const min = Math.min(MIN_PREVIEW_PX, rowWidth * 0.3);
  const leftFloor = reservedPx > 0 ? MIN_CHAT_WITH_LIST_PX + reservedPx : MIN_CHAT_PX;
  const max = Math.max(min, Math.min(rowWidth * MAX_PREVIEW_RATIO, rowWidth - leftFloor));
  return Math.min(max, Math.max(min, requested));
}

export function defaultPreviewWidth({ rowWidth, reservedPx = 0 }: { rowWidth: number; reservedPx?: number }): number {
  return clampPreviewWidth({ requested: rowWidth * DEFAULT_PREVIEW_RATIO, rowWidth, reservedPx });
}
