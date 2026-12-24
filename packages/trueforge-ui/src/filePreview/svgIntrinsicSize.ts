export type SvgIntrinsicSize = { width: number; height: number };

const FALLBACK_SIZE: SvgIntrinsicSize = { width: 800, height: 600 };
const ROOT_TAG = /<svg\b[^>]*>/i;

function readAttr({ tag, name }: { tag: string; name: string }): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match?.[1] ?? match?.[2];
}

// Percent and other relative units have no intrinsic size, so only px/unitless values count.
function readPixels(value: string | undefined): number | undefined {
  const match = value ? /^\s*([0-9]*\.?[0-9]+)\s*(px)?\s*$/i.exec(value) : null;
  const parsed = match?.[1] ? Number(match[1]) : NaN;
  return parsed > 0 ? parsed : undefined;
}

function readViewBox(value: string | undefined): SvgIntrinsicSize | undefined {
  const parts = value
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  const [, , width, height] = parts ?? [];
  return parts?.length === 4 && width !== undefined && height !== undefined && width > 0 && height > 0
    ? { width, height }
    : undefined;
}

/** Sizes the sandboxed SVG frame, since a script-free iframe cannot report its content size back. */
export function svgIntrinsicSize(svgText: string): SvgIntrinsicSize {
  const tag = ROOT_TAG.exec(svgText)?.[0];
  if (!tag) return FALLBACK_SIZE;
  const viewBox = readViewBox(readAttr({ tag, name: 'viewBox' }));
  const width = readPixels(readAttr({ tag, name: 'width' }));
  const height = readPixels(readAttr({ tag, name: 'height' }));
  if (width && height) return { width, height };
  if (viewBox) {
    // When only one side is given, the viewBox aspect ratio fills in the other.
    if (width) return { width, height: (width * viewBox.height) / viewBox.width };
    if (height) return { width: (height * viewBox.width) / viewBox.height, height };
    return viewBox;
  }
  return FALLBACK_SIZE;
}
