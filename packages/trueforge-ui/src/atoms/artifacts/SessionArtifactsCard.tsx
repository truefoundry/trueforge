'use client';

import { useEffect, useState, type ReactNode } from 'react';

import { useCanManageArtifact } from '../../hooks/useCanManageArtifact.js';
import { Icon } from '../../icons/Icon.js';
import type { Artifact } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import { cn } from '../lib/cn.js';
import { Skeleton } from '../primitives/Skeleton.js';
import { LightTooltip } from '../primitives/Tooltip.js';
import { artifactPreviewKey, artifactType } from './artifactDisplay.js';

/** Rows shown before "Show N more", so a long session does not cover the chat. */
export const SESSION_ARTIFACTS_VISIBLE_COUNT = 6;

export type SessionArtifactsCardProps = {
  artifacts: Artifact[];
  selectedKey: string | undefined;
  onOpen: (artifact: Artifact) => void;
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
  className,
}: SessionArtifactsCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(new Set());
  const hiddenCount = Math.max(artifacts.length - SESSION_ARTIFACTS_VISIBLE_COUNT, 0);
  const visible = expanded ? artifacts : artifacts.slice(0, SESSION_ARTIFACTS_VISIBLE_COUNT);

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

  const handleToggleExpanded = () => {
    if (!expanded) onShowMore?.();
    setExpanded(current => !current);
  };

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
    const type = artifactType({ name: artifact.name, isDir });
    const asTree = isDir && renderFolderFiles != null;
    const folderOpen = asTree && openFolders.has(artifact.id);
    const selected = artifactPreviewKey(artifact) === selectedKey;
    return (
      <>
        <div
          className={cn(
            'group flex w-full items-center gap-1 rounded-md py-1.5 pl-1 pr-2 hover:bg-secondary-button-hover',
            selected && 'bg-secondary-button-hover',
          )}
        >
          <button
            type="button"
            title={artifact.name}
            {...(asTree ? { 'aria-expanded': folderOpen } : {})}
            onClick={() => (asTree ? toggleFolder(artifact) : onOpen(artifact))}
            className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-xs text-text-primary"
          >
            {asTree ? (
              <Icon name={folderOpen ? 'chevron-down' : 'chevron-right'} size={14} className="text-text-secondary" />
            ) : null}
            <Icon name={type.icon} size={14} className="text-primary-button-bg" />
            <span className="min-w-0 flex-1 truncate">{artifact.name}</span>
          </button>
          {shareEnabled ? <ArtifactRowShare artifact={artifact} /> : null}
        </div>
        {/* Nesting goes through the tree's row padding so a selected file highlights edge to edge; text-xs matches the rows above. */}
        {folderOpen ? (
          <div className="[--folder-tree-indent:0.75rem] [&_button]:text-xs">{renderFolderFiles(artifact)}</div>
        ) : null}
      </>
    );
  };

  return (
    <section
      aria-label="Session artifacts"
      className={cn(
        'flex max-h-[70vh] w-72 flex-col gap-1 overflow-y-auto rounded-xl border border-border bg-card-bg p-3 shadow-sm',
        className,
      )}
    >
      <h2 className="px-1 text-xs font-medium text-text-secondary">Artifacts</h2>
      {loading ? <ArtifactRowsSkeleton /> : null}
      {!loading && artifacts.length === 0 ? (
        <p className="px-1 py-1.5 text-xs text-text-secondary">No artifacts yet</p>
      ) : null}
      <ul className="flex flex-col">
        {visible.map((artifact, index) => (
          <li key={artifact.id}>
            {renderArtifactRow(artifact)}
            {index < visible.length - 1 ? <div role="separator" className="bg-border mx-1 h-px" /> : null}
          </li>
        ))}
      </ul>
      {hiddenCount > 0 ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={handleToggleExpanded}
          className="w-fit cursor-pointer px-1 pt-1 text-xs text-text-secondary hover:text-text-primary"
        >
          {expanded ? 'Show less' : `Show ${hiddenCount} more`}
        </button>
      ) : null}
    </section>
  );
}

declare module '../../theme/SlotsProvider.js' {
  interface AtomSlots {
    SessionArtifactsCard: typeof SessionArtifactsCard;
  }
}
