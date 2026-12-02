'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';

import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import { useArtifactServer } from '../server/ServerContext.js';
import type { Artifact } from '../server/types.js';
import { getErrorMessage } from '../utils/getErrorMessage.js';

const PAGE_SIZE = 25;
// Loads the next page before the user reaches the bottom of the scroll box.
const LOAD_MORE_ROOT_MARGIN = '25%';
const EMPTY_ARTIFACTS: Artifact[] = [];

export type UseArtifactsInfiniteListResult = {
  artifacts: Artifact[];
  isInitialLoading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  listRef: (node: HTMLElement | null) => void;
  sentinelRef: (node: HTMLElement | null) => void;
};

/** Caller's artifacts, token-paginated. Attach `listRef` to the scroll box and `sentinelRef` after the last row. */
export function useArtifactsInfiniteList(): UseArtifactsInfiniteListResult {
  const artifactServer = useArtifactServer();
  const queryClient = useServerQueryClient();
  const [listEl, setListEl] = useState<HTMLElement | null>(null);
  const [sentinelEl, setSentinelEl] = useState<HTMLElement | null>(null);

  const query = useInfiniteQuery(
    {
      queryKey: queryKeys.artifacts.pages({ limit: PAGE_SIZE }),
      queryFn: ({ pageParam }) =>
        artifactServer.listArtifacts({ limit: PAGE_SIZE, ...(pageParam === '' ? {} : { pageToken: pageParam }) }),
      // An empty token means the first page.
      initialPageParam: '',
      getNextPageParam: lastPage => (lastPage.nextPageToken === '' ? undefined : lastPage.nextPageToken),
      // The submenu mounts on each open, so an artifact published mid-chat appears on the next open.
      staleTime: 0,
    },
    queryClient,
  );

  const { fetchNextPage, hasNextPage, isFetchNextPageError, isFetchingNextPage, isPending } = query;
  const artifacts = query.data?.pages.flatMap(page => page.data) ?? EMPTY_ARTIFACTS;
  // A failed load-more stops paging but keeps the rows already shown.
  const hasMore = hasNextPage && !isFetchNextPageError;

  const loadMore = useCallback(() => {
    if (!hasMore || isFetchingNextPage || isPending) return;
    void fetchNextPage();
  }, [fetchNextPage, hasMore, isFetchingNextPage, isPending]);

  useEffect(() => {
    if (!hasMore || listEl == null || sentinelEl == null) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) loadMore();
      },
      { root: listEl, rootMargin: LOAD_MORE_ROOT_MARGIN },
    );
    observer.observe(sentinelEl);
    return () => observer.disconnect();
    // `artifacts.length` re-arms the observer: a sentinel still visible after a page lands must fire again.
  }, [hasMore, listEl, sentinelEl, loadMore, artifacts.length]);

  return {
    artifacts,
    isInitialLoading: isPending,
    loadingMore: isFetchingNextPage,
    error:
      query.error != null && artifacts.length === 0
        ? getErrorMessage(query.error, 'Check your connection and try again.')
        : null,
    hasMore,
    listRef: setListEl,
    sentinelRef: setSentinelEl,
  };
}
