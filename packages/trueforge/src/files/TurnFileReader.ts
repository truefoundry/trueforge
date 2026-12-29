import { isInlineMime, type IFileReader, type IObjectStore, type StoredFile } from '@truefoundry/trueforge-core/core';
import { Semaphore } from 'async-mutex';
import type { FileRecord, IFileStore, ObjectStoreFileRecord } from '../db/fileStore';

/** Applies separately to a turn's uploads and to its downloads. */
export const FILE_TRANSFER_CONCURRENCY = 3;

/**
 * Reads files for one turn. Images and PDFs stay in memory for the whole turn because every model
 * call needs them; other files are dropped once read, since they are then in the sandbox.
 */
export class TurnFileReader implements IFileReader {
  readonly #fileStore: Pick<IFileStore, 'getFiles'>;
  readonly #objectStore: IObjectStore | undefined;
  readonly #tenantId: string;
  readonly #sessionId: string;
  readonly #files = new Map<string, { file: StoredFile; mime_type: string }>();
  readonly #downloadSlots = new Semaphore(FILE_TRANSFER_CONCURRENCY);

  constructor(input: {
    fileStore: Pick<IFileStore, 'getFiles'>;
    objectStore: IObjectStore | undefined;
    tenant_id: string;
    session_id: string;
  }) {
    this.#fileStore = input.fileStore;
    this.#objectStore = input.objectStore;
    this.#tenantId = input.tenant_id;
    this.#sessionId = input.session_id;
  }

  /** Makes a saved file available without reading it again. `content` is set when its bytes are already in memory. */
  add(record: FileRecord, content?: Uint8Array): void {
    if (!this.#files.has(record.id)) {
      const file = record.content === null ? this.#objectStoreFile(record, content) : inlineFile(record.content);
      this.#files.set(record.id, { file, mime_type: record.file_metadata.mime_type });
    }
  }

  async getFiles(ids: readonly string[]): Promise<ReadonlyMap<string, StoredFile>> {
    const missing = ids.filter(id => !this.#files.has(id));
    if (missing.length > 0) {
      const records = await this.#fileStore.getFiles({
        tenant_id: this.#tenantId,
        ids: missing,
        session_id: this.#sessionId,
      });
      for (const record of records) {
        this.add(record);
      }
    }
    const result = new Map<string, StoredFile>();
    for (const id of ids) {
      const entry = this.#files.get(id);
      // Not found (the caller reports it), or a repeated id that was already returned and dropped.
      if (entry === undefined) {
        continue;
      }
      result.set(id, entry.file);
      if (!isInlineMime(entry.mime_type)) {
        this.#files.delete(id);
      }
    }
    return result;
  }

  #objectStoreFile({ id, object_key }: ObjectStoreFileRecord, content: Uint8Array | undefined): StoredFile {
    const requireObjectStore = (): IObjectStore => {
      if (this.#objectStore === undefined) {
        throw new Error(`File ${id} is in the object store, but no object store is configured`);
      }
      return this.#objectStore;
    };
    let download = content === undefined ? undefined : Promise.resolve(content);
    return {
      type: 'url',
      getContent: () => {
        download ??= this.#downloadSlots
          .runExclusive(async () => {
            const { object } = await requireObjectStore().presignGet({ relative_path: object_key, download: true });
            if (object === undefined) {
              throw new Error(`File ${id} does not exist in the object store`);
            }
            return object.body;
          })
          .catch((error: unknown) => {
            // Drop the failed download so a later call retries.
            download = undefined;
            throw error;
          });
        return download;
      },
      getUrl: async () => (await requireObjectStore().presignGet({ relative_path: object_key })).url,
    };
  }
}

function inlineFile(content: Uint8Array): StoredFile {
  return { type: 'inline', getContent: () => Promise.resolve(content) };
}
