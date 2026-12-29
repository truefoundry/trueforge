import type { Subject, UserMessage } from '@truefoundry/trueforge-core/agent-session';
import {
  decodeFileContentPart,
  type FileContentPart,
  type FileRefContentPart,
  type IObjectStore,
} from '@truefoundry/trueforge-core/core';
import { Semaphore } from 'async-mutex';
import { HTTPException } from 'hono/http-exception';
import { createHash } from 'node:crypto';
import type { ArtifactResolvedUserMessage } from '../artifacts/turnArtifacts';
import type { FileRecord, IFileStore } from '../db/fileStore';
import { newId } from '../utils/id';
import { FILE_TRANSFER_CONCURRENCY, type TurnFileReader } from './TurnFileReader';

/** A turn's new files stay in the database up to this total size; above it they all go to the object store. */
export const DATABASE_FILES_MAX_BYTES = 100 * 1024;

function toFileRef({ id, file_metadata }: FileRecord): FileRefContentPart {
  return { type: 'file_ref', id, ...file_metadata };
}

/**
 * Saves a turn's new files and replaces every file part with a `file_ref`. Reused files must already
 * be linked to the session (404 otherwise); their details always come from the database.
 */
export async function saveTurnFiles(input: {
  messages: ArtifactResolvedUserMessage[] | undefined;
  fileStore: Pick<IFileStore, 'createFiles' | 'getFiles'>;
  fileReader: TurnFileReader;
  objectStore: IObjectStore | undefined;
  tenant_id: string;
  session_id: string;
  created_by_subject: Subject;
}): Promise<UserMessage[] | undefined> {
  const { messages, fileStore, fileReader, objectStore, tenant_id, session_id, created_by_subject } = input;
  if (messages === undefined) {
    return undefined;
  }
  const parts = messages.flatMap(message => (typeof message.content === 'string' ? [] : message.content));

  const reusedIds = [...new Set(parts.flatMap(part => (part.type === 'file_ref' ? [part.id] : [])))];
  const reused = new Map(
    (await fileStore.getFiles({ tenant_id, ids: reusedIds, session_id })).map(record => [record.id, record]),
  );
  const missingId = reusedIds.find(id => !reused.has(id));
  if (missingId !== undefined) {
    throw new HTTPException(404, { message: `File not found: ${missingId}` });
  }

  const decodedNewFileParts = parts.flatMap(part =>
    part.type === 'file' ? [{ part, ...decodeFileContentPart(part) }] : [],
  );
  const totalBytes = decodedNewFileParts.reduce((total, { content }) => total + content.byteLength, 0);
  const uploadTo = totalBytes > DATABASE_FILES_MAX_BYTES ? objectStore : undefined;
  const created = decodedNewFileParts.map(({ part, mime_type, content }) => {
    const id = newId();
    const base = { id, file_metadata: { name: part.name, mime_type, size_bytes: content.byteLength } };
    const record: FileRecord =
      uploadTo === undefined
        ? { ...base, content, object_key: null }
        : { ...base, content: null, object_key: `files/${tenant_id}/${id}` };
    return { part, content, record };
  });
  if (uploadTo !== undefined) {
    const uploadSlots = new Semaphore(FILE_TRANSFER_CONCURRENCY);
    await Promise.all(
      created.map(({ record, content }) =>
        uploadSlots.runExclusive(async () => {
          if (record.object_key !== null) {
            await uploadTo.presignPut({
              relative_path: record.object_key,
              size_bytes: content.byteLength,
              sha256_b64: createHash('sha256').update(content).digest('base64'),
              file_content: content,
              content_type: record.file_metadata.mime_type,
            });
          }
        }),
      ),
    );
  }
  await fileStore.createFiles({ tenant_id, created_by_subject, files: created.map(({ record }) => record) });

  // The turn reads its files from memory instead of loading them back.
  for (const record of reused.values()) {
    fileReader.add(record);
  }
  const createdRefs = new Map<FileContentPart, FileRefContentPart>();
  for (const { part, record, content } of created) {
    fileReader.add(record, content);
    createdRefs.set(part, toFileRef(record));
  }

  return messages.map(message => ({
    type: message.type,
    content:
      typeof message.content === 'string'
        ? message.content
        : message.content.map(part => {
            if (part.type !== 'file' && part.type !== 'file_ref') {
              return part;
            }
            const record = part.type === 'file_ref' ? reused.get(part.id) : undefined;
            const ref = part.type === 'file' ? createdRefs.get(part) : record && toFileRef(record);
            if (ref === undefined) {
              throw new Error('File part was not saved');
            }
            return ref;
          }),
  }));
}
