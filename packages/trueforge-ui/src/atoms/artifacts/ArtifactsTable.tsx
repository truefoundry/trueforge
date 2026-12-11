'use client';

import type { ColumnDef } from '@tanstack/react-table';

import { Icon } from '../../icons/Icon.js';
import type { Artifact } from '../../server/types.js';
import { formatFileSize } from '../../utils/formatFileSize.js';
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
};

export function ArtifactsTable({ artifacts, selectedKey, onOpen, onDownload, onEdit, onShare }: ArtifactsTableProps) {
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
      id: 'actions',
      header: '',
      enableSorting: false,
      meta: { headerClassName: 'w-16', cellStopPropagation: true },
      cell: ({ row }) => {
        const artifact = row.original;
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
            <RowActionItem label="Share" icon="share" onClick={() => onShare(artifact)} />
            <RowActionItem label="Edit" icon="pencil" onClick={() => onEdit(artifact)} />
            {/* The API serves files one by one and has no archive route, so a folder has nothing to download. */}
            {artifact.filesMetadata.isDir ? null : (
              <RowActionItem label="Download" icon="download" onClick={() => onDownload(artifact)} />
            )}
          </DropdownMenu>
        );
      },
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
