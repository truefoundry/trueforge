import { filenameFromPath } from '../utils/triggerBrowserDownload.js';
import type { FilePreviewFolder, SandboxFilePreviewTarget } from './FilePreviewContext.js';

function folderFileTurnId({ folderTurnId, path }: { folderTurnId: string; path: string }): string {
  return `${folderTurnId}:${path}`;
}

/** Preview of one file inside a folder; it shares the folder's cache identity so each file caches on its own. */
export function folderFileTarget({
  target,
  folder,
  path,
}: {
  target: SandboxFilePreviewTarget;
  folder: FilePreviewFolder;
  path: string;
}): SandboxFilePreviewTarget {
  return {
    name: filenameFromPath(path),
    path,
    turnId: folderFileTurnId({ folderTurnId: target.turnId, path }),
    load: () => folder.loadFile(path),
    // Nested file previews keep the parent artifact so Share stays available in the header.
    ...(target.artifact === undefined ? {} : { artifact: target.artifact }),
  };
}

/** When a file is open from a folder's tree, the tree marks it as selected; any other preview marks nothing. */
export function openFolderFilePath({
  target,
  folderTurnId,
}: {
  target: SandboxFilePreviewTarget | null;
  folderTurnId: string;
}): string | null {
  if (target == null) return null;
  return target.turnId === folderFileTurnId({ folderTurnId, path: target.path }) ? target.path : null;
}
