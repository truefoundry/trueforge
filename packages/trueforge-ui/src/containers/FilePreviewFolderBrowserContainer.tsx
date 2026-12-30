'use client';

import type { FilePreviewFolder } from '../filePreview/FilePreviewContext.js';
import { useFolderTree } from '../filePreview/useFolderTree.js';
import { useSlot } from '../theme/SlotsProvider.js';

/** Owns the tree state of one folder, so the caller gives it a `key` that changes with the folder. */
export function FilePreviewFolderBrowserContainer({
  folder,
  selectedPath,
  onSelect,
}: {
  folder: FilePreviewFolder;
  selectedPath: string | null;
  onSelect: (path: string) => void;
}) {
  const FilePreviewFolderBrowser = useSlot('FilePreviewFolderBrowser');
  const tree = useFolderTree({
    cacheKey: folder.cacheKey,
    list: folder.list,
    // A reopened folder tab shows the file picked in it, so the folders above that file start open.
    revealPath: selectedPath ?? folder.entryPoint,
  });
  return <FilePreviewFolderBrowser tree={tree} selectedPath={selectedPath} onSelect={onSelect} />;
}
