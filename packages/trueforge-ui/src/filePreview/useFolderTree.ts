'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import type { ArtifactFile } from '../server/types.js';

export type FolderLevel = { status: 'loading' } | { status: 'error' } | { status: 'ready'; entries: ArtifactFile[] };

export type FolderTree = {
  /** Loaded state per folder path; `''` is the top level. A folder missing here has not been opened yet. */
  levels: Readonly<Record<string, FolderLevel>>;
  expanded: ReadonlySet<string>;
  toggle: (path: string) => void;
};

/**
 * Lists a folder one level at a time. The top level loads on mount and each subfolder on its first expand,
 * because the API has no recursive listing. A level that failed is retried the next time it is expanded.
 * Listings are cached per folder version, so reopening a folder shows its files at once and revalidates when stale.
 * State belongs to one folder, so the caller remounts it (by `key`) when a different folder opens.
 */
export function useFolderTree({
  cacheKey,
  list,
}: {
  cacheKey: string;
  list: (path: string) => Promise<ArtifactFile[]>;
}): FolderTree {
  const queryClient = useServerQueryClient();
  const [levels, setLevels] = useState<Readonly<Record<string, FolderLevel>>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const listRef = useRef(list);
  listRef.current = list;

  const load = useCallback(
    (path: string) => {
      const queryKey = queryKeys.artifacts.files({ artifactKey: cacheKey, path });
      const cached = queryClient.getQueryData<ArtifactFile[]>(queryKey);
      setLevels(current => ({
        ...current,
        [path]: cached === undefined ? { status: 'loading' } : { status: 'ready', entries: cached },
      }));
      queryClient
        .fetchQuery({ queryKey, queryFn: () => listRef.current(path) })
        .then(entries => {
          setLevels(current => ({ ...current, [path]: { status: 'ready', entries } }));
        })
        .catch(() => {
          // A failed revalidation keeps the files already on screen.
          setLevels(current =>
            current[path]?.status === 'ready' ? current : { ...current, [path]: { status: 'error' } },
          );
        });
    },
    [cacheKey, queryClient],
  );

  useEffect(() => {
    load('');
  }, [load]);

  const toggle = useCallback(
    (path: string) => {
      const opening = !expanded.has(path);
      setExpanded(current => {
        const next = new Set(current);
        if (opening) next.add(path);
        else next.delete(path);
        return next;
      });
      const level = levels[path];
      if (opening && (level === undefined || level.status === 'error')) load(path);
    },
    [expanded, levels, load],
  );

  return { levels, expanded, toggle };
}
