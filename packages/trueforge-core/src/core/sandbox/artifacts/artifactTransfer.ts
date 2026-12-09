import { join } from 'node:path/posix';
import { z } from 'zod';
import { shellEscape } from '../provider/Provider';

const UPLOAD_REQUESTS_DIR_NAME = 'uploads';
const DOWNLOADS_DIR_NAME = 'downloads';
const STAGING_DIR_NAME = '.staging';
// Above the script's own upload deadline, so the script reports timeouts itself.
export const ARTIFACT_UPLOAD_EXEC_TIMEOUT_SECONDS = 300;
// Above the script's own download deadline, so the script reports timeouts itself.
export const ARTIFACT_DOWNLOAD_EXEC_TIMEOUT_SECONDS = 300;
// Hashes every file before size limits apply, so allow for a large dir.
export const ARTIFACT_METADATA_EXEC_TIMEOUT_SECONDS = 120;
// The sandbox controls this output; 1 MiB (~250k tokens) fits ~3000 metadata entries, far above any push limit.
export const ARTIFACT_TRANSFER_MAX_OUTPUT_BYTES = 1024 * 1024;

export interface ArtifactUploadRequest {
  base_path: string;
  files: { relative_path: string; url: string; headers: Record<string, string> }[];
}

export interface ArtifactDownloadRequest {
  files: { relative_path: string; url: string }[];
}

const ArtifactResultEnvelope = {
  success: z.boolean(),
  exit_code: z.number().int(),
};

const ArtifactTransferFileResultSchema = z.object({
  path: z.string(),
  status: z.number().int().nullable(),
  error: z.string().nullable(),
});
export type ArtifactTransferFileResult = z.infer<typeof ArtifactTransferFileResultSchema>;

export const ArtifactDirMetadataSchema = z.object({
  ...ArtifactResultEnvelope,
  error: z.string().nullable(),
  /** The pushed dir, or a pushed file's parent dir; `files` paths are relative to it. */
  base_path: z.string(),
  files: z.array(
    z.object({
      relative_path: z.string(),
      size_bytes: z.number().int(),
      sha256_b64: z.string(),
    }),
  ),
});
export type ArtifactDirMetadata = z.infer<typeof ArtifactDirMetadataSchema>;

export const ArtifactUploadResultSchema = z.object({
  ...ArtifactResultEnvelope,
  files: z.array(ArtifactTransferFileResultSchema),
});
export type ArtifactUploadResult = z.infer<typeof ArtifactUploadResultSchema>;

export const ArtifactDownloadResultSchema = z.object({
  ...ArtifactResultEnvelope,
  base_path: z.string(),
  files: z.array(ArtifactTransferFileResultSchema),
});
export type ArtifactDownloadResult = z.infer<typeof ArtifactDownloadResultSchema>;

export function artifactUploadRequestPath(params: { artifactsDir: string; requestId: string }): string {
  return join(params.artifactsDir, UPLOAD_REQUESTS_DIR_NAME, `uploadFile_${params.requestId}.json`);
}

export function artifactDownloadsDir(artifactsDir: string): string {
  return join(artifactsDir, DOWNLOADS_DIR_NAME);
}

export function artifactDownloadRequestPath(params: { artifactsDir: string; requestId: string }): string {
  return join(artifactDownloadsDir(params.artifactsDir), `downloadFile_${params.requestId}.json`);
}

export function artifactPullDir(params: { artifactsDir: string; artifactId: string }): string {
  return join(artifactDownloadsDir(params.artifactsDir), params.artifactId);
}

// Beside the pull dir so the script can swap it in with a same-filesystem rename.
export function artifactPullStagingDir(params: {
  artifactsDir: string;
  artifactId: string;
  requestId: string;
}): string {
  return join(artifactDownloadsDir(params.artifactsDir), STAGING_DIR_NAME, `${params.artifactId}.${params.requestId}`);
}

// Also creates the owner-only folder the upload request is written to.
export function buildArtifactMetadataCommand(params: {
  scriptPath: string;
  artifactsDir: string;
  path: string;
}): string {
  return [
    `umask 077 && mkdir -p ${shellEscape(join(params.artifactsDir, UPLOAD_REQUESTS_DIR_NAME))}`,
    `python3 ${shellEscape(params.scriptPath)} metadata ${shellEscape(params.path)}`,
  ].join(' && ');
}

/** Env var holding a download's presigned URLs. `requestId` must be alphanumeric. */
export function artifactDownloadUrlsEnvVar(requestId: string): string {
  return `TFG_ARTIFACTS_URLS_${requestId}`;
}

/** Runs the script on a request file, deleting the file whatever the outcome. */
export function buildArtifactRequestCommand(
  params: { scriptPath: string; requestPath: string } & (
    { mode: 'upload' } | { mode: 'download'; urlsEnvVar: string; stagingPath: string }
  ),
): string {
  const request = shellEscape(params.requestPath);
  const urlsEnvVar = params.mode === 'download' ? shellEscape(params.urlsEnvVar) : null;
  const scriptArgs = urlsEnvVar === null ? request : `${request} ${urlsEnvVar}`;
  // Clears the URLs if the provider reuses a shell session.
  const unsetUrls = urlsEnvVar === null ? '' : ` unset ${urlsEnvVar};`;
  // Runs after the script exits, so timed-out writers are gone; the previously pulled dir is never touched.
  const removePartial =
    params.mode === 'download' ? ` [ $rc -eq 0 ] || rm -rf ${shellEscape(params.stagingPath)};` : '';
  return `python3 ${shellEscape(params.scriptPath)} ${params.mode} ${scriptArgs}; rc=$?; rm -f ${request};${unsetUrls}${removePartial} exit $rc`;
}

export function buildArtifactUploadRequestFile(request: ArtifactUploadRequest): Buffer {
  return Buffer.from(JSON.stringify({ ...request, created_at: new Date().toISOString() }), 'utf-8');
}

/** Presigned URLs go only into the exec's env, keyed by index, so the request file on disk holds none. */
export function buildArtifactDownloadRequest(params: {
  requestId: string;
  basePath: string;
  stagingPath: string;
  request: ArtifactDownloadRequest;
}): { content: Buffer; env: Record<string, string> } {
  const { requestId, basePath, stagingPath, request } = params;
  const file = {
    base_path: basePath,
    staging_path: stagingPath,
    files: request.files.map((f, index) => ({ relative_path: f.relative_path, env_var_index: index })),
  };
  const urls = Object.fromEntries(request.files.map((f, index) => [String(index), f.url]));
  return {
    content: Buffer.from(JSON.stringify(file), 'utf-8'),
    env: { [artifactDownloadUrlsEnvVar(requestId)]: JSON.stringify(urls) },
  };
}
