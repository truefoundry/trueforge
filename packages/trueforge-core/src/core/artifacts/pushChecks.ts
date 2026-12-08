import { basename, dirname, normalize } from 'node:path/posix';
import type { ArtifactDirMetadata } from '../sandbox/artifacts/artifactTransfer';
import { isSafeRelativePath } from './artifactPath';
import type { ArtifactFile, ArtifactPushLimits } from './ArtifactsProvider';

type ArtifactPushCheckResult =
  | { ok: true; base_path: string; files: ArtifactFile[]; total_bytes: number; entry_point: string }
  | { ok: false; errors: string[] };

/**
 * Checks the pushed metadata against the requested `path` and the push limits; `entry_point` is relative to
 * the metadata's `base_path` and defaults to the only file when null.
 */
export function checkArtifactPush(input: {
  path: string;
  metadata: ArtifactDirMetadata;
  entry_point: string | null;
  limits: ArtifactPushLimits;
}): ArtifactPushCheckResult {
  const { metadata, limits } = input;
  if (!metadata.success || metadata.error !== null) {
    return { ok: false, errors: [metadata.error ?? 'reading the directory failed'] };
  }
  // The sandbox reports base_path, so bind it to the requested dir, or to a requested file's parent dir.
  const path = normalize(input.path);
  const basePath = normalize(metadata.base_path);
  const isRequestedFile =
    basePath === dirname(path) && metadata.files.length === 1 && metadata.files[0]?.relative_path === basename(path);
  if (basePath !== path && !isRequestedFile) {
    return { ok: false, errors: [`pushed files do not match path ${input.path}`] };
  }
  const errors: string[] = [];
  const files = metadata.files;
  if (files.length === 0) {
    errors.push('directory has no files');
  }
  if (files.length > limits.max_files) {
    errors.push(`too many files: ${String(files.length)} > ${String(limits.max_files)}`);
  }
  let totalBytes = 0;
  for (const file of files) {
    if (!isSafeRelativePath(file.relative_path)) {
      errors.push(`invalid path: ${file.relative_path}`);
    } else if (file.size_bytes <= 0) {
      errors.push(`empty file: ${file.relative_path}`);
    }
    totalBytes += file.size_bytes;
  }
  if (totalBytes > limits.max_total_bytes) {
    errors.push(`total size ${String(totalBytes)} bytes exceeds ${String(limits.max_total_bytes)} bytes`);
  }
  const [onlyFile] = files.length === 1 ? files : [];
  const entryPoint = input.entry_point ?? onlyFile?.relative_path;
  if (entryPoint === undefined) {
    errors.push('entry_point is required unless exactly one file is pushed');
  } else if (!files.some(f => f.relative_path === entryPoint)) {
    errors.push(`entry_point ${entryPoint} is not a file in the directory`);
  }
  if (errors.length > 0 || entryPoint === undefined) {
    return { ok: false, errors };
  }
  return { ok: true, base_path: basePath, files, total_bytes: totalBytes, entry_point: entryPoint };
}
