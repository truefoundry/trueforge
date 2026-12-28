import { z } from '@hono/zod-openapi';

/** A single object-key segment: it cannot add or climb out of a key level. */
export function isSafeObjectKeySegment(value: string): boolean {
  return value !== '' && value !== '.' && value !== '..' && !value.includes('/') && !value.includes('\\');
}

export const ObjectKeySegmentSchema = z.string().min(1).refine(isSafeObjectKeySegment, 'Invalid identifier.');
