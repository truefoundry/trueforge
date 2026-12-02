import type { SandboxFilePreviewTarget } from '../../filePreview/FilePreviewContext.js';
import { folderFileTarget } from '../../filePreview/folderFileTarget.js';
import { inlinePreviewKind } from '../../filePreview/readFilePreview.js';
import type { Artifact, ArtifactServer } from '../../server/types.js';

/** Preview cache identity; `updatedAt` advances on every new version, so stale bytes are not reused. */
export function artifactPreviewKey({ id, updatedAt }: Pick<Artifact, 'id' | 'updatedAt'>): string {
  return `${id}@${updatedAt}`;
}

/** Shared by the Artifacts page and the session card so both open the same preview. */
export function artifactPreviewTarget({
  artifact,
  artifactServer,
  filePath,
}: {
  artifact: Artifact;
  artifactServer: ArtifactServer;
  /** A file inside a folder artifact to preview on its own; ignored for single-file artifacts. */
  filePath?: string;
}): SandboxFilePreviewTarget {
  const { isDir, entryPoint } = artifact.filesMetadata;
  const target: SandboxFilePreviewTarget = {
    name: artifact.name,
    // The entry file's extension picks the inline renderer; the name only stands in before the first version.
    path: entryPoint ?? artifact.name,
    turnId: artifactPreviewKey(artifact),
    load: () => artifactServer.readArtifactFile({ id: artifact.id }),
    // A folder opens on its file list, since one entry file would hide the rest of its contents.
    ...(isDir
      ? {
          folder: {
            cacheKey: artifactPreviewKey(artifact),
            list: (path: string) => artifactServer.listArtifactFiles({ id: artifact.id, path }),
            loadFile: (path: string) => artifactServer.readArtifactFile({ id: artifact.id, path }),
          },
        }
      : {}),
  };
  return target.folder != null && filePath !== undefined
    ? folderFileTarget({ target, folder: target.folder, path: filePath })
    : target;
}

export type ArtifactType = { label: string; icon: string };

const FILE_TYPE: ArtifactType = { label: 'File', icon: 'file' };

const FOLDER_TYPE: ArtifactType = { label: 'Folder', icon: 'folder' };

/** Short type label and icon for an artifact row; files use the name extension, folders never do. */
export function artifactType({ name, isDir }: { name: string; isDir: boolean }): ArtifactType {
  if (isDir) return FOLDER_TYPE;
  const kind = inlinePreviewKind({ name, path: name });
  if (kind === 'image') return { label: 'Image', icon: 'image' };
  if (kind === 'html') return { label: 'Html', icon: 'file-code' };
  if (kind === 'pdf') return { label: 'Pdf', icon: 'file-text' };
  return FILE_TYPE;
}
