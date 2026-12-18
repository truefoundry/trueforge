'use client';

import type { FolderTree } from '../filePreview/useFolderTree.js';
import { Icon } from '../icons/Icon.js';
import type { ArtifactFile } from '../server/types.js';
import { formatFileSize } from '../utils/formatFileSize.js';
import { artifactType } from './artifacts/artifactDisplay.js';
import { cn } from './lib/cn.js';
import { formatAbsoluteDateTime } from './lib/dateFormat.js';
import { Skeleton } from './primitives/Skeleton.js';

export type FilePreviewFolderBrowserProps = {
  tree: FolderTree;
  selectedPath: string | null;
  onSelect: (path: string) => void;
};

const INDENT_REM = 0.75;

/** A host nests the tree by setting `--folder-tree-indent` so selected rows still span its full width. */
function levelPadding(depth: number): string {
  return `calc(var(--folder-tree-indent, 0rem) + ${String(depth * INDENT_REM + 0.5)}rem)`;
}

function entryName(path: string): string {
  return path.replace(/\/$/, '').split('/').pop() ?? path;
}

function LevelMessage({ children }: { children: string }) {
  return <p className="px-2 py-1.5 text-xs text-text-secondary">{children}</p>;
}

function FolderLevel({
  path,
  depth,
  tree,
  selectedPath,
  onSelect,
}: FilePreviewFolderBrowserProps & { path: string; depth: number }) {
  const level = tree.levels[path];
  if (level === undefined || level.status === 'loading') {
    return (
      <div
        role="status"
        aria-label="Loading files"
        style={{ paddingLeft: levelPadding(depth) }}
        className="flex flex-col gap-2 py-2 pr-2"
      >
        {['w-3/4', 'w-1/2', 'w-2/3'].map(width => (
          <div key={width} className="flex items-center gap-2">
            <Skeleton className="h-3.5 w-3.5 shrink-0" />
            <Skeleton className={cn('h-3', width)} />
          </div>
        ))}
      </div>
    );
  }
  if (level.status === 'error') return <LevelMessage>{level.message}</LevelMessage>;
  if (level.entries.length === 0) return <LevelMessage>This folder is empty.</LevelMessage>;

  const renderEntry = (entry: ArtifactFile) => {
    const name = entryName(entry.path);
    const indent = { paddingLeft: levelPadding(depth) };
    if (entry.isDir) {
      const open = tree.expanded.has(entry.path);
      return (
        <li key={entry.path}>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => tree.toggle(entry.path)}
            style={indent}
            className="flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-sm text-text-primary hover:bg-secondary-button-hover"
          >
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} className="text-text-secondary" />
            <Icon name="folder" size={14} className="text-text-secondary" />
            <span className="min-w-0 flex-1 truncate">{name}</span>
          </button>
          {/* Kept mounted once opened so collapsing does not drop what was already loaded. */}
          {open || tree.levels[entry.path] !== undefined ? (
            <div hidden={!open}>
              <FolderLevel
                path={entry.path}
                depth={depth + 1}
                tree={tree}
                selectedPath={selectedPath}
                onSelect={onSelect}
              />
            </div>
          ) : null}
        </li>
      );
    }
    const selected = entry.path === selectedPath;
    return (
      <li key={entry.path}>
        <button
          type="button"
          onClick={() => onSelect(entry.path)}
          style={indent}
          {...(entry.lastModified === null
            ? {}
            : { title: `Modified ${formatAbsoluteDateTime(new Date(entry.lastModified))}` })}
          {...(selected ? { 'aria-current': true } : {})}
          className={cn(
            'flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1.5 pr-2 text-left text-sm text-text-primary hover:bg-secondary-button-hover',
            selected && 'bg-secondary-button-hover',
          )}
        >
          <span aria-hidden className="size-3.5 shrink-0" />
          <Icon
            name={artifactType({ name, isDir: false }).icon}
            size={14}
            className="shrink-0 text-primary-button-bg"
          />
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {entry.size === null ? null : (
            <span className="shrink-0 text-xs text-text-secondary">{formatFileSize(entry.size)}</span>
          )}
        </button>
      </li>
    );
  };

  return <ul className="flex flex-col">{level.entries.map(renderEntry)}</ul>;
}

/** Lazy file tree of a folder artifact; files are selected, folders only open or close. */
export function FilePreviewFolderBrowser(props: FilePreviewFolderBrowserProps) {
  return (
    <nav aria-label="Folder files">
      <FolderLevel {...props} path="" depth={0} />
    </nav>
  );
}

declare module '../theme/SlotsProvider.js' {
  interface AtomSlots {
    FilePreviewFolderBrowser: typeof FilePreviewFolderBrowser;
  }
}
