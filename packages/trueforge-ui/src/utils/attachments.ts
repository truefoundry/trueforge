import { PASTED_TEXT_FILENAME_PREFIX } from '@/constants/attachments.js';

export function isPastedTextAttachmentName(name: string): boolean {
  return name.startsWith(PASTED_TEXT_FILENAME_PREFIX);
}
