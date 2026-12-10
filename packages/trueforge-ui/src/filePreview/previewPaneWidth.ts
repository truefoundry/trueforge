/** CSS pixels. Drag math uses the row's measured width. */
const MIN_PREVIEW_PX = 18 * 16;
const MAX_PREVIEW_RATIO = 0.75;
const DEFAULT_PREVIEW_RATIO = 0.5;
const MIN_CHAT_PX = 28 * 16;
const MIN_CHAT_WITH_LIST_PX = 24 * 16;
const ARTIFACTS_LIST_PX = 20 * 16;

export function clampPreviewWidth({
  requested,
  rowWidth,
  artifactsListOpen = false,
}: {
  requested: number;
  rowWidth: number;
  artifactsListOpen?: boolean;
}): number {
  if (rowWidth <= 0) return requested;
  const min = Math.min(MIN_PREVIEW_PX, rowWidth * 0.3);
  const leftFloor = artifactsListOpen ? MIN_CHAT_WITH_LIST_PX + ARTIFACTS_LIST_PX : MIN_CHAT_PX;
  const max = Math.max(min, Math.min(rowWidth * MAX_PREVIEW_RATIO, rowWidth - leftFloor));
  return Math.min(max, Math.max(min, requested));
}

export function defaultPreviewWidth(rowWidth: number, artifactsListOpen = false): number {
  return clampPreviewWidth({ requested: rowWidth * DEFAULT_PREVIEW_RATIO, rowWidth, artifactsListOpen });
}
