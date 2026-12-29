import type { z } from '@hono/zod-openapi';
import type { LegacyTurnInputItem, Subject } from '@truefoundry/trueforge-core/agent-session';
import { FileRefContentPartSchema } from '@truefoundry/trueforge-core/core/files/fileRefSchema';

export const FileMetadataSchema = FileRefContentPartSchema.pick({ name: true, mime_type: true, size_bytes: true });
export type FileMetadata = z.infer<typeof FileMetadataSchema>;

interface FileRecordBase {
  id: string;
  file_metadata: FileMetadata;
}

/** The bytes are in the database. */
export interface DatabaseFileRecord extends FileRecordBase {
  content: Buffer;
  object_key: null;
}

/** The bytes are in the object store. */
export interface ObjectStoreFileRecord extends FileRecordBase {
  content: null;
  /** Relative to the configured bucket and prefix. */
  object_key: string;
}

export type FileRecord = DatabaseFileRecord | ObjectStoreFileRecord;

export interface CreateFilesInput {
  tenant_id: string;
  created_by_subject: Subject;
  files: readonly FileRecord[];
}

export interface GetFilesInput {
  tenant_id: string;
  ids: readonly string[];
  session_id: string;
}

export interface ListSessionFileIdsInput {
  tenant_id: string;
  session_id: string;
}

export interface DeleteUnreferencedFilesInput {
  tenant_id: string;
  ids: readonly string[];
}

/** Immutable files. `createTurn` links them to a session from the `file_ref` parts of the turn input. */
export interface IFileStore<TTransaction = never> {
  createFiles(input: CreateFilesInput): Promise<void>;
  /** Ids that are missing, in another tenant, or not linked to `session_id` are left out. */
  getFiles(input: GetFilesInput): Promise<FileRecord[]>;
  listSessionFileIds(input: ListSessionFileIdsInput, transaction?: TTransaction): Promise<string[]>;
  /** Deletes the rows of the given files that no session links to. Their objects are not deleted. */
  deleteUnreferencedFiles(input: DeleteUnreferencedFilesInput, transaction?: TTransaction): Promise<void>;
}

export function toFileRecord(row: {
  id: string;
  content: Buffer | null;
  object_key: string | null;
  file_metadata: unknown;
}): FileRecord {
  const base = { id: row.id, file_metadata: FileMetadataSchema.parse(row.file_metadata) };
  if (row.content !== null) {
    return { ...base, content: row.content, object_key: null };
  }
  if (row.object_key !== null) {
    return { ...base, content: null, object_key: row.object_key };
  }
  throw new Error(`File ${row.id} has neither content nor an object key`);
}

/** Distinct file ids used by a turn's input. */
export function fileRefIds(input: readonly LegacyTurnInputItem[]): string[] {
  const ids = new Set<string>();
  for (const item of input) {
    if (item.type !== 'user.message' || typeof item.content === 'string') {
      continue;
    }
    for (const part of item.content) {
      if (part.type === 'file_ref') {
        ids.add(part.id);
      }
    }
  }
  return [...ids];
}
