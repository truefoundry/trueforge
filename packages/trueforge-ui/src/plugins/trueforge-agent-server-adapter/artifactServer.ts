/**
 * Harness ArtifactServer adapter. Get, list, list files, session list and rename exist on the API; the other methods
 * reject until their routes land.
 */
import type { TrueForge, TrueForgeApi } from '@truefoundry/trueforge-sdk';
import type {
  Artifact,
  ArtifactDetail,
  ArtifactFile,
  ArtifactServer,
  ListArtifactsParams,
} from '../../server/types.js';
import { toListResult } from './chatServer.js';

function unavailable(action: string): Promise<never> {
  return Promise.reject(new Error(`${action} is not available yet`));
}

function toUiArtifact(artifact: TrueForgeApi.Artifact): Artifact {
  return {
    id: artifact.id,
    name: artifact.name,
    createdBySubject: artifact.createdBySubject,
    createdAt: artifact.createdAt.toISOString(),
    updatedAt: artifact.updatedAt.toISOString(),
    isDir: artifact.isDir,
  };
}

function toUiArtifactDetail(artifact: TrueForgeApi.ArtifactDetail): ArtifactDetail {
  return { ...toUiArtifact(artifact), entryPoint: artifact.entryPoint };
}

function toUiArtifactFile(file: TrueForgeApi.ArtifactFile): ArtifactFile {
  return { path: file.path, isDir: file.isDir, size: file.fileSize };
}

/** Folder part of a file path, with its trailing slash; empty for a top-level file. */
function parentFolder(filePath: string): string {
  return filePath.slice(0, filePath.lastIndexOf('/') + 1);
}

export function createArtifactServer(client: TrueForge): ArtifactServer {
  const listFiles = (id: string, path: string | undefined) =>
    client.artifacts.listFiles(id, path === undefined || path === '' ? {} : { path });

  // A single-file artifact has exactly one file, at the top level, so one listing reads it without the details call.
  const singleFileEntry = async (id: string): Promise<TrueForgeApi.ArtifactFile> => {
    const files = (await listFiles(id, '')).data.filter(entry => !entry.isDir);
    const [only] = files;
    if (only === undefined) throw new Error('Artifact has no files yet');
    if (files.length > 1) throw new Error('Artifact has more than one file; read one by path');
    return only;
  };

  const listedFile = async (id: string, filePath: string): Promise<TrueForgeApi.ArtifactFile> => {
    const listing = await listFiles(id, parentFolder(filePath));
    const file = listing.data.find(entry => entry.path === filePath && !entry.isDir);
    if (file === undefined) throw new Error(`Artifact file not found: ${filePath}`);
    return file;
  };

  return {
    async listArtifacts(request: ListArtifactsParams = {}) {
      const page = await client.artifacts.list({
        ...(request.limit === undefined ? {} : { limit: request.limit }),
        ...(request.pageToken === undefined ? {} : { pageToken: request.pageToken }),
        ...(request.name === undefined || request.name.length === 0 ? {} : { name: request.name }),
      });
      return toListResult(page, toUiArtifact);
    },
    async listSessionArtifacts({ sessionId }) {
      const response = await client.sessions.listArtifacts(sessionId);
      return response.data.map(toUiArtifact);
    },
    async getArtifact({ id }) {
      const response = await client.artifacts.get(id);
      return toUiArtifactDetail(response.data);
    },
    async listArtifactFiles({ id, path }) {
      const response = await listFiles(id, path);
      return response.data.map(toUiArtifactFile);
    },
    async updateArtifact({ id, name }) {
      const response = await client.artifacts.update(id, { name });
      return toUiArtifact(response.data);
    },
    deleteArtifact: () => unavailable('Delete artifact'),
    async readArtifactFile({ id, path, version }) {
      if (version !== undefined) return unavailable('Reading an artifact version');
      // The API only hands out a download url per listed file, so the file is found in a folder listing.
      const entry = path === undefined ? await singleFileEntry(id) : await listedFile(id, path);
      if (entry.s3Url == null) throw new Error(`Artifact file not found: ${entry.path}`);
      const download = await fetch(entry.s3Url);
      if (!download.ok) throw new Error(`Couldn't download artifact file (${String(download.status)})`);
      return download.blob();
    },
  };
}
