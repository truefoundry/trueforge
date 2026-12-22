'use client';

import { useAui, useAuiState } from '@assistant-ui/react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { createArtifactAttachment, parseArtifactAttachment } from '@truefoundry/trueforge-assistant-ui-runtime';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { Icon } from '../../icons/Icon.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useArtifactServer } from '../../server/ServerContext.js';
import type { Artifact } from '../../server/types.js';
import { createdByLabel } from '../../utils/createdBySubject.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { CatalogSearchField } from '../draft/DraftCatalogRow.js';
import { cn } from '../lib/cn.js';
import { formatRelativeTime } from '../lib/dateFormat.js';
import { auiSelectOptionClass } from '../lib/selectClasses.js';
import { Skeleton } from '../primitives/Skeleton.js';
import { artifactType } from './artifactDisplay.js';

const SEARCH_DEBOUNCE_MS = 300;
const PICKER_PAGE_SIZE = 25;
const LOAD_MORE_ROOT_MARGIN = '48px';

function nonEmptyToken(token: string | undefined): string | undefined {
  return token === undefined || token === '' ? undefined : token;
}

export type ComposerArtifactsPanelProps = Record<string, never>;

export function ComposerArtifactsPanel(_props: ComposerArtifactsPanelProps) {
  const artifactServer = useArtifactServer();
  const queryClient = useServerQueryClient();
  const aui = useAui();
  const track = useTrackAnalytics();
  const attachments = useAuiState(s => s.composer.attachments);
  const [searchInput, setSearchInput] = useState('');
  const [name, setName] = useState('');
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  const [sentinelEl, setSentinelEl] = useState<HTMLDivElement | null>(null);
  // Blocks a second click before composer.attachments re-renders with the staged id.
  const pendingToggleIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const timer = window.setTimeout(() => setName(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const listParams = useMemo(() => ({ limit: PICKER_PAGE_SIZE, ...(name === '' ? {} : { name }) }), [name]);

  const listQuery = useInfiniteQuery(
    {
      queryKey: queryKeys.artifacts.pages(listParams),
      queryFn: ({ pageParam }) => {
        const pageToken = nonEmptyToken(pageParam);
        return artifactServer.listArtifacts({
          ...listParams,
          ...(pageToken === undefined ? {} : { pageToken }),
        });
      },
      initialPageParam: '',
      getNextPageParam: lastPage => nonEmptyToken(lastPage.nextPageToken),
      placeholderData: keepPreviousData,
    },
    queryClient,
  );

  const artifacts = listQuery.data?.pages.flatMap(page => page.data) ?? [];
  const selectedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const attachment of attachments) {
      const artifact = parseArtifactAttachment(attachment);
      if (artifact != null) ids.add(artifact.artifactId);
    }
    return ids;
  }, [attachments]);

  const hasNextPage = listQuery.hasNextPage === true;
  const loadMoreFailed = listQuery.isFetchNextPageError;
  const loadingMore = listQuery.isFetchingNextPage;
  const { fetchNextPage } = listQuery;

  const loadMore = useCallback(() => {
    if (!hasNextPage || loadingMore || listQuery.isPending) return;
    // Join an in-flight page instead of dropping a second observer fire.
    void fetchNextPage({ cancelRefetch: false });
  }, [fetchNextPage, hasNextPage, listQuery.isPending, loadingMore]);

  useEffect(() => {
    // Stop auto-paging after a failed page so the retry control is the only way forward.
    if (!hasNextPage || loadMoreFailed || listEl == null || sentinelEl == null) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) loadMore();
      },
      { root: listEl, rootMargin: LOAD_MORE_ROOT_MARGIN },
    );
    observer.observe(sentinelEl);
    return () => observer.disconnect();
  }, [artifacts.length, hasNextPage, listEl, loadMore, loadMoreFailed, sentinelEl]);

  const toggleArtifact = (artifact: Artifact) => {
    if (pendingToggleIdsRef.current.has(artifact.id)) return;
    const existing = attachments.find(attachment => parseArtifactAttachment(attachment)?.artifactId === artifact.id);
    pendingToggleIdsRef.current.add(artifact.id);
    const clearPending = () => {
      pendingToggleIdsRef.current.delete(artifact.id);
    };
    if (existing != null) {
      void aui.composer().attachment({ id: existing.id }).remove().finally(clearPending);
      return;
    }
    track(AnalyticsEvents.Attachment.ARTIFACT_ATTACHED, { artifact_id: artifact.id });
    void aui
      .composer()
      .addAttachment(
        createArtifactAttachment({
          artifactId: artifact.id,
          name: artifact.name,
          isDir: artifact.filesMetadata.isDir,
          entryPoint: artifact.filesMetadata.entryPoint,
        }),
      )
      .finally(clearPending);
  };

  return (
    <div data-slot="aui_composer-artifacts-panel" className="flex min-h-0 flex-1 flex-col px-3 py-4">
      <CatalogSearchField value={searchInput} onChange={setSearchInput} placeholder="Search artifacts..." />
      <div ref={setListEl} className="min-h-0 max-h-64 flex-1 overflow-y-auto">
        {listQuery.isPending && artifacts.length === 0 ? (
          <div className="flex flex-col gap-1 p-1" role="status" aria-label="Loading artifacts">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-9 w-full rounded-sm" />
            ))}
          </div>
        ) : listQuery.error != null && artifacts.length === 0 ? (
          <p role="alert" className="text-text-secondary px-2 py-3 text-sm">
            {getErrorMessage(listQuery.error, "Couldn't load artifacts.")}
          </p>
        ) : artifacts.length === 0 ? (
          <p className="text-text-secondary px-2 py-3 text-sm">
            {name === '' ? 'No saved artifacts yet' : `No artifacts match "${name}"`}
          </p>
        ) : (
          <div role="listbox" aria-label="Artifacts" aria-multiselectable>
            {artifacts.map(artifact => {
              const isSelected = selectedIds.has(artifact.id);
              return (
                <button
                  key={artifact.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={auiSelectOptionClass()}
                  onClick={() => toggleArtifact(artifact)}
                >
                  <Icon
                    name={
                      artifactType({
                        name: artifact.filesMetadata.entryPoint || artifact.name,
                        isDir: artifact.filesMetadata.isDir,
                      }).icon
                    }
                    className="text-text-secondary size-4 shrink-0"
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{artifact.name}</span>
                    <span className="text-text-secondary truncate text-xs">
                      {createdByLabel(artifact.createdBySubject)} · {formatRelativeTime(artifact.updatedAt)}
                    </span>
                  </span>
                  <Icon
                    name="check"
                    className={cn('text-primary-button-bg size-4 shrink-0', isSelected ? 'opacity-100' : 'opacity-0')}
                  />
                </button>
              );
            })}
            {hasNextPage && !loadMoreFailed ? <div ref={setSentinelEl} className="h-1 w-full" aria-hidden /> : null}
            {loadingMore ? (
              <p className="text-text-secondary px-2 py-2 text-xs" role="status">
                Loading more…
              </p>
            ) : null}
            {loadMoreFailed ? (
              <div className="flex flex-col gap-1 px-2 py-2">
                <p role="alert" className="text-text-secondary text-xs">
                  {getErrorMessage(listQuery.error, "Couldn't load more artifacts.")}
                </p>
                <button
                  type="button"
                  className="text-primary-button-bg w-fit cursor-pointer text-xs hover:underline"
                  onClick={loadMore}
                >
                  Retry
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ComposerArtifactsPanel: typeof ComposerArtifactsPanel;
  }
}
