'use client';

import { useQuery, type QueryClient } from '@tanstack/react-query';
import { parseArtifactAttachment } from '@truefoundry/trueforge-assistant-ui-runtime';

import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useOptionalArtifactServer } from '../../server/ServerContext.js';
import type { Artifact } from '../../server/types.js';
import { artifactAttachmentIconName } from './artifactDisplay.js';

type ListPage = { data: Artifact[] };
type InfiniteList = { pages: ListPage[] };

function isArtifactList(value: unknown): value is Artifact[] {
  return Array.isArray(value);
}

function isListPage(value: unknown): value is ListPage {
  return value != null && typeof value === 'object' && 'data' in value && Array.isArray(value.data);
}

function isInfiniteList(value: unknown): value is InfiniteList {
  return value != null && typeof value === 'object' && 'pages' in value && Array.isArray(value.pages);
}

/** Prefer already-fetched list/session caches so chips do not refetch on every message. */
function findCachedArtifact(queryClient: QueryClient, artifactId: string): Artifact | undefined {
  for (const [, data] of queryClient.getQueriesData({ queryKey: queryKeys.artifacts.sessions() })) {
    if (!isArtifactList(data)) continue;
    const match = data.find(artifact => artifact.id === artifactId);
    if (match != null) return match;
  }
  for (const [, data] of queryClient.getQueriesData({ queryKey: queryKeys.artifacts.lists() })) {
    if (isInfiniteList(data)) {
      for (const page of data.pages) {
        const match = page.data.find(artifact => artifact.id === artifactId);
        if (match != null) return match;
      }
      continue;
    }
    if (isListPage(data)) {
      const match = data.data.find(artifact => artifact.id === artifactId);
      if (match != null) return match;
    }
  }
  const detail = queryClient.getQueryData<Artifact>(queryKeys.artifacts.detail(artifactId));
  return detail;
}

/**
 * Resolves a folder/file icon for an artifact attachment chip.
 * Uses encoded composer metadata when present; otherwise list caches or a detail fetch.
 */
export function useArtifactAttachmentIcon(attachment: Parameters<typeof parseArtifactAttachment>[0]): string {
  const artifactServer = useOptionalArtifactServer();
  const queryClient = useServerQueryClient();
  const parsed = parseArtifactAttachment(attachment);
  const cached = parsed == null ? undefined : findCachedArtifact(queryClient, parsed.artifactId);
  const hasEncodedMeta = parsed != null && (parsed.isDir || parsed.entryPoint != null);
  const needsFetch = parsed != null && !hasEncodedMeta && cached == null && artifactServer != null;

  const detailQuery = useQuery(
    {
      queryKey: queryKeys.artifacts.detail(parsed?.artifactId ?? ''),
      queryFn: () => {
        if (artifactServer == null || parsed == null) {
          return Promise.reject(new Error('Artifact detail fetch is missing a server or artifact id'));
        }
        return artifactServer.getArtifact({ id: parsed.artifactId });
      },
      enabled: needsFetch,
      staleTime: Infinity,
    },
    queryClient,
  );

  if (parsed == null) {
    return artifactAttachmentIconName({ name: attachment.name, isDir: false });
  }

  const meta = cached ?? detailQuery.data;
  const isDir = parsed.isDir || meta?.filesMetadata.isDir === true;
  const entryPoint = parsed.entryPoint ?? meta?.filesMetadata.entryPoint;
  return artifactAttachmentIconName({ name: parsed.name, isDir, entryPoint });
}
