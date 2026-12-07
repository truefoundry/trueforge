import type { QueryClient } from '@tanstack/react-query';

import { queryKeys } from '../../server/queryKeys.js';
import type { ArtifactFile } from '../../server/types.js';

/** Copies cached folder listings from one artifact version key to another, as when only the name changed. */
export function carryFileListings({ queryClient, from, to }: { queryClient: QueryClient; from: string; to: string }) {
  if (from === to) return;
  const prefixLength = queryKeys.artifacts.filesOf(from).length;
  for (const [queryKey, listing] of queryClient.getQueriesData<ArtifactFile[]>({
    queryKey: queryKeys.artifacts.filesOf(from),
  })) {
    if (listing === undefined) continue;
    queryClient.setQueryData([...queryKey.slice(0, prefixLength - 1), to, ...queryKey.slice(prefixLength)], listing);
  }
}
