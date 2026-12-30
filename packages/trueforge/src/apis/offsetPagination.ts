import { InvalidPageTokenError, type TokenPagination } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeOffsetPageToken,
  encodeOffsetPageToken,
} from '@truefoundry/trueforge-core/agent-session/store/OffsetPageToken';
import { HTTPException } from 'hono/http-exception';

/** 400 on a token this API did not issue. */
export function decodeOffset(pageToken: string | undefined): number {
  try {
    return decodeOffsetPageToken(pageToken);
  } catch (error) {
    if (error instanceof InvalidPageTokenError) {
      throw new HTTPException(400, { message: error.message, cause: error });
    }
    throw error;
  }
}

export function offsetPagination({
  limit,
  offset,
  count,
  total,
}: {
  limit: number;
  offset: number;
  /** Rows on this page. */
  count: number;
  total: number;
}): TokenPagination {
  const nextOffset = offset + count;
  return {
    limit,
    ...(count > 0 && nextOffset < total ? { next_page_token: encodeOffsetPageToken(nextOffset) } : {}),
    ...(offset > 0 ? { previous_page_token: encodeOffsetPageToken(Math.max(0, offset - limit)) } : {}),
  };
}
