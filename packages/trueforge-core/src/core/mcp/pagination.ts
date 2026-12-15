import type { Logger } from 'winston';
import { McpListLimitExceededError } from '../errors';

/** Aggregate caps for one full listing: per-response limits do not stop a server that keeps returning new cursors. */
export const MCP_LIST_MAX_PAGES = 200;
export const MCP_LIST_MAX_ITEMS = 10_000;
export const MCP_LIST_MAX_BYTES = 50 * 1024 * 1024;

/**
 * Walk an MCP cursor-paginated list to completion, guarding against servers that return a
 * previously seen cursor (which would otherwise loop forever). If a repeated cursor is seen the
 * loop stops and (when a logger is supplied) a warning is emitted naming the server.
 * Throws when the listing exceeds the aggregate page, item, or byte caps, so no partial result is returned.
 */
export async function paginateWithCursorGuard<T>(
  fetchNext: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor?: string | undefined }>,
  serverIdentifier: string | undefined,
  logger?: Logger,
): Promise<T[]> {
  const allItems: T[] = [];
  const seenCursors = new Set<string>();
  const serverName = serverIdentifier ?? 'unknown';
  const encoder = new TextEncoder();
  let pageCount = 0;
  let totalBytes = 0;

  const fetchPage = async (cursor: string | undefined) => {
    const result = await fetchNext(cursor);
    pageCount += 1;
    totalBytes += encoder.encode(JSON.stringify(result)).byteLength;
    if (
      pageCount > MCP_LIST_MAX_PAGES ||
      allItems.length + result.items.length > MCP_LIST_MAX_ITEMS ||
      totalBytes > MCP_LIST_MAX_BYTES
    ) {
      throw new McpListLimitExceededError(`MCP tools/list from server ${serverName} exceeded aggregate limits`);
    }
    allItems.push(...result.items);
    return result;
  };

  const firstResult = await fetchPage(undefined);
  let cursor = firstResult.nextCursor;

  while (cursor) {
    if (seenCursors.has(cursor)) {
      logger?.warn(`Detected repeated cursor "${cursor}" from server ${serverName}. Breaking pagination loop.`);
      break;
    }
    seenCursors.add(cursor);

    const result = await fetchPage(cursor);
    cursor = result.nextCursor;
  }

  return allItems;
}
