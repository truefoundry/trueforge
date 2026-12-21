'use client';

import type { ColumnDef } from '@tanstack/react-table';

import { useArtifactAllows } from '../../hooks/useArtifactAllows.js';
import { useCanManageArtifact } from '../../hooks/useCanManageArtifact.js';
import { Icon } from '../../icons/Icon.js';
import type { Artifact } from '../../server/types.js';
import { formatFileSize } from '../../utils/formatFileSize.js';
import { CreatedByCell } from '../CreatedByCell.js';
import { auiButtonClass } from '../lib/buttonClasses.js';
import { formatRelativeTime } from '../lib/dateFormat.js';
import { DataTable } from '../primitives/DataTable.js';
import { DropdownMenu } from '../primitives/DropdownMenu.js';
import { RowActionItem } from '../RowActionItem.js';
import { artifactPreviewKey, artifactType } from './artifactDisplay.js';

export type ArtifactsTableProps = {
  artifacts: Artifact[];
  selectedKey: string | undefined;
  onOpen: (artifact: Artifact) => void;
  onDownload: (artifact: Artifact) => void;
  onEdit: (artifact: Artifact) => void;
  onShare: (artifact: Artifact) => void;
  onDelete: (artifact: Artifact) => void;
};

type ArtifactRowActionsProps = Pick<ArtifactsTableProps, 'onDownload' | 'onEdit' | 'onShare' | 'onDelete'> & {
  artifact: Artifact;
};

/** Share and Delete stay hidden unless the viewer can manage this artifact: grants cannot load and the API refuses the delete. */
function ArtifactRowActions({ artifact, onDownload, onEdit, onShare, onDelete }: ArtifactRowActionsProps) {
  const { canManage } = useCanManageArtifact(artifact);
  const { allows } = useArtifactAllows(artifact);
  return (
    <DropdownMenu
      align="end"
      className="min-w-44"
      trigger={
        <button
          type="button"
          className={auiButtonClass({ variant: 'ghost', size: 'icon' })}
          aria-label={`Actions for ${artifact.name}`}
        >
          <Icon name="ellipsis-vertical" className="size-3.5" />
        </button>
      }
    >
      {canManage ? <RowActionItem label="Share" icon="share" onClick={() => onShare(artifact)} /> : null}
      <RowActionItem label="Edit" icon="pencil" onClick={() => onEdit(artifact)} />
      {/* The API serves files one by one and has no archive route, so a folder has nothing to download. */}
      {artifact.filesMetadata.isDir || !allows('READ') ? null : (
        <RowActionItem label="Download" icon="download" onClick={() => onDownload(artifact)} />
      )}
      {canManage ? (
        <RowActionItem label="Delete" icon="trash" className="text-failure-bg" onClick={() => onDelete(artifact)} />
      ) : null}
    </DropdownMenu>
  );
}

export function ArtifactsTable({
  artifacts,
  selectedKey,
  onOpen,
  onDownload,
  onEdit,
  onShare,
  onDelete,
}: ArtifactsTableProps) {
  const columns: ColumnDef<Artifact>[] = [
    {
      accessorKey: 'name',
      header: 'Name',
      sortingFn: 'alphanumeric',
      sortDescFirst: false,
      cell: ({ row }) => {
        const artifact = row.original;
        return (
          <span className="flex min-w-0 items-center gap-2">
            <Icon
              name={artifactType({ name: artifact.name, isDir: artifact.filesMetadata.isDir }).icon}
              size={16}
              className="shrink-0 text-text-secondary"
            />
            <span className="truncate font-medium text-text-primary">{artifact.name}</span>
          </span>
        );
      },
    },
    {
      id: 'size',
      accessorFn: artifact => artifact.filesMetadata.sizeBytes,
      header: 'Size',
      sortingFn: 'basic',
      sortDescFirst: false,
      meta: { cellClassName: 'text-sm text-text-secondary' },
      cell: ({ row }) => formatFileSize(row.original.filesMetadata.sizeBytes),
    },
    {
      id: 'updatedAt',
      accessorFn: artifact => new Date(artifact.updatedAt),
      header: 'Updated',
      sortingFn: 'datetime',
      sortDescFirst: false,
      meta: { cellClassName: 'text-sm text-text-secondary' },
      cell: ({ row }) => formatRelativeTime(row.original.updatedAt),
    },
    {
      id: 'createdBy',
      header: 'Created by',
      enableSorting: false,
      cell: ({ row }) => <CreatedByCell subject={row.original.createdBySubject} />,
    },
    {
      id: 'actions',
      header: '',
      enableSorting: false,
      enableResizing: false,
      meta: { cellClassName: 'text-right', cellStopPropagation: true },
      cell: ({ row }) => (
        <ArtifactRowActions
          artifact={row.original}
          onDownload={onDownload}
          onEdit={onEdit}
          onShare={onShare}
          onDelete={onDelete}
        />
      ),
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={artifacts}
      getRowId={artifact => artifact.id}
      onRowClick={onOpen}
      rowClassName={artifact =>
        artifactPreviewKey(artifact) === selectedKey ? 'bg-secondary-button-hover' : undefined
      }
      className="min-w-160 bg-card-bg"
    />
  );
}
