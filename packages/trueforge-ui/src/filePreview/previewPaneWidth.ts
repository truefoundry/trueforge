/** CSS pixels. Drag math uses the row's measured width. */
const MIN_PREVIEW_PX = 18 * 16;
const MAX_PREVIEW_RATIO = 0.75;
const DEFAULT_PREVIEW_RATIO = 0.5;
const MIN_CHAT_PX = 28 * 16;
const MIN_CHAT_WITH_LIST_PX = 24 * 16;
/** Matches `w-[20rem]` on the open session-artifacts column. */
const ARTIFACTS_LIST_PX = 20 * 16;

/**
 * End-state width for the session-artifacts sibling (not the mid-transition box).
 * Absent column, closed `data-state`, or `hidden` below lg → 0.
 */
export function sessionArtifactsReservedPx(row: Element | null | undefined): number {
  const col = row?.querySelector('[data-slot="aui_session-artifacts"]');
  if (col == null || col.getAttribute('data-state') !== 'open') return 0;
  if (typeof getComputedStyle === 'function' && getComputedStyle(col).display === 'none') return 0;
  return ARTIFACTS_LIST_PX;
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

export function defaultPreviewWidth(rowWidth: number): number {
  return clampPreviewWidth({ requested: rowWidth * DEFAULT_PREVIEW_RATIO, rowWidth });
}
