import { PASTED_TEXT_FILENAME_PREFIX } from '@/constants/attachments.js';

export function isPastedTextAttachmentName(name: string): boolean {
  return name.startsWith(PASTED_TEXT_FILENAME_PREFIX);
}

/** A sent attachment only keeps its base64 data URI, so the preview rebuilds the bytes from it without a network fetch. */
export function dataUriToBlob(data: string): Blob | undefined {
  try {
    const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), char => char.charCodeAt(0));
    return new Blob([bytes]);
  } catch {
    return undefined;
  }
}
