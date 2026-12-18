'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { useCanManageArtifact } from '../../hooks/useCanManageArtifact.js';
import { Icon } from '../../icons/Icon.js';
import type { Artifact } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { cn } from '../lib/cn.js';
import { Skeleton } from '../primitives/Skeleton.js';
import { LightTooltip } from '../primitives/Tooltip.js';
import type { SandboxArtifact } from '../SandboxArtifactDownload.js';
import { artifactPreviewKey, artifactType } from './artifactDisplay.js';

export type SessionArtifactsCardProps = {
  artifacts: Artifact[];
  selectedKey: string | undefined;
  onOpen: (artifact: Artifact) => void;
  /** Fired when the user scrolls a list via the overflow arrow. */
  onShowMore?: () => void;
  /** True until the first list arrives, so the card shows placeholders instead of looking empty. */
  loading?: boolean;
  /** Lists a folder row's files inside the card; without it a folder row opens like a file. Expanding it also calls `onOpen`. */
  renderFolderFiles?: (artifact: Artifact) => ReactNode;
  onToggleFolder?: (artifact: Artifact) => void;
  /** When a nested file is previewed (including auto-open), expand those folders so the tree can highlight it. */
  foldersWithOpenFile?: ReadonlySet<string>;
  /** When false, hides the hover share control for every row. Rows also need artifact manage access. Defaults to true. */
  shareEnabled?: boolean;
  /** Sandbox-generated files for this session (not yet required to be saved). */
  outputFiles?: readonly SandboxArtifact[];
  className?: string;
};

function ArtifactRowsSkeleton() {
  return (
    <div role="status" aria-label="Loading artifacts" className="flex flex-col gap-2 px-1 py-1.5">
      {['w-3/4', 'w-1/2', 'w-2/3'].map(width => (
        <div key={width} className="flex items-center gap-2">
          <Skeleton className="h-3.5 w-3.5 shrink-0" />
          <Skeleton className={cn('h-3', width)} />
        </div>
      ))}
    </div>
  );
}

/** Share stays hidden unless the viewer can manage this artifact; the session role does not decide it. */
function ArtifactRowShare({ artifact }: { artifact: Artifact }) {
  const ShareArtifactDialog = useSlot('ShareArtifactDialog');
  const canManage = useCanManageArtifact(artifact);
  if (!canManage) return null;
  const trigger = (
    <button
      type="button"
      aria-label={`Share ${artifact.name}`}
      className="text-text-secondary hover:text-text-primary flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
    >
      <Icon name="share" size={14} />
    </button>
  );
  return (
    <LightTooltip title="Share" side="bottom">
      <span className="inline-flex">
        <ShareArtifactDialog artifact={artifact} trigger={trigger} />
      </span>
    </LightTooltip>
  );
}

/** One list row for Output and Saved artifacts — same padding, icon, and hover. */
function SessionArtifactListItem({
  name,
  isDir = false,
  selected = false,
  onClick,
  trailing,
  chevron,
}: {
  name: string;
  isDir?: boolean;
  selected?: boolean;
  onClick?: () => void;
  trailing?: ReactNode;
  chevron?: 'open' | 'closed';
}) {
  const type = artifactType({ name, isDir });
  return (
    <div
      className={cn(
        'group flex min-h-8 w-full items-center gap-1 rounded-md py-1.5 pl-1 pr-2 hover:bg-secondary-button-hover',
        selected && 'bg-secondary-button-hover',
      )}
    >
      <button
        type="button"
        title={name}
        disabled={onClick == null}
        {...(chevron != null ? { 'aria-expanded': chevron === 'open' } : {})}
        onClick={onClick}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 text-left text-xs text-text-primary',
          onClick != null ? 'cursor-pointer' : 'cursor-default disabled:opacity-100',
        )}
      >
        {chevron != null ? (
          <Icon
            name={chevron === 'open' ? 'chevron-down' : 'chevron-right'}
            size={14}
            className="text-text-secondary"
          />
        ) : null}
        <Icon name={type.icon} size={14} className="text-primary-button-bg" />
        <span className="min-w-0 flex-1 truncate">{name}</span>
      </button>
      {trailing}
    </div>
  );
}

/** Shared Output / Saved card: content-sized up to half the panel, then scrolls with a down arrow. */
function SessionArtifactsListPanel({
  title,
  className,
  headerExtra,
  children,
  onScrollMore,
}: {
  title: string;
  className?: string;
  headerExtra?: ReactNode;
  children: ReactNode;
  onScrollMore?: () => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const [canScrollDown, setCanScrollDown] = useState(false);

  const updateScrollState = useCallback(() => {
    const list = listRef.current;
    if (list == null) {
      setCanScrollDown(false);
      return;
    }
    setCanScrollDown(list.scrollTop + list.clientHeight < list.scrollHeight - 1);
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (list == null) return;
    updateScrollState();
    const observer = new ResizeObserver(updateScrollState);
    observer.observe(list);
    list.addEventListener('scroll', updateScrollState, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener('scroll', updateScrollState);
    };
  }, [updateScrollState, children]);

  const handleScrollMore = () => {
    const list = listRef.current;
    if (list == null) return;
    onScrollMore?.();
    list.scrollBy({ top: Math.max(list.clientHeight * 0.75, 2.5 * 16), behavior: 'smooth' });
  };

  return (
    <section
      aria-label={title}
      className={cn(
        'relative flex max-h-[50%] min-h-0 shrink-0 flex-col gap-1 overflow-hidden rounded-lg border border-border bg-card-bg p-2 shadow-sm',
        className,
      )}
    >
      <h2 className="shrink-0 px-1 text-xs font-medium text-text-secondary">{title}</h2>
      {headerExtra == null ? null : <div className="shrink-0">{headerExtra}</div>}
      <ul ref={listRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {children}
      </ul>
      {canScrollDown ? (
        <button
          type="button"
          aria-label={`Show more ${title}`}
          onClick={handleScrollMore}
          className="absolute bottom-2 left-1/2 z-10 flex size-6 -translate-x-1/2 cursor-pointer items-center justify-center rounded-full border border-border bg-card-bg text-text-secondary shadow-sm hover:text-text-primary"
        >
          <Icon name="chevron-down" size={14} />
        </button>
      ) : null}
    </section>
  );
}

export function SessionArtifactsCard({
  artifacts,
  selectedKey,
  onOpen,
  onShowMore,
  loading = false,
  renderFolderFiles,
  onToggleFolder,
  foldersWithOpenFile,
  shareEnabled = true,
  outputFiles = [],
  className,
}: SessionArtifactsCardProps) {
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(new Set());
  const hasOutput = outputFiles.length > 0;

  // Auto-preview (and opening a nested file) leaves the folder row unselected; expand so the tree shows the file.
  useEffect(() => {
    if (foldersWithOpenFile == null || foldersWithOpenFile.size === 0) return;
    setOpenFolders(current => {
      let changed = false;
      const next = new Set(current);
      for (const id of foldersWithOpenFile) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [foldersWithOpenFile]);

  const toggleFolder = (artifact: Artifact) => {
    onToggleFolder?.(artifact);
    // Expanding a folder previews its entry file; collapsing leaves the preview as it is.
    if (!openFolders.has(artifact.id)) onOpen(artifact);
    setOpenFolders(current => {
      const next = new Set(current);
      if (!next.delete(artifact.id)) next.add(artifact.id);
      return next;
    });
  };

  const renderArtifactRow = (artifact: Artifact) => {
    const isDir = artifact.filesMetadata.isDir;
    const asTree = isDir && renderFolderFiles != null;
    const folderOpen = asTree && openFolders.has(artifact.id);
    const chevron = asTree ? (folderOpen ? 'open' : 'closed') : undefined;
    return (
      <>
        <SessionArtifactListItem
          name={artifact.name}
          isDir={isDir}
          selected={artifactPreviewKey(artifact) === selectedKey}
          onClick={() => (asTree ? toggleFolder(artifact) : onOpen(artifact))}
          {...(chevron === undefined ? {} : { chevron })}
          {...(shareEnabled ? { trailing: <ArtifactRowShare artifact={artifact} /> } : {})}
        />
        {folderOpen ? <div className="pl-3">{renderFolderFiles(artifact)}</div> : null}
      </>
    );
  };

  return (
    <div
      aria-label="Session artifacts"
      className={cn('flex h-full min-h-0 w-72 flex-col gap-2', className == null ? undefined : 'w-full')}
    >
      {hasOutput ? (
        <SessionArtifactsListPanel
          title="Output"
          className={className}
          {...(onShowMore === undefined ? {} : { onScrollMore: onShowMore })}
        >
          {outputFiles.map((file, index) => (
            <li key={file.path}>
              <SessionArtifactListItem name={file.name} />
              {index < outputFiles.length - 1 ? <div role="separator" className="bg-border mx-1 h-px" /> : null}
            </li>
          ))}
        </SessionArtifactsListPanel>
      ) : null}
      <SessionArtifactsListPanel
        title="Saved artifacts"
        className={className}
        {...(onShowMore === undefined ? {} : { onScrollMore: onShowMore })}
        headerExtra={
          <>
            {loading ? <ArtifactRowsSkeleton /> : null}
            {!loading && artifacts.length === 0 ? (
              <p className="px-1 py-1.5 text-xs text-text-secondary">No saved artifacts yet</p>
            ) : null}
          </>
        }
      >
        {artifacts.map((artifact, index) => (
          <li key={artifact.id}>
            {renderArtifactRow(artifact)}
            {index < artifacts.length - 1 ? <div role="separator" className="bg-border mx-1 h-px" /> : null}
          </li>
        ))}
      </SessionArtifactsListPanel>
    </div>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    SessionArtifactsCard: typeof SessionArtifactsCard;
  }
}
