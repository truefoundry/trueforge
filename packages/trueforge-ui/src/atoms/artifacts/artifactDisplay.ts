import type { SandboxFilePreviewTarget } from '../../filePreview/FilePreviewContext.js';
import { folderFileTarget, openFolderFilePath } from '../../filePreview/folderFileTarget.js';
import { inlinePreviewKind } from '../../filePreview/readFilePreview.js';
import type { Artifact, ArtifactServer } from '../../server/types.js';

/** Preview cache identity; `updatedAt` advances on every new version, so stale bytes are not reused. */
export function artifactPreviewKey({ id, updatedAt }: Pick<Artifact, 'id' | 'updatedAt'>): string {
  return `${id}@${updatedAt}`;
}

/** The open file's row is selected; a file inside a folder is selected in the tree, so its folder row stays plain. */
export function selectedArtifactKey({
  target,
  artifacts,
}: {
  target: SandboxFilePreviewTarget | null;
  artifacts: Artifact[];
}): string | undefined {
  const insideFolder = artifacts.some(
    artifact => openFolderFilePath({ target, folderTurnId: artifactPreviewKey(artifact) }) !== null,
  );
  return insideFolder ? undefined : target?.turnId;
}

/** Folder rows that currently preview a nested file, so the list can expand and show that selection. */
export function folderIdsWithOpenFile({
  target,
  artifacts,
}: {
  target: SandboxFilePreviewTarget | null;
  artifacts: Artifact[];
}): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const artifact of artifacts) {
    if (openFolderFilePath({ target, folderTurnId: artifactPreviewKey(artifact) }) !== null) {
      ids.add(artifact.id);
    }
  }
  return ids;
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
    // The entry file's extension picks the inline renderer.
    path: entryPoint,
    turnId: artifactPreviewKey(artifact),
    // A folder has no single file to read, so it reads its entry file.
    load: () => artifactServer.readArtifactFile({ id: artifact.id, ...(isDir ? { path: entryPoint } : {}) }),
    artifact,
    // A folder opens on its entry file with the file list beside it, so the rest of its contents stay reachable.
    ...(isDir
      ? {
          folder: {
            cacheKey: artifactPreviewKey(artifact),
            entryPoint,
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
  if (kind === 'image' || kind === 'svg') return { label: kind === 'svg' ? 'Svg' : 'Image', icon: 'image' };
  if (kind === 'html') return { label: 'Html', icon: 'file-code' };
  if (kind === 'pdf') return { label: 'Pdf', icon: 'file-text' };
  if (kind === 'table') return { label: 'Table', icon: 'file-spreadsheet' };
  if (kind === 'spreadsheet') return { label: 'Spreadsheet', icon: 'file-spreadsheet' };
  if (kind === 'document') return { label: 'Document', icon: 'file-text' };
  if (kind === 'json') return { label: 'Json', icon: 'file-code' };
  if (kind === 'notebook') return { label: 'Notebook', icon: 'file-code' };
  if (kind === 'mermaid') return { label: 'Diagram', icon: 'file-code' };
  if (kind === 'audio') return { label: 'Audio', icon: 'file-audio' };
  if (kind === 'video') return { label: 'Video', icon: 'file-video' };
  return FILE_TYPE;
}

/**
 * Icon for an attached artifact chip. Prefer `entryPoint` for file-type icons when the
 * display name has no extension; folders always use the folder icon.
 */
export function artifactAttachmentIconName({
  name,
  isDir,
  entryPoint,
}: {
  name: string;
  isDir: boolean;
  entryPoint?: string | undefined;
}): string {
  return artifactType({ name: entryPoint && entryPoint.length > 0 ? entryPoint : name, isDir }).icon;
}
