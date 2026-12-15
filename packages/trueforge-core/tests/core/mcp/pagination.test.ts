import { McpListLimitExceededError } from '../../../src/core/errors';
import {
  MCP_LIST_MAX_BYTES,
  MCP_LIST_MAX_ITEMS,
  MCP_LIST_MAX_PAGES,
  paginateWithCursorGuard,
} from '../../../src/core/mcp/pagination';

type Page = { items: number[]; nextCursor?: string | undefined; byteLength?: number | undefined };

function fetchSequence(pages: Page[]): () => Promise<Page> {
  let index = 0;
  return async () => {
    const page = pages[index];
    index += 1;
    if (page === undefined) {
      throw new Error('unexpected fetch');
    }
    return page;
  };
}

describe('paginateWithCursorGuard', () => {
  it('collects items across pages until a page has no cursor', async () => {
    const fetch = fetchSequence([{ items: [1, 2], nextCursor: 'a' }, { items: [3] }]);

    await expect(paginateWithCursorGuard(async () => fetch(), 'srv')).resolves.toEqual([1, 2, 3]);
  });

  it('stops when the server repeats a cursor', async () => {
    const fetch = fetchSequence([
      { items: [1], nextCursor: 'a' },
      { items: [2], nextCursor: 'a' },
    ]);

    await expect(paginateWithCursorGuard(async () => fetch(), 'srv')).resolves.toEqual([1, 2]);
  });

  it('fails instead of returning a partial list when the server keeps issuing fresh cursors', async () => {
    let calls = 0;
    const fetchForever = async (): Promise<Page> => {
      calls += 1;
      return { items: [], nextCursor: `cursor-${calls}` };
    };

    await expect(paginateWithCursorGuard(fetchForever, 'srv')).rejects.toThrow('exceeded aggregate limits');
    expect(calls).toBe(MCP_LIST_MAX_PAGES + 1);
  });

  it('fails when the aggregate item count exceeds the cap', async () => {
    const fetch = fetchSequence([{ items: Array.from({ length: MCP_LIST_MAX_ITEMS + 1 }, (_, i) => i) }]);

    await expect(paginateWithCursorGuard(async () => fetch(), 'srv')).rejects.toThrow('exceeded aggregate limits');
  });

  it('throws a typed McpListLimitExceededError so classifiers need not match message text', async () => {
    const fetch = fetchSequence([{ items: Array.from({ length: MCP_LIST_MAX_ITEMS + 1 }, (_, i) => i) }]);

    const error = await paginateWithCursorGuard(async () => fetch(), 'srv').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(McpListLimitExceededError);
    expect(error).toMatchObject({ statusCode: 502 });
  });

  it('counts the reported response size, including fields the caller drops, toward the byte cap', async () => {
    const pageBytes = Math.floor(MCP_LIST_MAX_BYTES / 2) + 1;
    const fetch = fetchSequence([
      { items: [1], nextCursor: 'a', byteLength: pageBytes },
      { items: [2], nextCursor: 'b', byteLength: pageBytes },
      { items: [3] },
    ]);

    await expect(paginateWithCursorGuard(async () => fetch(), 'srv')).rejects.toBeInstanceOf(McpListLimitExceededError);
  });

  it('falls back to measuring the kept page when no response size is reported', async () => {
    const fetch = fetchSequence([{ items: [1, 2], nextCursor: 'a' }, { items: [3] }]);

    await expect(paginateWithCursorGuard(async () => fetch(), 'srv')).resolves.toEqual([1, 2, 3]);
  });
});
