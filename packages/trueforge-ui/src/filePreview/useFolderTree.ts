'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { useServerQueryClient } from '../server/queryClient.js';
import { queryKeys } from '../server/queryKeys.js';
import type { ArtifactFile } from '../server/types.js';
import { artifactErrorMessage } from '../utils/artifactErrorMessage.js';

const LEVEL_ERROR_MESSAGE = "Couldn't load these files.";

export type FolderLevel =
  { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; entries: ArtifactFile[] };

export type FolderTree = {
  /** Loaded state per folder path; `''` is the top level. A folder missing here has not been opened yet. */
  levels: Readonly<Record<string, FolderLevel>>;
  expanded: ReadonlySet<string>;
  toggle: (path: string) => void;
};

/** Folders above a file, outermost first, each with its trailing slash: `a/b/c.txt` gives `a/`, `a/b/`. */
function ancestorFolders(filePath: string): string[] {
  const segments = filePath.split('/').slice(0, -1);
  return segments.map((_, index) => `${segments.slice(0, index + 1).join('/')}/`);
}

/**
 * Lists a folder one level at a time. The top level loads on mount and each subfolder on its first expand,
 * because the API has no recursive listing. A level that failed is retried the next time it is expanded.
 * Listings are cached per folder version, so reopening a folder shows its files at once and revalidates when stale.
 * `revealPath` opens the folders above a file from the start, so a file selected before the tree mounts is visible.
 * State belongs to one folder, so the caller remounts it (by `key`) when a different folder opens.
 */
export function useFolderTree({
  cacheKey,
  list,
  revealPath,
}: {
  cacheKey: string;
  list: (path: string) => Promise<ArtifactFile[]>;
  revealPath?: string | undefined;
}): FolderTree {
  const queryClient = useServerQueryClient();
  const [levels, setLevels] = useState<Readonly<Record<string, FolderLevel>>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(revealPath === undefined ? [] : ancestorFolders(revealPath)),
  );
  const listRef = useRef(list);
  listRef.current = list;
  const revealRef = useRef(revealPath);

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
        .catch((error: unknown) => {
          // A failed revalidation keeps the files already on screen.
          setLevels(current =>
            current[path]?.status === 'ready'
              ? current
              : {
                  ...current,
                  [path]: { status: 'error', message: artifactErrorMessage({ error, fallback: LEVEL_ERROR_MESSAGE }) },
                },
          );
        });
    },
    [cacheKey, queryClient],
  );

  useEffect(() => {
    load('');
    const reveal = revealRef.current;
    if (reveal !== undefined) ancestorFolders(reveal).forEach(load);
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
