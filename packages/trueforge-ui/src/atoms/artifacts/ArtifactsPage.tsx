'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { FilePreviewHost } from '../../containers/FilePreviewHost.js';
import { useToasterOptional } from '../../containers/ToasterContainer.js';
import {
  FilePreviewBoundary,
  useFilePreview,
  type FilePreviewPresentation,
} from '../../filePreview/FilePreviewContext.js';
import { useServerQueryClient } from '../../server/queryClient.js';
import { queryKeys } from '../../server/queryKeys.js';
import { useArtifactServer } from '../../server/ServerContext.js';
import { useOptionalShellMode } from '../../server/ShellModeContext.js';
import type { Artifact, ListArtifactsParams } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { artifactIdFromRef, artifactRef } from '../../utils/artifactRef.js';
import { getErrorMessage } from '../../utils/getErrorMessage.js';
import { triggerBrowserDownload } from '../../utils/triggerBrowserDownload.js';
import { EmptyScreen } from '../EmptyScreen.js';
import { cn } from '../lib/cn.js';
import { PageHeader } from '../PageHeader.js';
import SearchInput from '../primitives/SearchInput.js';
import { SideDrawer } from '../primitives/SideDrawer.js';
import { Skeleton } from '../primitives/Skeleton.js';
import { DEFAULT_TABLE_PAGE_SIZE, TableTokenPagination } from '../primitives/Table.js';
import { artifactPreviewTarget } from './artifactDisplay.js';
import { ArtifactEditDialog, useRenameArtifact } from './ArtifactEditDialog.js';
import { ArtifactsEmptyState } from './ArtifactsEmptyState.js';
import { ArtifactsTable } from './ArtifactsTable.js';

const PAGE_SIZE_OPTIONS = [10, 25] as const;
const SEARCH_DEBOUNCE_MS = 300;
const EMPTY_ARTIFACTS: Artifact[] = [];

function nonEmptyToken(token: string | undefined): string | undefined {
  return token === undefined || token === '' ? undefined : token;
}

export type ArtifactsPageProps = Record<string, never>;

export function ArtifactsPage(_props: ArtifactsPageProps) {
  return (
    <FilePreviewBoundary>
      <ArtifactsPageBody />
    </FilePreviewBoundary>
  );
}

function ArtifactsPageBody() {
  const artifactServer = useArtifactServer();
  const queryClient = useServerQueryClient();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const preview = useFilePreview();
  const { close: closePreview, open: openFilePreview } = preview;
  const shell = useOptionalShellMode();
  const setArtifactRef = shell?.setArtifactRef;
  const urlArtifactRef = shell?.artifactRef ?? null;
  const ShareArtifactDialog = useSlot('ShareArtifactDialog');
  // Ref of the artifact whose preview this page opened; keeps URL and preview in step.
  const openedRefRef = useRef<string | null>(null);
  const portalAnchorRef = useRef<HTMLSpanElement>(null);
  const [fullPagePortalTarget, setFullPagePortalTarget] = useState<HTMLElement | null>(null);

  // Resolve the layout main pane so full-page expand covers the page up to the sidebar menu.
  useLayoutEffect(() => {
    const mainPane = portalAnchorRef.current?.closest('[data-slot="aui_main-pane"]');
    setFullPagePortalTarget(mainPane instanceof HTMLElement ? mainPane : null);
  }, []);

  const [searchInput, setSearchInput] = useState('');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<Artifact | null>(null);
  const [sharing, setSharing] = useState<Artifact | null>(null);
  const [pageSize, setPageSize] = useState(DEFAULT_TABLE_PAGE_SIZE);
  const pageScope = JSON.stringify([pageSize, name]);
  const [pageCursor, setPageCursor] = useState<{ scope: string; token: string | undefined }>({
    scope: pageScope,
    token: undefined,
  });
  const pageToken = pageCursor.scope === pageScope ? pageCursor.token : undefined;
  const previewOpen = preview.target != null;

  // The preview target outlives this page in a shared provider, so clear it on both ends.
  useEffect(() => {
    closePreview();
    return closePreview;
  }, [closePreview]);

  useEffect(() => {
    const timer = window.setTimeout(() => setName(searchInput.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const listParams = useMemo(
    (): ListArtifactsParams => ({
      limit: pageSize,
      ...(pageToken === undefined ? {} : { pageToken }),
      ...(name === '' ? {} : { name }),
    }),
    [name, pageSize, pageToken],
  );
  const listQuery = useQuery(
    {
      queryKey: queryKeys.artifacts.list(listParams),
      queryFn: () => artifactServer.listArtifacts(listParams),
      placeholderData: keepPreviousData,
    },
    queryClient,
  );

  const artifacts = listQuery.data?.data ?? EMPTY_ARTIFACTS;
  const listSettled = !listQuery.isPlaceholderData;
  const nextPageToken = listSettled ? nonEmptyToken(listQuery.data?.nextPageToken) : undefined;
  const previousPageToken = listSettled ? nonEmptyToken(listQuery.data?.previousPageToken) : undefined;
  const showSkeleton = (listQuery.isPending || listQuery.isPlaceholderData) && artifacts.length === 0;
  const error =
    listQuery.error != null && artifacts.length === 0
      ? getErrorMessage(listQuery.error, 'Check your connection and try again.')
      : null;

  const openPreview = useCallback(
    (artifact: Artifact, options?: { presentation?: FilePreviewPresentation }) => {
      const { id } = artifact;
      track(AnalyticsEvents.Artifact.PREVIEW_OPENED, { artifact_id: id });
      const ref = artifactRef(artifact);
      openedRefRef.current = ref;
      setArtifactRef?.(ref);
      openFilePreview(artifactPreviewTarget({ artifact, artifactServer }), {
        presentation: options?.presentation ?? 'panel',
      });
    },
    [artifactServer, openFilePreview, setArtifactRef, track],
  );

  // URL -> preview: share deep links open maximized; closing clears the list URL.
  useEffect(() => {
    if (urlArtifactRef == null) {
      if (openedRefRef.current != null) {
        openedRefRef.current = null;
        closePreview();
      }
      return;
    }
    if (urlArtifactRef === openedRefRef.current) return;
    let cancelled = false;
    const loadSharedArtifactPreview = async () => {
      try {
        const artifact = await artifactServer.getArtifact({ id: artifactIdFromRef(urlArtifactRef) });
        if (!cancelled) openPreview(artifact, { presentation: 'full' });
      } catch (caught) {
        if (cancelled) return;
        toaster?.showError(caught);
        setArtifactRef?.(null);
      }
    };
    loadSharedArtifactPreview().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [urlArtifactRef, artifactServer, openPreview, closePreview, setArtifactRef, toaster]);

  // Preview -> URL: closing the drawer returns to the list URL.
  useEffect(() => {
    if (!previewOpen && openedRefRef.current != null) {
      openedRefRef.current = null;
      setArtifactRef?.(null);
    }
  }, [previewOpen, setArtifactRef]);

  const renameArtifact = useRenameArtifact();

  const downloadArtifact = async (artifact: Artifact) => {
    try {
      const blob = await artifactServer.readArtifactFile({ id: artifact.id });
      triggerBrowserDownload(blob, artifact.name);
      track(AnalyticsEvents.Artifact.DOWNLOADED, { artifact_id: artifact.id });
    } catch (caught) {
      toaster?.showError(caught);
    }
  };

  const hasPageNav = nextPageToken != null || previousPageToken != null || artifacts.length > 0;

  const handleNextPage = () => {
    if (nextPageToken != null) setPageCursor({ scope: pageScope, token: nextPageToken });
  };

  const handleSaveRename = (nextName: string) => {
    if (editing == null) return;
    renameArtifact.mutate({ artifact: editing, name: nextName }, { onSuccess: () => setEditing(null) });
  };

  const handlePreviewDrawerOpenChange = (open: boolean) => {
    if (!open) closePreview();
  };

  const handleShareOpenChange = (next: boolean) => {
    if (!next) setSharing(null);
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-primary-bg">
      <span ref={portalAnchorRef} className="hidden" aria-hidden />
      <PageHeader
        title="Artifacts"
        end={
          <div className="w-64">
            <SearchInput query={searchInput} setQuery={setSearchInput} placeholder="Search artifacts by name" />
          </div>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col">
        <div className={cn('min-h-0 flex-1 overflow-auto', error != null ? 'flex flex-col' : undefined)}>
          {error != null ? (
            <div role="alert" className="flex flex-1 flex-col items-center justify-center">
              <EmptyScreen
                title="Couldn't load artifacts"
                description={error}
                className="h-auto min-h-0 flex-none py-0"
              />
            </div>
          ) : showSkeleton ? (
            <div className="flex flex-col gap-2 py-1" role="status" aria-label="Loading artifacts">
              {Array.from({ length: 5 }, (_, i) => (
                <Skeleton key={i} className="h-12 w-full rounded-md" />
              ))}
            </div>
          ) : artifacts.length === 0 ? (
            <ArtifactsEmptyState title={name} />
          ) : (
            <ArtifactsTable
              artifacts={artifacts}
              selectedKey={preview.target?.turnId}
              onOpen={openPreview}
              onDownload={downloadArtifact}
              onEdit={setEditing}
              onShare={setSharing}
            />
          )}
        </div>
        {!showSkeleton && error == null && (artifacts.length > 0 || hasPageNav) ? (
          <div className="shrink-0 border-t border-border">
            <TableTokenPagination
              pageSize={pageSize}
              rowCount={artifacts.length}
              canPrev={previousPageToken != null}
              canNext={nextPageToken != null}
              onPrev={() => setPageCursor({ scope: pageScope, token: previousPageToken })}
              onNext={handleNextPage}
              pageSizeOptions={PAGE_SIZE_OPTIONS}
              onPageSizeChange={setPageSize}
            />
          </div>
        ) : null}
      </div>
      <SideDrawer
        open={previewOpen}
        onOpenChange={handlePreviewDrawerOpenChange}
        title={preview.target?.name ?? 'Preview'}
        hideHeader
        size="2xl"
        bodyClassName="overflow-hidden"
      >
        <FilePreviewHost fillContainer fullPagePortalTarget={fullPagePortalTarget} />
      </SideDrawer>
      {editing != null ? (
        <ArtifactEditDialog
          artifact={editing}
          saving={renameArtifact.isPending}
          onCancel={() => setEditing(null)}
          onSave={handleSaveRename}
        />
      ) : null}
      {sharing == null ? null : <ShareArtifactDialog artifact={sharing} open onOpenChange={handleShareOpenChange} />}
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ArtifactsPage: ComponentType<ArtifactsPageProps>;
  }
}
