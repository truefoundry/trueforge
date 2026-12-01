'use client';

import { useAui } from '@assistant-ui/react';
import { useState } from 'react';

import { useTrackAnalytics } from '../../analytics/AnalyticsProvider.js';
import { AnalyticsEvents } from '../../analytics/events.js';
import { useToasterOptional } from '../../containers/ToasterContainer.js';
import { useArtifactsInfiniteList } from '../../hooks/useArtifactsInfiniteList.js';
import { Icon } from '../../icons/Icon.js';
import { useArtifactServer } from '../../server/ServerContext.js';
import type { Artifact } from '../../server/types.js';
import { RowNote } from '../draft/DraftCatalogRow.js';
import { cn } from '../lib/cn.js';
import { formatRelativeTime } from '../lib/dateFormat.js';
import { Skeleton } from '../primitives/Skeleton.js';
import { Spinner } from '../primitives/Spinner.js';

export type ArtifactsSubmenuPanelProps = {
  /** Closes the enclosing composer menu once an artifact is attached. */
  onClose: () => void;
};

/** Submenu listing the caller's artifacts. Picking one stages its file on the composer and closes the menu. */
export function ArtifactsSubmenuPanel({ onClose }: ArtifactsSubmenuPanelProps) {
  const artifactServer = useArtifactServer();
  const aui = useAui();
  const toaster = useToasterOptional();
  const track = useTrackAnalytics();
  const list = useArtifactsInfiniteList();
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const locked = attachingId !== null;

  const attach = async (artifact: Artifact) => {
    setAttachingId(artifact.id);
    try {
      // The composer only stages files, so the artifact's bytes are read and staged as one.
      const blob = await artifactServer.readArtifactFile({ id: artifact.id });
      await aui.composer().addAttachment(new File([blob], artifact.name, { type: blob.type }));
      track(AnalyticsEvents.Artifact.ATTACHED, { artifact_id: artifact.id });
      onClose();
    } catch (caught) {
      // A failed read keeps the menu open so the user can pick another artifact.
      toaster?.showError(caught);
    } finally {
      setAttachingId(null);
    }
  };

  const isEmpty = !list.isInitialLoading && list.error == null && list.artifacts.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 py-4">
      <div ref={list.listRef} className="max-h-[min(20rem,60dvh)] min-h-0 overflow-y-auto">
        {list.isInitialLoading ? (
          <div className="flex flex-col gap-2" role="status" aria-label="Loading artifacts">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-8 w-full rounded-md" />
            ))}
          </div>
        ) : null}
        {list.error != null ? <RowNote icon="info">{list.error}</RowNote> : null}
        {isEmpty ? <RowNote icon="info">No artifacts available to attach.</RowNote> : null}
        <ul className="flex flex-col">
          {list.artifacts.map(artifact => (
            <li key={artifact.id}>
              <ArtifactRow
                artifact={artifact}
                attaching={attachingId === artifact.id}
                disabled={locked}
                onSelect={() => void attach(artifact)}
              />
            </li>
          ))}
        </ul>
        {list.hasMore ? <div ref={list.sentinelRef} aria-hidden className="h-px" /> : null}
        {list.loadingMore ? (
          <div className="text-text-secondary flex justify-center py-2">
            <Spinner size={14} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ArtifactRow({
  artifact,
  attaching,
  disabled,
  onSelect,
}: {
  artifact: Artifact;
  attaching: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        'hover:bg-ghost-button-hover flex w-full cursor-pointer items-center gap-2 rounded-md py-2 text-left',
        'disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent',
      )}
      onClick={onSelect}
    >
      <Icon name="file" className="text-text-secondary size-3.5 shrink-0" />
      <span className="text-text-primary min-w-0 flex-1 truncate text-sm font-medium">{artifact.name}</span>
      {attaching ? (
        <Spinner size={14} className="text-text-secondary shrink-0" />
      ) : (
        <span className="text-text-secondary shrink-0 text-xs">{formatRelativeTime(artifact.updatedAt)}</span>
      )}
    </button>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    ArtifactsSubmenuPanel: typeof ArtifactsSubmenuPanel;
  }
}
