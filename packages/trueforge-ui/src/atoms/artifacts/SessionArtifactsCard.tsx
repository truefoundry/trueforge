'use client';

import { useEffect, useState, type ReactNode } from 'react';

import { useCanManageArtifact } from '../../hooks/useCanManageArtifact.js';
import { Icon } from '../../icons/Icon.js';
import type { Artifact } from '../../server/types.js';
import { useSlot } from '../../theme/SlotsProvider.js';
import type { SessionOutputFile } from '../../utils/sessionSandboxOutputs.js';
import { cn } from '../lib/cn.js';
import { Skeleton } from '../primitives/Skeleton.js';
import { LightTooltip } from '../primitives/Tooltip.js';
import { artifactPreviewKey } from './artifactDisplay.js';
import { SessionArtifactListItem, SessionArtifactsListPanel } from './SessionArtifactsList.js';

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
  outputFiles?: readonly SessionOutputFile[];
  selectedOutputPath?: string;
  /** Opens the same preview pane as a saved artifact row. */
  onOpenOutput?: (file: SessionOutputFile) => void;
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
  const { canManage } = useCanManageArtifact(artifact);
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
  outputFiles = [],
  selectedOutputPath,
  onOpenOutput,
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
        {/* Nesting goes through the tree's row padding so a selected file highlights edge to edge; text-xs matches the rows above. */}
        {folderOpen ? (
          <div className="[--folder-tree-indent:0.75rem] [&_button]:text-xs">{renderFolderFiles(artifact)}</div>
        ) : null}
      </>
    );
  };

  return (
    <div
      aria-label="Session artifacts"
      className={cn(
        'flex h-full min-h-0 w-72 flex-col gap-2 overflow-hidden',
        className == null ? undefined : 'w-full',
      )}
    >
      {hasOutput ? (
        <SessionArtifactsListPanel
          title="Outputs"
          className={className}
          {...(onShowMore === undefined ? {} : { onScrollMore: onShowMore })}
        >
          {outputFiles.map((file, index) => (
            <li key={file.path}>
              <SessionArtifactListItem
                name={file.name}
                selected={file.path === selectedOutputPath}
                {...(onOpenOutput != null ? { onClick: () => onOpenOutput(file) } : {})}
              />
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
