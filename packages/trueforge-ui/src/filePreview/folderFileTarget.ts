import { filenameFromPath } from '../utils/triggerBrowserDownload.js';
import type { FilePreviewFolder, SandboxFilePreviewTarget } from './FilePreviewContext.js';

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
    turnId: `${target.turnId}:${path}`,
    load: () => folder.loadFile(path),
  };
}
